import { createFileWire, createFileBuffer, sendFileChunks, FILE_CHUNK, FILE_MAX, FILE_DOWNLOAD_MAX, FILE_DOWNLOAD_TIMEOUT, fileTimeoutCode } from './file-wire.js';
import { uploadOptions, uploadResult, recoverableFileStatus, validFileVersion } from './file-upload.js';
import { FORWARD_CLIENTS } from './forward-platform.js';
import { createTransferPriority, validTransferWindow } from './transfer-window.js';
// Amortize File/provider access over one maximum window, independently of
// the negotiated send credits. Each transfer reads one block at a time,
// at most 256 KiB; canceled native reads also count toward the shared limit.
const FILE_READ_BLOCK = 16 * FILE_CHUNK;
export const FILE_READ_LIMITS = Object.freeze({ pending: 2, timeoutMs: 15000 });
let pendingReads = 0;
const readError = (code, outcome = 'unknown') => Object.assign(Error(code === 'file_read_busy' ? '仍有未结束的本机文件读取，请等待或刷新页面后重新选择文件' : code === 'file_read_timeout' ? '本机文件读取超时，上传已取消；请重新选择文件后手动重试' : '本机文件读取失败，上传已取消；请重新选择文件后手动重试'), { code, outcome });
// File.arrayBuffer has no abort API. Stop waiting promptly, but keep charging
// its slot until actual settlement, across canceled/recreated file channels.
function readBlock(file, start, end, signal) {
 if (signal.aborted) return Promise.reject(signal.reason);
 if (pendingReads >= FILE_READ_LIMITS.pending) return Promise.reject(readError('file_read_busy'));
 pendingReads++;
 return new Promise((resolve, reject) => {
  let done = false;
  const finish = (error, bytes) => { if (done) return; done = true; clearTimeout(timer); signal.removeEventListener('abort', abort); error ? reject(error) : resolve(bytes); };
  const abort = () => finish(signal.reason || readError('file_read_failed'));
  const timer = setTimeout(() => finish(readError('file_read_timeout')), FILE_READ_LIMITS.timeoutMs);
  signal.addEventListener('abort', abort, { once: true });
  Promise.resolve().then(async () => {
   if (signal.aborted || done) throw signal.reason || readError('file_read_timeout');
   const bytes = await file.slice(start, end).arrayBuffer();
   if (!(bytes instanceof ArrayBuffer) || bytes.byteLength !== end - start) throw readError('file_read_failed');
   return bytes;
  }).then(bytes => { pendingReads--; finish(null, bytes); }, () => { pendingReads--; finish(readError('file_read_failed')); });
 });
}
export function createFileClient(channel, failed = () => {}, { window = 4, maxDownload = FILE_MAX, versionedDownloads = false, downloadPressure = false } = {}) {
 if (!validTransferWindow(window)) throw Error('文件窗口能力无效');
 if (!Number.isSafeInteger(maxDownload) || maxDownload < FILE_MAX || maxDownload > FILE_DOWNLOAD_MAX) throw Error('文件下载能力无效');
 let active,id=0,recoverable=false,cancelingId=0,cancelTimer;
 const unknown=()=>Object.assign(Error('文件直连已断开，结果未知；请检查文件状态后手动重试'),{outcome:'unknown'});
 const validSink = sink => !!sink && ['write','close','abort'].every(key => typeof sink[key] === 'function');
 const abortSink = (sink, reason) => { try { void Promise.resolve(sink?.abort(reason)).catch(() => {}); } catch {} };
 const settle=(err,result)=>{if(!active)return;const entry=active;active=null;clearTimeout(entry.timer);entry.signal?.removeEventListener('abort',entry.abort);entry.readController?.abort(err);if(err){entry.sinkController?.abort(err);abortSink(entry.sink,err);}err?entry.reject(err):entry.resolve(result);};
 const wire=createFileWire(channel,{
  ackPressure: downloadPressure ? () => active?.priority?.level || 0 : undefined,
  timedOut(err){if(active)cancel(active,err);else wire.close(err);},failed(err){clearTimeout(cancelTimer);settle(err);failed(recoverable);},async chunk(bytes){
  if(cancelingId)return;
  const entry=active;
  if(!entry||entry.direction!=='download'||!entry.started||entry.received+bytes.length>entry.size)throw unknown();
  if(entry.sinkReady)await entry.sinkReady;
  if(active!==entry)return;
  if(entry.sink){try{await entry.sink.write(bytes);}catch(err){cancel(entry,err);return;}}
  else entry.buffer.append(bytes);
  if(active!==entry)return;
  entry.received+=bytes.length;entry.progressAt=performance.now();entry.progress?.(entry.received,entry.size);
 },async control(value){
  if(cancelingId){if(value.type==='cancelled'&&value.id===cancelingId)wire.close();return;}
  const entry=active;if(!entry||value.id!==entry.id)throw unknown();
  if(value.type==='error'){
   recoverable=value.recoverable===true&&recoverableFileStatus(value.status);
   const outcome=['rejected','unknown'].includes(value.outcome)?value.outcome:[404,409,410,412,413,429,507].includes(value.status)?'rejected':'unknown';
   settle(Object.assign(Error(typeof value.message==='string'?value.message:'文件传输失败'),{status:Number.isInteger(value.status)?value.status:502,outcome,...(fileTimeoutCode(value.code)?{code:value.code}:{}),...(['file_busy','file_exists'].includes(value.fileCode)?{fileCode:value.fileCode}:{})}));wire.close();return;
  }
  if(value.type==='ready'){
   if(entry.started||!Number.isSafeInteger(value.size)||value.size<0||value.size>FILE_DOWNLOAD_MAX||entry.direction==='upload'&&value.size!==entry.size)throw unknown();
   const selected=value.window??4;
   if(!validTransferWindow(selected)||selected>window)throw unknown();
   wire.setWindow(selected);
   // Older peers can send ready for a file that changed since listing. Cancel
   // that file explicitly so the shared service association stays available.
   if(entry.direction==='download'&&value.size!==entry.size){
    cancel(entry,Object.assign(Error('文件大小已变化，请刷新列表后重试'),{status:412,outcome:'rejected'}));return;
   }
   entry.started=true;entry.progressAt=performance.now();entry.priority=createTransferPriority();
   if(entry.direction==='download'){
    // No browser download is created until the peer has verified the
    // selected file. The wire retains at most one receive window meanwhile.
    if(entry.prepareSink){
     const controller=entry.sinkController=new AbortController();
     entry.sinkReady=Promise.resolve().then(() => {
      controller.signal.throwIfAborted();return entry.prepareSink(controller.signal);
     }).then(sink => {
      if(!validSink(sink))throw unknown();
      if(active!==entry){abortSink(sink,controller.signal.reason);return;}
      entry.sink=sink;
     }).catch(err => cancel(entry,err || unknown()));
    }else if(!entry.sink)entry.buffer=createFileBuffer(entry.size);
    entry.progress?.(0,entry.size);
   }
   if(entry.direction==='upload')void(async()=>{
    async function* source(){
     for(let offset=0;offset<entry.size;offset+=FILE_READ_BLOCK){
      if(active!==entry)throw unknown();
      const end=Math.min(entry.size,offset+FILE_READ_BLOCK),at=performance.now();
      let bytes;
      try{bytes=await readBlock(entry.file,offset,end,entry.readController.signal);}
      catch(error){cancel(entry,error);throw unknown();}
      entry.readMs+=performance.now()-at;
      if(active!==entry)throw unknown();
      yield new Uint8Array(bytes);
     }
    }
    entry.progress?.(0,entry.size);
    await sendFileChunks(source(), wire, () => active === entry, bytes => {
      if (active !== entry) return;
      entry.received += bytes; entry.progressAt = performance.now();
      entry.progress?.(entry.received, entry.size, { ...wire.metrics, fileReadMs: Math.round(entry.readMs) });
    }, () => entry.priority.level);
    if(active===entry){entry.endSent=true;wire.send({type:'end',id:entry.id});}
   })().catch(err=>{if(active===entry){settle(err);wire.close();}});
   return;
  }
  if(value.type!=='done'||entry.finishing||!entry.started||entry.direction==='upload'&&(!entry.endSent||entry.received!==entry.size)||entry.direction==='download'&&(entry.received!==entry.size||value.size!==entry.size))throw unknown();
  entry.finishing=true;
  if(entry.sinkReady)await entry.sinkReady;
  if(active!==entry)return;
  if(entry.sink){try{await entry.sink.close();}catch(err){cancel(entry,err);return;}if(active===entry)settle(null);}
  else settle(null,entry.direction==='download'?entry.buffer.blob():uploadResult({ok:true,name:value.name,size:value.size},entry,entry.uploadMode));
 }});
 function cancel(entry,reason){
  if(active!==entry)return;
  // Local File/provider failures follow the same bounded cancellation handshake
  // as a user abort. The server must classify this file channel as recoverable
  // before it closes, preserving the shared control peer and admitted RPCs.
  recoverable=true;cancelingId=entry.id;wire.quiesce(reason);settle(reason);
  cancelTimer=setTimeout(()=>wire.close(),1500);
  try{wire.send({type:'cancel',id:entry.id});}catch{wire.close();}
 }
 function transfer(direction,name,size,file,upload,signal,helper,progress,sink,version){
  if(signal?.aborted)return Promise.reject(signal.reason||unknown());
  const prepareSink=typeof sink==='function'?sink:undefined;
  if(!wire.ready||active||cancelingId||id>=2147483647||!Number.isSafeInteger(size)||size<0||size>(direction==='download'&&sink?maxDownload:FILE_MAX)||sink&&(!prepareSink&&!validSink(sink)||direction!=='download'))return Promise.reject(Object.assign(Error('文件直连繁忙、未就绪或文件超过大小限制（普通传输 50 MiB，大文件下载 1 GiB）'),{outcome:'rejected'}));
  if(direction==='upload'&&size>0&&pendingReads>=FILE_READ_LIMITS.pending)return Promise.reject(readError('file_read_busy','rejected'));
  if(version!==undefined&&(!versionedDownloads||!validFileVersion(version)))return Promise.reject(Object.assign(Error('当前文件通道无法核对所选版本'),{outcome:'rejected'}));
  wire.resetMetrics();
  return new Promise((resolve,reject)=>{
   const abort=()=>cancel(entry,signal?.reason||unknown());
   const entry=active={id:++id,direction,name,size,file,uploadMode:upload?.mode,sink:prepareSink?undefined:sink,prepareSink,helper:!!helper,received:0,readMs:0,started:false,endSent:false,readController:direction==='upload'?new AbortController():undefined,signal,abort,progress,resolve,reject,timer:setTimeout(abort,direction==='download'&&size>FILE_MAX?FILE_DOWNLOAD_TIMEOUT:300000)};
   signal?.addEventListener('abort',abort,{once:true});
   try{wire.send({type:'start',id:entry.id,direction,name,size,...(window>4?{window}:{}),...(direction==='upload'?{upload:uploadOptions(upload)}:{}),...(helper?{helper}:{}),...(version?{version}:{})});}catch(err){settle(err);wire.close();}
  });
 }
 return{
  notePressure(){if(active?.started && !active.endSent && !active.finishing)active.priority.pressure();},
  get maxDownload(){return maxDownload;},get versionedDownloads(){return versionedDownloads;},get ready(){return wire.ready&&!cancelingId;},get busy(){return !!active||!!cancelingId;},get progressing(){const age=active?.progressAt===undefined?Infinity:performance.now()-active.progressAt;return age>=0&&age<6000;},upload(file,options,signal,progress){return transfer('upload',file.name,file.size,file,options,signal,undefined,progress);},
 download(name,size,signal,progress,version){return transfer('download',name,size,undefined,undefined,signal,undefined,progress,undefined,version);},
 downloadTo(name,size,sink,signal,progress,version){return transfer('download',name,size,undefined,undefined,signal,undefined,progress,sink,version);},downloadHelper(helper,size,signal,progress){
  if(!helper||!Object.hasOwn(FORWARD_CLIENTS,helper.arch)||!Number.isSafeInteger(size)||size<=0||size>32*1024*1024)return Promise.reject(Object.assign(Error('助手下载参数无效'),{outcome:'rejected'}));
  return transfer('download',FORWARD_CLIENTS[helper.arch].name,size,undefined,undefined,signal,helper,progress);
 },close(){wire.close();}};
}
