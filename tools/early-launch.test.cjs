'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const AdmZip = require('adm-zip');
const { watchStartup, analyzeLogs } = require('../src/main/crash-analyzer');
const { collectFiles } = require('../src/main/pack-publish');

test('early error spans chunks, detailed diagnosis upgrades once', () => {
  const events = [], watch = watchStartup(e => events.push(e));
  watch('[main/INFO] [EARLYDISPLAY/]: loading');
  watch('[main/ERROR] [EARLYDIS');
  assert.equal(events.length, 0);
  watch('PLAY/]: ERROR DISPLAY');
  assert.equal(events.length, 1);
  watch('java.util.zip.ZipException: invalid entry si');
  watch('ze (expected 0 but got 25 bytes)');
  watch('invalid entry size');
  assert.deepEqual(events.map(x => x.zip), [false, true]);
  assert.equal(analyzeLogs('invalid entry size (expected 0 but got 25 bytes)').zip, true);
});

test('publish checks physical records, including signed and unsigned descriptors', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moss-jar-'));
  t.after(() => fs.rmSync(dir, {recursive:true,force:true}));
  fs.mkdirSync(path.join(dir,'mods'));
  const check = bytes => {
    fs.writeFileSync(path.join(dir,'mods','sample.jar'),bytes);
    return collectFiles(dir);
  };
  const zip = new AdmZip();
  zip.addFile('META-INF/MANIFEST.MF', Buffer.from('Manifest-Version: 1.0\r\n\r\n'));
  const b = zip.toBuffer();
  assert.equal(check(b).length,1);
  const c = b.readUInt32LE(b.length-6);
  b[6] |= 8;
  b[c+8] |= 8;
  const descriptor = Buffer.from(b.subarray(14,26));
  b.fill(0,14,26);
  assert.throws(() => check(b), /sample.jar.*Data Descriptor/);
  for (const prefix of [Buffer.alloc(0),Buffer.from('504b0708','hex')]) {
    const data = Buffer.concat([b.subarray(0,c),prefix,descriptor,b.subarray(c)]);
    data.writeUInt32LE(c+12+prefix.length,data.length-6);
    assert.equal(check(data).length,1);
  }
  const folder = new AdmZip();
  folder.addFile('META-INF/',Buffer.alloc(0));
  const raw = folder.toBuffer();
  const offset = raw.readUInt32LE(raw.length-6);
  raw.writeUInt32LE(2,18);
  raw.writeUInt32LE(2,offset+20);
  assert.throws(() => check(raw), /STORED/);
  assert.throws(() => check(Buffer.from('broken')), /sample.jar/);
});
