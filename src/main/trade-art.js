'use strict';
const { readFile } = require('node:fs/promises');
const { createHash } = require('node:crypto');
const manifest = require('../shared/trade-art.json');
const base = 'https://s3.twcstorage.ru/16ea7843-721c-40d2-8233-7e888b857134/launcher/trade/';

async function loadCover(name, file, request = fetch) {
  if (!Object.hasOwn(manifest, name)) throw Error('Unknown cover');
  const hash = manifest[name];
  const valid = bytes => createHash('sha256').update(bytes).digest('hex') === hash;
  const local = await readFile(file).catch(() => null);
  if (local && valid(local)) return local;
  const response = await request(base + hash + '.png', {
    redirect: 'error', signal: AbortSignal.timeout(6000),
  });
  if (!response.ok || !(Number(response.headers.get('content-length')) <= 524288)) {
    throw Error('Cover unavailable');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > 524288) throw Error('Invalid cover size');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (!valid(bytes)) throw Error('Invalid cover checksum');
  return bytes;
}
module.exports = { loadCover };
