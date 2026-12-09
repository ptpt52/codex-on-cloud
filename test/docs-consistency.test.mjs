import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { basename, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import MarkdownIt from 'markdown-it';
import GithubSlugger from 'github-slugger';

const root = new URL('../', import.meta.url);
const md = new MarkdownIt({ html: true });
const origin = 'https://repository.invalid/';
const english = name => name.endsWith('.en.md');
const counterpart = name => english(name) ? name.replace(/\.en\.md$/, '.md') : name.replace(/\.md$/, '.en.md');

async function markdown(directory) {
  const files = [];
  for (const entry of await readdir(new URL(directory, root), { withFileTypes: true })) {
    const name = directory + entry.name;
    if (entry.isDirectory()) files.push(...await markdown(name + '/'));
    else if (entry.isFile() && name.endsWith('.md')) files.push(name);
  }
  return files;
}

function parse(source) {
  const tokens = md.parse(source, {}), anchors = new Set(), links = [], slugger = new GithubSlugger();
  const text = token => token.children ? token.children.map(text).join('') :
    ['text', 'code_inline', 'image'].includes(token.type) ? token.content : '';
  for (const [index, token] of tokens.entries()) {
    if (token.type === 'heading_open') anchors.add(slugger.slug(text(tokens[index + 1])));
    for (const part of [token, ...token.children ?? []]) {
      if (part.type.startsWith('html')) {
        for (const match of part.content.matchAll(/<a\s+(?:id|name)=["']([^"']+)["']/gi)) anchors.add(match[1]);
      }
      if (part.type === 'link_open' || part.type === 'image') links.push(part.attrGet(part.type === 'image' ? 'src' : 'href'));
    }
  }
  return { anchors, links };
}

test('repository documentation keeps reciprocal translations and resolvable local links', async () => {
  const names = [...await markdown('docs/'), ...(await readdir(root)).filter(name => name.endsWith('.md'))];
  const pages = new Map(), errors = [];
  for (const name of names) {
    const source = await readFile(new URL(name, root), 'utf8'), other = counterpart(name);
    const selector = english(name) ? `[简体中文](${basename(other)}) · **English**` : `**简体中文** · [English](${basename(other)})`;
    const lines = source.split(/\r?\n/), heading = lines.findIndex(line => line.startsWith('# '));
    if (heading < 0 || lines[heading + 2] !== selector) errors.push(name + ' is missing its language switch');
    if (!names.includes(other)) errors.push(name + ' is missing its counterpart ' + other);
    pages.set(name, parse(source));
  }
  const checked = new Map();
  for (const [name, { links }] of pages) {
    for (const link of links) {
      const url = new URL(link, origin + name);
      if (url.origin + '/' !== origin) continue;
      const path = decodeURIComponent(url.pathname).slice(1), fragment = decodeURIComponent(url.hash.slice(1));
      if (!checked.has(path)) {
        const file = new URL(path, root), location = relative(fileURLToPath(root), fileURLToPath(file));
        checked.set(path, !location.startsWith('..') && await stat(file).then(() => true, () => false));
      }
      if (!checked.get(path)) errors.push(`${name}: missing destination ${link}`);
      const target = pages.get(path);
      if (!target) continue;
      if (fragment && !target.anchors.has(fragment)) errors.push(`${name}: missing heading ${link}`);
      if (english(name) !== english(path) && (path !== counterpart(name) || fragment)) {
        errors.push(`${name}: use a link in the same language for ${link}`);
      }
    }
  }
  assert.deepEqual(errors, []);
});
