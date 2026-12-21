'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const https = require('node:https');
const { noLinks } = require('./server-catalog');

// Keep optional client files outside the published pack and its mirror.
const pack = 'Fluid & Foolish 1.0.1.zip';
const packId = 'file/' + pack;
const assets = [
  {
    name: 'punchy-moves-1.1-neoforge-1.21.1.jar', folder: 'mods', size: 1283500,
    source: 'mzgtK8pY/versions/v5lZ9SXt',
    sha512: '07b9a5856b5b02ef6b6516125d4add6c95ef13e715939ce155c500761d40569abf0b83062ec191a8481dd7bd9e77fbed4d76fe30e6692a5762c603a63ae2140a',
  },
  {
    name: pack, folder: 'resourcepacks', size: 1881476,
    source: 'fQdwNxte/versions/UAp4jRDk',
    sha512: '09544efccdb63bbd6a2f583184bea82cfe01c78cd36f9bf9343cd8cc0243b19d7993aa280481d42c68c4b19e6abb3b52346d93115d48b50e1e37be9c53efafb9',
  },
];

async function download(asset, signal) {
  const url = 'https://cdn.modrinth.com/data/' + asset.source + '/' + encodeURIComponent(asset.name);
  const res = await new Promise((resolve, reject) => {
    https.get(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
      headers: { 'User-Agent': 'MossLauncher/Arcanum (github.com/Ujif416/MossLauncher)' } }, resolve).on('error', reject);
  });
  try {
    if (res.statusCode !== 200) throw new Error('Modrinth HTTP ' + res.statusCode);
    const chunks = [];
    let length = 0;
    for await (const chunk of res) {
      length += chunk.length;
      if (length > asset.size) throw new Error('Неверный размер ' + asset.name);
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } finally { res.destroy(); }
}

function valid(data, asset) {
  return data.length === asset.size && crypto.createHash('sha512').update(data).digest('hex') === asset.sha512;
}

function editPacks(text, enable, defaults = '') {
  const pattern = /^resourcePacks:([^\r\n]*)/m;
  const row = text.match(pattern);
  if (!row && !enable) return text;
  let list;
  try { list = JSON.parse((row || defaults.match(pattern))?.[1] ?? '["vanilla"]'); } catch {}
  if (!Array.isArray(list) || !list.every(id => typeof id === 'string')) {
    throw new Error('Не удалось прочитать список наборов ресурсов в options.txt');
  }
  if (row && list.includes(packId) === enable) return text;
  const next = enable ? [...list, packId] : list.filter(id => id !== packId);
  const line = 'resourcePacks:' + JSON.stringify(next);
  if (row) return text.replace(pattern, () => line);
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  return text + (text && !text.endsWith('\n') ? nl : '') + line + nl;
}

function atomic(file, data, exclusive = false) {
  noLinks(file);
  const part = file + '.' + crypto.randomUUID() + '.tmp';
  const fd = fs.openSync(part, 'wx');
  try {
    try { fs.writeFileSync(fd, data); } finally { fs.closeSync(fd); }
    if (exclusive && fs.existsSync(file)) throw new Error('Файл уже существует: ' + path.basename(file));
    fs.renameSync(part, file);
  }
  finally { if (fs.existsSync(part)) fs.unlinkSync(part); }
}

async function apply(server, dirs, enabled, { signal = new AbortController().signal, fetchFile = download, progress = () => {} } = {}) {
  if (server.id !== 'arcanum-machina') return;
  const marker = noLinks(path.join(dirs.root, 'punchy-moves.json'));
  if (!enabled && !fs.existsSync(marker)) return;
  if (enabled && (server.minecraft !== '1.21.1' || server.loader.type !== 'neoforge')) {
    throw new Error('Для этой версии игры нет проверенного Punchy Moves');
  }
  const state = fs.existsSync(marker) ? JSON.parse(fs.readFileSync(marker, 'utf8')) : { owned: [], addedPack: false };
  const options = noLinks(path.join(dirs.game, 'options.txt'));
  const defaults = noLinks(path.join(dirs.game, 'config', 'defaultoptions', 'options.txt'));
  const read = file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const mods = noLinks(path.join(dirs.game, 'mods'));
  if (enabled && fs.existsSync(mods) && fs.readdirSync(mods).some(n =>
    /^punchy[-_]?moves.*\.jar$/i.test(n) && n !== assets[0].name)) {
    throw new Error('В папке mods уже есть другая версия Punchy Moves');
  }
  const changes = [];
  for (const asset of assets) {
    signal.throwIfAborted();
    const dest = noLinks(path.join(dirs.game, asset.folder, asset.name));
    const owned = state.owned.includes(asset.name);
    if (fs.existsSync(dest)) {
      if (!enabled && !owned) continue;
      if (fs.statSync(dest).size !== asset.size || !valid(fs.readFileSync(dest), asset)) {
        if (!enabled) continue;
        throw new Error('Файл отличается от оригинала и не заменён: ' + asset.name);
      }
      if (!enabled) changes.push({ dest, data: fs.readFileSync(dest) });
    } else if (enabled) {
      progress('Загрузка с Modrinth · ' + asset.name);
      const data = await fetchFile(asset, signal);
      if (!valid(data, asset)) throw new Error('Не совпадает SHA-512 файла ' + asset.name);
      changes.push({ dest, data });
      if (!owned) state.owned.push(asset.name);
    }
  }
  signal.throwIfAborted();
  const prior = read(options);
  const next = enabled || state.addedPack ? editPacks(prior, enabled, read(defaults)) : prior;
  if (enabled && next !== prior) state.addedPack = true;
  // Commit only after both files and the options list have passed validation.
  const undo = [];
  try {
    for (const { dest, data } of changes) {
      noLinks(dest);
      if (enabled) {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        atomic(dest, data, true);
        undo.push(() => fs.unlinkSync(dest));
      } else {
        fs.unlinkSync(dest);
        undo.push(() => fs.writeFileSync(dest, data, { flag: 'wx' }));
      }
    }
    if (prior !== next) {
      const existed = fs.existsSync(options);
      atomic(options, next);
      undo.push(() => existed ? atomic(options, prior) : fs.unlinkSync(options));
    }
    if (!enabled) fs.unlinkSync(marker);
    else if (changes.length || prior !== next || !fs.existsSync(marker)) atomic(marker, JSON.stringify(state));
  } catch (e) {
    for (const revert of undo.reverse()) revert();
    throw e;
  }
}
module.exports = { apply, editPacks };
