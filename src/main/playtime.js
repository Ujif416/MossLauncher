'use strict';

const fs = require('fs');
const { writeJson } = require('./storage');
const { watchConnections, servers } = require('./server-playtime');

// Count the union of running Minecraft processes for each local account.
// Only completed time is persisted. A stale PID cannot accrue time after a crash.
function createPlaytime(file, now = () => performance.now()) {
  const active = new Map();
  let totals, timer, dirty = false, failed = false;
  const key = account => account?.uuid ? account.type + ':' + account.uuid : null;

  function load() {
    if (totals) return;
    const data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        Object.values(data).some(n => !Number.isSafeInteger(n) || n < 0)) throw Error('Invalid playtime file');
    totals = new Map(Object.entries(data));
  }
  function times(id) {
    const session = active.get(id);
    const sessionMs = session ? Math.max(0, Math.floor(now() - session.start)) : 0;
    return { running: !!session, sessionMs, totalMs: (totals.get(id) || 0) + sessionMs };
  }
  function snapshot(account) {
    const id = key(account);
    if (!id) return null;
    load();
    return { uuid: account.uuid, ...times(id), failed, online: times(id + '/online'),
      servers: servers.map(server => ({ id: server.id, name: server.name, ...times(id + '/' + server.id) })) };
  }
  function save() {
    if (!dirty && !active.size) return;
    const data = new Map(totals);
    const at = now();
    for (const [id, session] of active) {
      data.set(id, (data.get(id) || 0) + Math.max(0, Math.floor(at - session.start)));
    }
    try {
      writeJson(file, Object.fromEntries(data));
      failed = dirty = false;
    } catch {
      failed = dirty = true;
      console.warn('Cannot save Minecraft playtime');
    }
  }
  function begin(id) {
    if (!active.has(id)) active.set(id, { start: now(), count: 0 });
    active.get(id).count++;
  }
  function end(id) {
    if (--active.get(id).count) return;
    totals.set(id, times(id).totalMs);
    active.delete(id);
    dirty = true;
  }
  function track(proc, account, options = {}) {
    const id = key(account);
    if (!id) return;
    proc.once('spawn', () => {
      try { load(); } catch { console.warn('Cannot read Minecraft playtime'); return; }
      begin(id);
      let server = null;
      const change = next => {
        if (next === server) return;
        if (server) {
          end(id + '/' + server);
          end(id + '/online');
          save();
        }
        server = next;
        if (server) {
          begin(id + '/online');
          begin(id + '/' + server);
        }
      };
      const unsubscribe = proc.stdout && watchConnections(proc.stdout, options, change);
      if (!timer) timer = setInterval(save, 30000).unref();
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        unsubscribe?.();
        change(null);
        end(id);
        if (!active.size) { clearInterval(timer); timer = null; }
        save();
      };
      proc.once('exit', finish);
      proc.once('close', finish);
    });
  }
  return { track, snapshot, save };
}
module.exports = { createPlaytime };
