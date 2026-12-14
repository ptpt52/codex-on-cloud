import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { get as httpGet } from 'node:http';
import { readUploadHeaders, uploadHeaders, uploadResult, validTransferName, validFileVersion, UPLOAD_PROTOCOL, FILE_DELETE_PROTOCOL, fileDeleteOptions, fileDeleteResult } from './public/file-upload.js';

const MAX_UPLOAD = 50 * 1024 * 1024;

// The private helper closes after the last block. On Node 24.21 a paused
// fetch body can hit an Undici assertion at that EOF. Keep the download on
// Node streams end-to-end so the downstream reader controls backpressure.
function openDownload(url, headers, signal) {
  return new Promise((resolve, reject) => {
    const request = httpGet(url, { agent: false, headers, signal, maxHeaderSize: 16384 }, resolve);
    request.once('error', error => reject(signal.aborted ? signal.reason : error));
  });
}

export function isFileRoute(path, method) {
  if (method === 'GET') return path === '/api/files' || path.startsWith('/api/files/') || path.startsWith('/api/file-progress/');
  return method === 'POST' && path === '/api/files/delete' || method === 'PUT' && path.startsWith('/api/files/');
}

export function createFileRoutes({ config, requireSession, requireWrite, cookieToken, authorized, fileTransfers, fileCatalog, agent, fetchHelper, helperJSON, HttpError, jsonBody, reply }) {
  return async (req, res, url, path) => {
    if (path === '/api/files' && req.method === 'GET') {
      const session = requireSession(req);
      if (url.searchParams.has('page')) {
        if (url.searchParams.size !== 1 || url.searchParams.getAll('page').length !== 1) throw new HttpError(400, '文件列表分页参数无效');
        const pageItems = req.headers['x-codex-file-page-items'];
        if (pageItems !== undefined && pageItems !== '1000') throw new HttpError(400, '文件列表分页能力无效');
        const controller = new AbortController();
        const cancel = () => { if (!res.writableFinished) controller.abort(); };
        res.once('close', cancel);
        if (req.aborted || res.destroyed) controller.abort();
        try {
          const value = await fileCatalog.read(session.hash, url.searchParams.get('page'), async signal => {
            const result = await agent('/files', { signal }); requireSession(req);
            return { ...result, fileProgressProtocol: 1 };
          }, controller.signal, pageItems === '1000' ? 1000 : undefined);
          requireSession(req); return reply(res, 200, value);
        } finally { res.off('close', cancel); }
      }
      const result = await agent('/files'); requireSession(req); return reply(res, 200, { ...result, fileProgressProtocol: 1 });
    }
    if (path === '/api/files/delete' && req.method === 'POST') {
      if (requireWrite(req).role === 'temporary') throw new HttpError(403, '删除文件需要管理员账号');
      const { name, version } = fileDeleteOptions(await jsonBody(req, 1024));
      requireWrite(req);
      const token = cookieToken(req.headers.cookie), transfer = fileTransfers.begin(req, res, () => authorized(token));
      const signal = AbortSignal.any([transfer.signal, AbortSignal.timeout(8000)]);
      try {
        const listed = await agent('/files', { signal }); transfer.check(); requireWrite(req);
        if (listed.deleteProtocol !== FILE_DELETE_PROTOCOL) throw new HttpError(503, '文件服务需要更新后才能删除文件');
        transfer.dispatch();
        const response = await fetchHelper(`${config.fileAgentUrl || config.agentUrl}/files/${encodeURIComponent(name)}`, {
          method: 'DELETE', headers: { authorization: `Bearer ${config.agentSecret}`, 'if-match': '"' + version + '"' }, signal,
        });
        const result = await helperJSON(response); transfer.check(); requireWrite(req);
        if (response.status === 200) fileDeleteResult(result, name);
        return reply(res, response.status, result);
      } finally { transfer.finish(); }
    }
    if (path.startsWith('/api/file-progress/') && req.method === 'GET') {
      requireSession(req);
      const id = path.slice('/api/file-progress/'.length);
      if (!/^[a-f0-9]{32}$/.test(id)) throw new HttpError(400, '上传进度标识无效');
      return reply(res, 200, fileTransfers.progress(cookieToken(req.headers.cookie), id));
    }
    if (path.startsWith('/api/files/') && ['GET', 'PUT'].includes(req.method)) {
      const session = req.method === 'PUT' ? requireWrite(req) : requireSession(req);
      const encoded = path.slice('/api/files/'.length);
      let name;
      try { name = decodeURIComponent(encoded); } catch { throw new HttpError(400, '文件名无效', 'invalid_file_name'); }
      if (!validTransferName(name, req.method === 'PUT')) throw new HttpError(400, '文件名无效', 'invalid_file_name');
      const versions = url.searchParams.getAll('version');
      const version = versions[0];
      if (versions.length && (req.method !== 'GET' || versions.length !== 1 || !validFileVersion(version))) throw new HttpError(400, '下载文件版本无效', 'invalid_file_version');
      const token = cookieToken(req.headers.cookie), progressId = req.headers['x-codex-transfer-id'];
      if (progressId !== undefined && (req.method !== 'PUT' || typeof progressId !== 'string' || !/^[a-f0-9]{32}$/.test(progressId))) throw new HttpError(400, '上传进度标识无效');
      const transfer = fileTransfers.begin(req, res, () => authorized(token), session.role === 'temporary' && req.method === 'PUT', progressId ? { id: progressId, owner: token, size: Number(req.headers['content-length']) } : undefined);
      let uploadStream, download;
      try {
        if (req.method === 'PUT') {
          const length = Number(req.headers['content-length']);
          if (!Number.isSafeInteger(length) || length < 0 || length > MAX_UPLOAD) throw new HttpError(413, '文件大小必须明确，且不能超过 50 MiB');
          const upload = readUploadHeaders(req.headers);
          const listed = await agent('/files', { signal: transfer.signal }); transfer.check(); requireWrite(req);
          if (listed.uploadProtocol !== UPLOAD_PROTOCOL) throw new HttpError(503, '文件服务需要更新后才能安全上传；未发送文件内容');
          if (!Array.isArray(listed.files)) throw new HttpError(503, '共享目录状态暂不可用');
          const existing = listed.files.find(file => file.name === name);
          if (upload.mode === 'create' && existing) throw new HttpError(409, '已有同名文件，未覆盖；请选择替换或自动改名', 'file_exists');
          if (upload.mode === 'replace' && (!existing || existing.version !== upload.version)) throw new HttpError(412, '原文件已变化，未替换；请刷新后重新选择', 'file_version_changed');
          if (session.role === 'temporary') {
            if (listed.quotaProtocol !== 1) throw new HttpError(503, '文件助手需要更新后才能核算临时上传配额');
            if (listed.truncated !== false) throw new HttpError(413, '目录超过核算范围，临时上传已暂停；请管理员整理文件');
            if (listed.files.length >= 1000 && !(upload.mode === 'replace' && existing)) throw new HttpError(413, '共享目录已达到临时上传文件数量上限');
            let total = 0, replaced = 0;
            for (const file of listed.files) {
              if (!Number.isSafeInteger(file.size) || file.size < 0) throw new HttpError(503, '共享目录状态暂不可用');
              total += file.size; if (upload.mode === 'replace' && file.name === name) replaced = file.size;
            }
            if (total - replaced + length > 1024 * 1024 * 1024) throw new HttpError(413, '共享目录已达到临时上传的 1 GiB 容量上限');
          }
          const limiter = uploadStream = new Transform({ transform(chunk, _encoding, callback) { this.total = (this.total || 0) + chunk.length; try { if (this.total > MAX_UPLOAD) throw Error('文件过大'); transfer.advance(chunk.length); callback(null, chunk); } catch (error) { callback(error); } } });
          transfer.dispatch();
          const response = await fetchHelper(`${config.fileAgentUrl || config.agentUrl}/files/${encodeURIComponent(name)}`, {
            method: 'PUT', headers: { authorization: `Bearer ${config.agentSecret}`, 'content-length': String(length), 'content-type': 'application/octet-stream', ...uploadHeaders(upload), ...(session.role === 'temporary' ? { 'x-codex-upload-quota': 'temporary-v1' } : {}) },
            body: req.pipe(limiter), duplex: 'half', signal: transfer.signal,
          });
          const result = await helperJSON(response); transfer.check();
          if (response.status === 200) uploadResult(result, { name, size: length }, upload.mode);
          // Older helpers omit the outcome on their explicit pre-commit errors.
          if ([400, 409, 412, 413, 429, 507].includes(response.status) && result && typeof result === 'object' && !Array.isArray(result)) result.outcome ??= 'rejected';
          return reply(res, response.status, result);
        }
        download = await openDownload(`${config.fileAgentUrl || config.agentUrl}/files/${encodeURIComponent(name)}`, {
          authorization: `Bearer ${config.agentSecret}`, ...(version ? { 'if-match': '"' + version + '"' } : {}),
        }, transfer.signal);
        transfer.check();
        const status = download.statusCode;
        if (status !== 200) {
          if (status < 400) throw Object.assign(new HttpError(502, '本机服务响应状态异常，结果未确认'), { outcome: 'unknown' });
          // Keep the existing bounded JSON reader for error responses only.
          const result = await helperJSON({ headers: new Headers(download.headers), body: Readable.toWeb(download, { strategy: { highWaterMark: 1 } }) });
          transfer.check();
          if (status < 500 && status !== 408 && result && typeof result === 'object' && !Array.isArray(result)) {
            result.outcome ??= 'rejected';
            if (version && status === 412) result.code = 'file_version_changed';
          }
          return reply(res, status, result);
        }
        const etag = download.headers.etag;
        if (version && etag !== '"' + version + '"') throw new HttpError(412, '文件已变化，请刷新列表后重试', 'file_version_changed');
        const length = download.headers['content-length'];
        if (Number(length) > MAX_UPLOAD) transfer.extendDownloadDeadline();
        transfer.downloadProgress();
        const filename = encodeURIComponent(name).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'content-disposition': `attachment; filename*=UTF-8''${filename}`, ...(length !== undefined ? { 'content-length': length } : {}), ...(/^"[a-f0-9]{64}"$/.test(etag || '') ? { etag } : {}) });
        await pipeline(download, async function* (source) {
          for await (const bytes of source) {
            transfer.downloadProgress();
            yield bytes;
          }
        }, res);
        return;
      } finally {
        download?.destroy();
        if (uploadStream) { req.unpipe(uploadStream); uploadStream.destroy(); }
        transfer.finish();
      }
    }
  };
}
