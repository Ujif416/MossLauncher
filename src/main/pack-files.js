'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { validateJar } = require('./jar-check');
const catalogRules = require('./server-catalog');
const ROOTS = new Set(['mods', 'config', 'defaultconfigs', 'kubejs', 'resourcepacks', 'shaderpacks']);

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function blobSha(buf) { return crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex'); }

function collectFiles(root) {
  const out = [];
  const walk = (dir, rel) => {
    const items = fs.readdirSync(dir, { withFileTypes: true });
    for (const item of items) {
      const nextRel = rel ? `${rel}/${item.name}` : item.name;
      const full = path.join(dir, item.name);
      if (item.isDirectory()) {
        if (rel || ROOTS.has(item.name)) walk(full, nextRel);
        continue;
      }
      if (!rel || !item.isFile()) continue;
      // Optional downloads from Modrinth stay local, even when publishing a player's folder.
      if (/^(mods\/punchy[-_]?moves.*\.jar|resourcepacks\/fluid\s*&\s*foolish.*\.zip)$/i.test(nextRel)) continue;
      catalogRules.safePath(nextRel);
      if (fs.statSync(full).size > 100 * 1024 ** 2) throw new Error(`Файл превышает лимит GitHub 100 МиБ: ${nextRel}`);
      const data = fs.readFileSync(full);
      if (/\.jar$/i.test(nextRel)) validateJar(data, nextRel);
      out.push({ path: nextRel, size: data.length, sha256: sha256(data), blob: blobSha(data), full });
    }
  };
  walk(root, '');
  out.sort((a, b) => a.path.localeCompare(b.path));
  if (!out.length || out.length > 20000 || out.reduce((n, f) => n + f.size, 0) > 20 * 1024 ** 3) {
    throw new Error('Некорректный размер клиентской сборки');
  }
  return out;
}

module.exports = { collectFiles, sha256, blobSha };
