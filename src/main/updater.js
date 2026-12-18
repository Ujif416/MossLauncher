'use strict';

/**
 * updater.js — проверка и установка обновлений MossLauncher через GitHub Releases.
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { app, shell } = require('electron');
const net = require('./net');
const { PATHS, API } = require('../shared/constants');
const OFFICIAL = 'Ujif416/MossLauncher';
const MIRROR = 'https://s3.twcstorage.ru/16ea7843-721c-40d2-8233-7e888b857134/launcher/releases/';
const official = repo => repo?.toLowerCase() === OFFICIAL.toLowerCase();

// GitHub's public release downloads are independent of the REST API quota.
// Pin downloads to the version in the manifest, even if latest changes later.
async function publicRelease() {
  const root = 'https://github.com/' + OFFICIAL + '/releases';
  const response = await net.request(root + '/latest/download/SHA256SUMS.txt', { timeout: 12000 });
  if (response.status !== 200 || response.body.length > 8192) throw Error('Нет списка контрольных сумм');
  const lines = response.body.toString('utf8').trim().split(/\r?\n/);
  const assets = [];
  let version;
  for (const line of lines) {
    const m = line.match(/^([a-f0-9]{64})\s+\*?(MossLauncher-(Setup|Portable)-(\d+\.\d+\.\d+)-x64\.exe)$/i);
    if (!m || (version && version !== m[4]) || assets.some(a => a.name.toLowerCase() === m[2].toLowerCase())) {
      throw Error('Неверный формат списка контрольных сумм');
    }
    version = m[4];
    assets.push({ name:m[2], digest:'sha256:'+m[1], browser_download_url:root+'/download/v'+version+'/'+m[2] });
  }
  if (assets.length !== 2) throw Error('Неполный выпуск');
  assets.push({name:'SHA256SUMS.txt', browser_download_url:root+'/download/v'+version+'/SHA256SUMS.txt'});
  return { tag_name:'v'+version, html_url:root+'/tag/v'+version, assets };
}

function normalizeRepo(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  const m = s.match(/(?:https?:\/\/github\.com\/)?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?(?:\/.*)?$/i);
  return m ? m[1] : null;
}

function parseSemver(v) {
  const clean = String(v || '').trim().replace(/^v/i, '').split(/[-+]/)[0];
  const parts = clean.split('.').map((n) => parseInt(n, 10));
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

function isNewerVersion(latest, current) {
  const a = parseSemver(latest);
  const b = parseSemver(current);
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

function currentAppVersion() {
  try {
    return require('../../package.json').version;
  } catch {}
  try {
    if (app && typeof app.getVersion === 'function') return app.getVersion();
  } catch {}
  return '0.0.0';
}

function isPortableBuild() {
  return !!process.env.PORTABLE_EXECUTABLE_FILE;
}

function pickReleaseAsset(assets = [], portable = false) {
  const exes = assets.filter((a) => /\.exe$/i.test(a.name || '') && a.browser_download_url);
  if (!exes.length) return null;
  if (portable) {
    return exes.find((a) => /portable/i.test(a.name)) || exes[0];
  }
  return exes.find((a) => /setup|installer/i.test(a.name)) || exes.find((a) => !/portable/i.test(a.name)) || exes[0];
}

async function checkForUpdates(settings = {}) {
  const repo = normalizeRepo(settings.updateRepo);
  const currentVersion = currentAppVersion();
  if (!repo) {
    return {
      configured: false,
      currentVersion,
      updateAvailable: false,
      message: 'Укажите GitHub-репозиторий обновлений в настройках.',
    };
  }

  const headers = { Accept: 'application/vnd.github+json' };
  if (!official(repo) && settings.githubToken) headers.Authorization = `Bearer ${settings.githubToken}`;

  let release;
  try {
    release = await net.fetchJson(`${API.githubApi}/repos/${repo}/releases/latest`, { headers, timeout: 15000 });
  } catch (e) {
    if (official(repo)) {
      try { release = await publicRelease(); }
      catch {
        throw Error('Не удалось проверить обновления MossLauncher. Повторите позже или откройте github.com/Ujif416/MossLauncher/releases/latest.');
      }
    } else if (e.status === 404) {
      return {
        configured: true,
        repo,
        currentVersion,
        updateAvailable: false,
        message: `В репозитории ${repo} пока нет опубликованных релизов.`,
      };
    } else throw e;
  }

  const latestVersion = String(release.tag_name || release.name || '').replace(/^v/i, '');
  const portable = isPortableBuild();
  const asset = pickReleaseAsset(release.assets || [], portable);
  const checksumAsset = (release.assets || []).find((a) => /sha256sums?\.txt$/i.test(a.name || '')) || null;
  const updateAvailable = !!latestVersion && isNewerVersion(latestVersion, currentVersion);

  return {
    configured: true,
    repo,
    currentVersion,
    latestVersion,
    updateAvailable,
    portable,
    releaseUrl: release.html_url || `https://github.com/${repo}/releases`,
    releaseName: release.name || `v${latestVersion}`,
    notes: String(release.body || '').trim(),
    publishedAt: release.published_at || null,
    asset: asset ? { name: asset.name, size: asset.size, url: asset.browser_download_url,
      sha256: /^sha256:[a-f0-9]{64}$/i.test(asset.digest) ? asset.digest.slice(7).toLowerCase() : null } : null,
    checksumAsset: checksumAsset ? { name: checksumAsset.name, url: checksumAsset.browser_download_url } : null,
  };
}

function parseChecksumForFile(text, fileName) {
  const lines = String(text || '').split(/\r?\n/);
  const target = fileName.toLowerCase();
  for (const line of lines) {
    const m = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (m && path.basename(m[2].trim()).toLowerCase() === target) {
      return m[1].toLowerCase();
    }
  }
  return null;
}

// The renderer can select an offered version, never a download URL or an expected hash.
async function installChecked(settings, requested, onProgress) {
  const release = await checkForUpdates(settings);
  if (!release.updateAvailable || !release.asset || release.latestVersion !== requested?.latestVersion ||
      release.repo !== requested.repo || release.asset.name !== requested.asset?.name ||
      release.portable !== requested.portable) {
    throw Error('Выпуск изменился. Проверьте обновления ещё раз.');
  }
  if (official(release.repo)) {
    const version = release.latestVersion;
    const name = 'MossLauncher-' + (release.portable ? 'Portable' : 'Setup') + '-' + version + '-x64.exe';
    const base = 'https://github.com/' + OFFICIAL + '/releases/download/v' + version + '/';
    if (!/^\d+\.\d+\.\d+$/.test(version) || release.asset.name !== name ||
        release.asset.url !== base + name ||
        (release.checksumAsset && release.checksumAsset.url !== base + 'SHA256SUMS.txt')) {
      throw Error('Адрес выпуска MossLauncher не прошёл проверку.');
    }
  }
  return downloadAndInstall(release, onProgress);
}

async function downloadAndInstall(updateInfo, onProgress = () => {}) {
  if (!updateInfo?.asset?.url || !updateInfo?.asset?.name) {
    throw new Error('В релизе не найден исполняемый файл (.exe) для Windows.');
  }
  const safeName = path.basename(updateInfo.asset.name);
  if (!/^[A-Za-z0-9._-]+\.exe$/i.test(safeName)) {
    throw new Error('Некорректное имя файла обновления.');
  }

  const dir = path.join(PATHS.cacheDir, 'updates');
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, safeName);

  onProgress({ stage: 'download', done: 0, total: updateInfo.asset.size || 0, file: safeName });
  let expected = updateInfo.asset.sha256;
  if (!expected && updateInfo.checksumAsset?.url) {
    const res = await net.request(updateInfo.checksumAsset.url, {timeout:15000});
    if (res.status === 200) expected = parseChecksumForFile(res.body.toString('utf8'), safeName);
  }
  if (!/^[a-f0-9]{64}$/i.test(expected || '')) throw Error('Нет контрольной суммы SHA-256. Установка отменена.');
  const options = {
    sha256: expected.toLowerCase(), size: updateInfo.asset.size || null,
    onProgress: (p) => onProgress({ stage: 'download', done: p?.done || 0, total: p?.total || updateInfo.asset.size || 0, file: safeName }),
  };
  try {
    await net.downloadFile(updateInfo.asset.url, dest, options);
  } catch (error) {
    if (!official(updateInfo.repo) || !/^\d+\.\d+\.\d+$/.test(updateInfo.latestVersion) ||
        safeName !== 'MossLauncher-'+(updateInfo.portable?'Portable':'Setup')+'-'+updateInfo.latestVersion+'-x64.exe') throw error;
    await net.downloadFile(MIRROR+updateInfo.latestVersion+'/'+safeName, dest, options);
  }

  onProgress({ stage: 'launching', done: 1, total: 1, file: safeName });

  if (updateInfo.portable) {
    shell.showItemInFolder(dest);
    return { launched: false, portable: true, filePath: dest };
  }

  // Запускаем NSIS-установщик и мягко закрываем лаунчер
  await new Promise((resolve, reject) => {
    const child = spawn(dest, [], { detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
  setTimeout(() => {
    try { app.quit(); } catch {}
  }, 600);
  return { launched: true, portable: false, filePath: dest };
}

module.exports = {
  normalizeRepo,
  isNewerVersion,
  pickReleaseAsset,
  parseChecksumForFile,
  checkForUpdates,
  installChecked,
  downloadAndInstall,
  currentAppVersion,
  isPortableBuild,
};
