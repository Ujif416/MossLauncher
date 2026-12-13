'use strict';

/**
 * pack-publish.js — публикация клиентской сборки в GitHub из папки сервера или модпака.
 *
 * Поддерживает несколько серверов в едином каталоге launcher/servers.json:
 * - create-skybound хранит файлы в ветке main (обратная совместимость).
 * - дополнительные серверы (например, arcanum-machina) хранят дерево pack/ + pack-index.json
 *   в изолированной ветке pack/<serverId> того же репозитория (переиспользуя общие Git-блобы),
 *   а в main обновляется только launcher/servers.json.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { PATHS } = require('../shared/constants');
const { validateJar } = require('./jar-check');
const catalogRules = require('./server-catalog');

const API_ROOT = 'https://api.github.com';
const DEFAULT_REPO = 'Ujif416/Create-Aeronautics-Skybound';
const DEFAULT_BRANCH = 'main';
const ROOTS = new Set(['mods', 'config', 'defaultconfigs', 'kubejs', 'resourcepacks', 'shaderpacks']);
const CATALOG_FILE = 'launcher/servers.json';
const INDEX_FILE = 'pack-index.json';

const SERVER_PRESETS = {
  'create-skybound': {
    id: 'create-skybound',
    name: 'Create Skybound',
    description: 'Create Aeronautics — Skybound. Подготовка сборки и вход на сервер одной кнопкой.',
    revisionPrefix: 'skybound',
    minecraft: '1.21.1',
    loader: { type: 'neoforge', version: '21.1.266' },
    java: 21,
  },
  'arcanum-machina': {
    id: 'arcanum-machina',
    name: 'Arcanum & Machina',
    description: 'Маги против Техников — биомные парящие континенты, раздельные пути Арканы и Механики, воздушные корабли.',
    revisionPrefix: 'arcanum',
    minecraft: '1.21.1',
    loader: { type: 'neoforge', version: '21.1.266' },
    java: 21,
  },
};

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function blobSha(buf) { return crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex'); }

function parseServerAddress(raw, fallback) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    if (fallback && fallback.host) return { host: fallback.host, port: fallback.port || 25565 };
    throw new Error('Укажите адрес игрового сервера (например, play.example.ru:25565)');
  }
  let host = trimmed;
  let port = 25565;
  const colonIdx = trimmed.lastIndexOf(':');
  if (colonIdx > 0 && /^\d+$/.test(trimmed.slice(colonIdx + 1))) {
    host = trimmed.slice(0, colonIdx).trim();
    port = parseInt(trimmed.slice(colonIdx + 1), 10);
  }
  if (!/^(?=.{1,253}$)[a-z0-9]+(?:[.-][a-z0-9]+)*$/i.test(host)) {
    throw new Error(`Некорректный хост сервера: ${host}`);
  }
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Некорректный порт сервера: ${port}`);
  }
  return { host, port };
}

async function api(token, method, urlPath, body) {
  const res = await fetch(API_ROOT + urlPath, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'MossLauncher',
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const message = data && typeof data === 'object' ? (data.message || JSON.stringify(data)) : String(data);
    const err = new Error(`GitHub ${method} ${urlPath}: ${res.status} ${message}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function decodeContent(entry) {
  if (!entry || typeof entry.content !== 'string') throw new Error('GitHub вернул пустое содержимое файла');
  return Buffer.from(entry.content.replace(/\s/g, ''), 'base64');
}

/** Recursively collect publishable files from the server game or modpack directory. */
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

function nextRevision(previous, serverId = 'create-skybound') {
  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const basePrefix = SERVER_PRESETS[serverId]?.revisionPrefix || serverId;
  const prefix = basePrefix + '-' + date + '.';
  const escaped = basePrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`^${escaped}-\\d{4}-\\d{2}-\\d{2}\\.(\\d+)$`).exec(previous || '');
  const n = m && String(previous).startsWith(prefix) ? parseInt(m[1], 10) + 1 : 1;
  return prefix + n;
}

function resolveSourceDir(gameDir, serverId, explicitDir) {
  if (explicitDir) {
    if (!fs.existsSync(explicitDir)) throw new Error(`Папка сборки не найдена: ${explicitDir}`);
    return explicitDir;
  }
  const candidates = [
    path.join(gameDir, 'servers', serverId, 'game'),
    path.join(gameDir, 'modpacks', serverId),
  ];
  if (serverId === 'arcanum-machina') candidates.reverse();
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'mods'))) return dir;
  }
  throw new Error(`Папка сборки для ${serverId} не найдена (проверены: ${candidates.join(', ')})`);
}

/**
 * @param {object} opts
 * @param {string} opts.token GitHub PAT (repo scope)
 * @param {string} [opts.serverId] ID сервера в каталоге (по умолчанию create-skybound)
 * @param {string} [opts.address] host[:port] для создания/обновления адреса сервера
 * @param {string} [opts.repo] owner/repo
 * @param {string} [opts.branch] ветка каталога (main)
 * @param {string} [opts.sourceDir] папка клиентской сборки
 * @param {string} [opts.revision] явный номер выпуска
 * @param {(p:object)=>void} [opts.onProgress]
 */
async function publish(opts = {}) {
  const token = String(opts.token || '').trim();
  if (!token) throw new Error('Укажите GitHub Personal Access Token в настройках');
  const repo = String(opts.repo || DEFAULT_REPO).trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Некорректный GitHub-репозиторий');
  const catalogBranch = String(opts.branch || DEFAULT_BRANCH).trim() || DEFAULT_BRANCH;
  const serverId = String(opts.serverId || 'create-skybound').trim();
  if (!/^[a-z][a-z0-9-]{0,47}$/.test(serverId)) throw new Error(`Некорректный ID сервера: ${serverId}`);

  const progress = opts.onProgress || (() => {});
  const gameDir = opts.gameDir || (require('./settings').getSettings().gameDir || PATHS.defaultGameDir);
  const sourceDir = resolveSourceDir(gameDir, serverId, opts.sourceDir);

  progress({ stage: 'catalog', message: 'Получение каталога серверов', done: 0, total: 1 });
  const mainRef = await api(token, 'GET', `/repos/${repo}/git/ref/heads/${encodeURIComponent(catalogBranch)}`);
  const mainSha = mainRef.object.sha;
  const catalogEntry = await api(token, 'GET', `/repos/${repo}/contents/${CATALOG_FILE}?ref=${mainSha}`);
  const catalogJson = decodeContent(catalogEntry);
  const catalog = JSON.parse(catalogJson.toString('utf8'));
  catalogRules.validateCatalog(catalog);

  let server = catalog.servers.find(s => s.id === serverId);
  if (!server) {
    const preset = SERVER_PRESETS[serverId];
    if (!preset) throw new Error(`В каталоге нет сервера ${serverId}`);
    const addr = parseServerAddress(opts.address, null);
    server = {
      id: preset.id,
      name: preset.name,
      description: preset.description,
      address: addr,
      minecraft: preset.minecraft,
      loader: { ...preset.loader },
      java: preset.java,
      packRevision: '',
      pack: {
        repository: repo,
        commit: '0'.repeat(40),
        indexSha256: '0'.repeat(64),
        exclude: [],
      },
    };
    catalog.servers.push(server);
  } else if (opts.address && String(opts.address).trim()) {
    server.address = parseServerAddress(opts.address, server.address);
  }

  progress({ stage: 'files', message: `Пересчёт контрольных сумм (${server.name})`, done: 0, total: 1 });
  const payload = collectFiles(sourceDir);
  const sums = new Map(payload.map(f => [f.path, f.sha256]));
  server.pack.exclude = (server.pack.exclude || []).filter(e => sums.get(e.path) === e.sha256);

  const index = {
    name: server.name,
    minecraft: server.minecraft,
    loader: server.loader.type,
    loaderVersion: server.loader.version,
    java: server.java,
    files: payload.map(({ path: p, size, sha256: h }) => ({ path: p, size, sha256: h })),
  };
  const indexBytes = Buffer.from(JSON.stringify(index, null, 2) + '\n', 'utf8');
  const indexSha = sha256(indexBytes);
  catalogRules.validateIndex(index, server);
  const revision = String(opts.revision || nextRevision(server.packRevision, serverId)).trim();
  if (!/^[a-zA-Z0-9._-]{1,80}$/.test(revision)) throw new Error('Некорректный номер выпуска');

  progress({ stage: 'tree', message: 'Сравнение с GitHub', done: 0, total: 1 });
  const mainCommit = await api(token, 'GET', `/repos/${repo}/git/commits/${mainSha}`);
  const mainTree = await api(token, 'GET', `/repos/${repo}/git/trees/${mainSha}?recursive=1`);
  if (mainTree.truncated) throw new Error('GitHub вернул неполное дерево каталога');

  // Primary server uses catalogBranch directly; additional servers use isolated branch pack/<serverId>.
  const useSeparatePackBranch = serverId !== 'create-skybound';
  const packBranch = useSeparatePackBranch ? `pack/${serverId}` : catalogBranch;

  let packBranchExists = !useSeparatePackBranch;
  let packBaseSha = mainSha;
  let packBaseCommit = mainCommit;
  const packRemotePaths = new Map();
  const knownBlobShas = new Set();

  for (const t of mainTree.tree) {
    if (t.type === 'blob' && t.sha) {
      knownBlobShas.add(t.sha);
      if (!useSeparatePackBranch && t.path) packRemotePaths.set(t.path, t.sha);
    }
  }

  if (useSeparatePackBranch) {
    try {
      const pRef = await api(token, 'GET', `/repos/${repo}/git/ref/heads/${packBranch}`);
      packBranchExists = true;
      packBaseSha = pRef.object.sha;
      packBaseCommit = await api(token, 'GET', `/repos/${repo}/git/commits/${packBaseSha}`);
      const pTree = await api(token, 'GET', `/repos/${repo}/git/trees/${packBaseSha}?recursive=1`);
      if (pTree.truncated) throw new Error('GitHub вернул неполное дерево сборки');
      for (const t of pTree.tree) {
        if (t.type === 'blob' && t.sha) {
          knownBlobShas.add(t.sha);
          if (t.path) packRemotePaths.set(t.path, t.sha);
        }
      }
    } catch (e) {
      if (packBranchExists || e.status !== 404) throw e;
    }
  }

  const missingBlobs = new Map(); // blobSha -> { label, bytes }
  let added = 0, updated = 0;
  const desiredEntries = [];

  for (const f of payload) {
    const remotePath = 'pack/' + f.path;
    const bSha = f.blob;
    const prevSha = packRemotePaths.get(remotePath);
    if (prevSha !== bSha) {
      if (prevSha) updated++; else added++;
    }
    if (!knownBlobShas.has(bSha) && !missingBlobs.has(bSha)) {
      missingBlobs.set(bSha, { label: remotePath, full: f.full });
    }
    desiredEntries.push({ path: remotePath, mode: '100644', type: 'blob', sha: bSha });
  }

  // Detect deleted files on pack branch too
  const desiredPaths = new Set(desiredEntries.map(e => e.path));
  const retired = [...packRemotePaths.keys()].filter(p => p.startsWith('pack/') && !desiredPaths.has(p));
  const removed = retired.length;

  const indexBlobSha = blobSha(indexBytes);
  if (!knownBlobShas.has(indexBlobSha) && !missingBlobs.has(indexBlobSha)) {
    missingBlobs.set(indexBlobSha, { label: INDEX_FILE, bytes: indexBytes });
  }
  desiredEntries.push({ path: INDEX_FILE, mode: '100644', type: 'blob', sha: indexBlobSha });

  const mainCatalogSha = (mainTree.tree.find(t => t.type === 'blob' && t.path === CATALOG_FILE) || {}).sha;
  const packUnchanged = packBranchExists
    && added === 0
    && updated === 0
    && removed === 0
    && packRemotePaths.get(INDEX_FILE) === indexBlobSha;

  if (packUnchanged && server.pack.indexSha256 === indexSha && (!opts.revision || revision === server.packRevision)) {
    const checkCatalogBytes = Buffer.from(JSON.stringify(catalog, null, 2) + '\n', 'utf8');
    if (blobSha(checkCatalogBytes) === mainCatalogSha) {
      return { serverId, revision: server.packRevision, commit: server.pack.commit, added: 0, updated: 0, unchanged: true, files: payload.length };
    }
  }

  let uploadedCount = 0;
  for (const [bSha, item] of missingBlobs) {
    uploadedCount++;
    progress({ stage: 'upload', message: `Загрузка ${item.label}`, done: uploadedCount, total: missingBlobs.size });
    const bytes = item.bytes || fs.readFileSync(item.full);
    if (blobSha(bytes) !== bSha) throw new Error(`Файл изменился во время публикации: ${item.label}`);
    const created = await api(token, 'POST', `/repos/${repo}/git/blobs`, {
      content: bytes.toString('base64'), encoding: 'base64',
    });
    if (created.sha !== bSha) throw new Error(`GitHub вернул неверный хеш: ${item.label}`);
  }

  let payloadCommitSha = packBaseSha;

  if (!packUnchanged) {
    let payloadTree;
    if (useSeparatePackBranch) {
      // Exact standalone tree containing only pack/* and pack-index.json
      payloadTree = await api(token, 'POST', `/repos/${repo}/git/trees`, {
        tree: desiredEntries,
      });
    } else {
      // On main, preserve non-pack files (.github, launcher, README, etc.) and remove retired pack/* files
      const treePatch = [...desiredEntries];
      for (const existingPath of retired) {
        treePatch.push({ path: existingPath, mode: '100644', type: 'blob', sha: null });
      }
      payloadTree = await api(token, 'POST', `/repos/${repo}/git/trees`, {
        base_tree: packBaseCommit.tree.sha,
        tree: treePatch,
      });
    }

    const payloadCommit = await api(token, 'POST', `/repos/${repo}/git/commits`, {
      message: `Publish client pack ${revision} (${serverId}) [MossLauncher]`,
      tree: payloadTree.sha,
      parents: [packBaseSha],
    });
    payloadCommitSha = payloadCommit.sha;

    if (useSeparatePackBranch) {
      if (packBranchExists) {
        await api(token, 'PATCH', `/repos/${repo}/git/refs/heads/${packBranch}`, {
          sha: payloadCommitSha, force: false,
        });
      } else {
        await api(token, 'POST', `/repos/${repo}/git/refs`, {
          ref: `refs/heads/${packBranch}`, sha: payloadCommitSha,
        });
      }
    }
  }

  server.pack.repository = repo;
  server.pack.commit = payloadCommitSha;
  server.pack.indexSha256 = indexSha;
  server.packRevision = revision;
  catalog.catalogRevision = revision;
  catalogRules.validateCatalog(catalog);

  const finalCatalogBytes = Buffer.from(JSON.stringify(catalog, null, 2) + '\n', 'utf8');
  const finalBlob = await api(token, 'POST', `/repos/${repo}/git/blobs`, {
    content: finalCatalogBytes.toString('base64'), encoding: 'base64',
  });

  const catalogBaseTreeSha = useSeparatePackBranch
    ? mainCommit.tree.sha
    : (await api(token, 'GET', `/repos/${repo}/git/commits/${payloadCommitSha}`)).tree.sha;
  const catalogParentSha = useSeparatePackBranch ? mainSha : payloadCommitSha;

  const finalTree = await api(token, 'POST', `/repos/${repo}/git/trees`, {
    base_tree: catalogBaseTreeSha,
    tree: [{ path: CATALOG_FILE, mode: '100644', type: 'blob', sha: finalBlob.sha }],
  });
  const finalCommit = await api(token, 'POST', `/repos/${repo}/git/commits`, {
    message: `Point server catalog to ${revision} (${serverId}) [MossLauncher]`,
    tree: finalTree.sha,
    parents: [catalogParentSha],
  });
  await api(token, 'PATCH', `/repos/${repo}/git/refs/heads/${encodeURIComponent(catalogBranch)}`, {
    sha: finalCommit.sha, force: false,
  });

  progress({ stage: 'done', message: `Опубликована ревизия ${revision}`, done: 1, total: 1 });
  return {
    serverId,
    revision,
    commit: payloadCommitSha,
    catalogCommit: finalCommit.sha,
    added,
    updated,
    removed,
    unchanged: false,
    files: payload.length,
  };
}

module.exports = {
  publish,
  collectFiles,
  parseServerAddress,
  nextRevision,
  sha256,
  blobSha,
  SERVER_PRESETS,
  DEFAULT_REPO,
  CATALOG_FILE,
  INDEX_FILE,
};
