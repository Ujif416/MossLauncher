const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createPlaytime } = require('../src/main/playtime');

const a = { type: 'offline', uuid: 'first' };
const b = { type: 'microsoft', uuid: 'other' };
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moss-time-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const file = path.join(dir,'playtime.json');
  let ms = 0;
  const clock = createPlaytime(file, () => ms);
  const play = account => {
    const proc = new EventEmitter();
    proc.stdout = new EventEmitter();
    clock.track(proc, account);
    proc.emit('spawn');
    return proc;
  };
  return { file, play, clock, advance: delta => { ms += delta; } };
}

test('no account, failed start and idle time do not count', t => {
  const {clock,advance} = setup(t);
  const proc = new EventEmitter();
  clock.track(proc,a);
  proc.emit('close',-1);
  advance(9000);
  assert.equal(clock.snapshot(null),null);
  assert.equal(clock.snapshot(a).totalMs,0);
});

const line = (proc, logger, message) => proc.stdout.emit('data', Buffer.from(
  '[16:45:02] [Render thread/INFO] [' + logger + ']: ' + message + '\n'));
const connect = (proc, host) => line(proc,'minecraft/ConnectScreen','Connecting to ' + host + ', 25565');
const enter = proc => line(proc,'minecraft/AdvancementTree','Loaded 271 advancements');
const leave = proc => line(proc,'Framework/','Unloading synced configs from server');

test('server clock excludes startup, failed login, world switching, chat and idle menu', t => {
  const {clock,advance,play,file} = setup(t);
  const proc=play(a);
  const arcanum = () => clock.snapshot(a).servers.find(s=>s.id==='arcanum-machina');
  advance(30000);
  connect(proc,'arcanumandmachina.msk.millida.host');
  line(proc,'minecraft/ChatComponent','[System] [CHAT] Loaded 42 advancements');
  advance(5000);
  leave(proc);
  enter(proc);
  assert.equal(arcanum().totalMs,0);
  connect(proc,'arcanumandmachina.pl.millida.host');
  advance(4000);
  proc.stdout.emit('data','[17дек.2026 21:04:49.236] [Render thread/INFO] [net.minecraft.advancements.AdvancementTree/]: Loaded 680 ad');
  proc.stdout.emit('data','vancements\r\n');
  advance(15000);
  enter(proc);
  advance(5000);
  assert.equal(arcanum().sessionMs,20000);
  line(proc,'PatPat/Client/','[PatPat/Client/DEBUG]: Disconnected from the server, reset current packets version to V1');
  advance(10000);
  assert.equal(arcanum().sessionMs,0);
  assert.equal(createPlaytime(file).snapshot(a).online.totalMs,20000);
  connect(proc,'other.example.org');
  enter(proc);
  advance(5000);
  assert.equal(clock.snapshot(a).online.running,false);
  connect(proc,'arcanumandmachina.millida.host');
  enter(proc);
  advance(4000);
  assert.equal(arcanum().sessionMs,4000);
  proc.emit('exit',1);
  assert.equal(arcanum().totalMs,24000);
  assert.equal(createPlaytime(file).snapshot(a).online.totalMs,24000);
});

test('simultaneous servers have separate clocks, account totals are a union', t => {
  const {clock,advance,play} = setup(t);
  const a1 = play(a), a2 = play(a);
  connect(a1,'createsky.tralala.club'); enter(a1); advance(5500);
  connect(a2,'arcanumandmachina.msk.millida.host'); enter(a2); advance(3200);
  leave(a1); advance(1000);
  assert.equal(clock.snapshot(a).online.sessionMs,9700);
  assert.deepEqual(clock.snapshot(a).servers.map(s=>s.totalMs).sort(),[4200,8700]);
  assert.equal(clock.snapshot(b).online.totalMs,0);
  a1.emit('close');
  a2.emit('close');
  assert.equal(clock.snapshot(a).online.totalMs,9700);
});

test('overlapping instances are one session, including crash and forced close', t => {
  const {clock,advance,play,file} = setup(t);
  const first = play(a);
  advance(9500);
  const second = play(a);
  advance(5000);
  first.emit('exit',1);
  first.emit('close',1);
  advance(6000);
  assert.equal(clock.snapshot(a).sessionMs,20500);
  second.emit('close',null);
  advance(9999);
  assert.equal(clock.snapshot(a).sessionMs,0);
  assert.equal(createPlaytime(file).snapshot(a).totalMs,20500);
  const third = play(a);
  advance(999);
  third.emit('exit',0);
  assert.equal(clock.snapshot(a).totalMs,21499);
});

test('checkpoints do not double count, isolated totals survive reload', t => {
  const {clock,advance,play,file} = setup(t);
  const first = play(a);
  advance(33333);
  clock.save();
  const second = play(b);
  advance(5000);
  clock.save();
  const copy = createPlaytime(file);
  assert.equal(copy.snapshot(a).totalMs,38333);
  assert.equal(copy.snapshot(b).totalMs,5000);
  assert.equal(copy.snapshot(b).running,false);
  first.emit('exit',0);
  advance(2000);
  second.emit('exit',0);
  assert.equal(createPlaytime(file).snapshot(a).totalMs,38333);
  assert.equal(createPlaytime(file).snapshot(b).totalMs,7000);
});

test('an unreadable time file does not prevent game startup or get overwritten', t => {
  const {clock,play,file} = setup(t);
  fs.writeFileSync(file, '{bad');
  const proc = play(a);
  proc.emit('exit',0);
  clock.save();
  assert.equal(fs.readFileSync(file,'utf8'),'{bad');
});
