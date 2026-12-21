'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { apply, editPacks } = require('../src/main/punchy-moves');
const { collectFiles } = require('../src/main/pack-files');
const server = { id: 'arcanum-machina', minecraft: '1.21.1', loader: {type: 'neoforge'} };
const pack = 'Fluid & Foolish 1.0.1.zip';
const jar = 'punchy-moves-1.1-neoforge-1.21.1.jar';
const original = 'lang:ru_ru\r\nresourcePacks:["vanilla","file/other.zip"]\r\nkey_key.togglePerspective:key.keyboard.f5\r\n';
const samples = process.env.MOSS_MOVES_FIXTURE;
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'moss-punchy-'));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  const game = path.join(root, 'game');
  for (const dir of ['mods','resourcepacks']) fs.mkdirSync(path.join(game,dir),{ recursive:true });
  const options = path.join(game, 'options.txt');
  fs.writeFileSync(options,original);
  return { root,game,options,mod:path.join(game,'mods',jar),zip:path.join(game,'resourcepacks',pack) };
}
test('resource selection preserves other lines, defaults, CRLF and escaped ampersand',()=>{
  const text = editPacks(original,true);
  assert.equal(editPacks(text,false),original);
  assert.equal(editPacks(text,true),text);
  const escaped=text.replace('&','\\u0026');
  assert.equal(editPacks(escaped,true),escaped);
  assert.equal(editPacks(escaped,false),original);
  assert.equal(editPacks('',true,original),'resourcePacks:["vanilla","file/other.zip","file/'+pack+'"]\n');
  assert.throws(()=>editPacks('resourcePacks:bad',true),/options/);
});
test('opt-in is isolated, cancellation and incorrect downloads leave files untouched',async t=>{
  const d=fixture(t);
  const fetchFile=async()=>Buffer.from('bad');
  await apply({...server,id:'create-skybound'},d,true,{fetchFile});
  await apply(server,d,false,{fetchFile});
  await assert.rejects(apply(server,d,true,{signal:AbortSignal.abort(),fetchFile}),{name:'AbortError'});
  await assert.rejects(apply(server,d,true,{fetchFile}),/SHA-512/);
  assert.equal(fs.readFileSync(d.options,'utf8'),original);
  assert.equal(fs.existsSync(d.mod)||fs.existsSync(d.zip),false);
});
test('conflicting user versions are preserved and optional files are excluded from publication',async t=>{
  const d=fixture(t);
  const other=path.join(d.game,'mods','punchy-moves-old.jar');
  fs.writeFileSync(other,'old');
  fs.writeFileSync(d.mod,'mine');
  fs.writeFileSync(d.zip,'zip');
  await assert.rejects(apply(server,d,true),/другая версия/);
  fs.unlinkSync(other);
  await assert.rejects(apply(server,d,true),/отличается/);
  await apply(server,d,false);
  assert.equal(fs.readFileSync(d.mod,'utf8'),'mine');
  fs.writeFileSync(path.join(d.game,'resourcepacks','other.zip'),'other');
  assert.deepEqual(collectFiles(d.game).map(f=>f.path),['resourcepacks/other.zip']);
});
test('real files: atomic pair, cached launch, repair, disable and preservation of manual files', {skip:!samples}, async t=>{
  const d=fixture(t);
  const get=async f=>fs.readFileSync(path.join(samples,f.folder,f.name));
  await assert.rejects(apply(server,d,true,{fetchFile:async f=>f.name===pack?Buffer.from('bad'):get(f)}),/SHA-512/);
  assert.equal(fs.existsSync(d.mod)||fs.existsSync(d.zip),false);
  assert.equal(fs.readFileSync(d.options,'utf8'),original);
  await apply(server,d,true,{fetchFile:get});
  assert.ok(fs.existsSync(d.mod)&&fs.existsSync(d.zip));
  assert.equal(fs.readFileSync(d.options,'utf8'),editPacks(original,true));
  await apply(server,d,true,{fetchFile:async()=>assert.fail('downloaded again')});
  fs.unlinkSync(d.zip);
  await apply(server,d,true,{fetchFile:get});
  assert.ok(fs.existsSync(d.zip));
  await apply(server,d,false);
  assert.equal(fs.existsSync(d.mod)||fs.existsSync(d.zip),false);
  assert.equal(fs.readFileSync(d.options,'utf8'),original);
  fs.copyFileSync(path.join(samples,'mods',jar),d.mod);
  await apply(server,d,true,{fetchFile:get});
  await apply(server,d,false);
  assert.ok(fs.existsSync(d.mod)&&!fs.existsSync(d.zip));
});
test('live Modrinth: fresh profile, no requests on second launch', {skip:!process.env.MOSS_MOVES_LIVE}, async t=>{
  const d=fixture(t);
  fs.unlinkSync(d.options);
  await apply(server,d,true);
  assert.ok(fs.existsSync(d.mod)&&fs.existsSync(d.zip));
  assert.equal(fs.readFileSync(d.options,'utf8'),editPacks('',true));
  await apply(server,d,true,{fetchFile:async()=>assert.fail('downloaded again')});
  await apply(server,d,false);
});
test('Arcanum play synchronizes first and applies optional files before spawning Java', {skip:!samples}, async t=>{
  const tmp=fixture(t);
  const cat=require('../src/main/server-catalog');
  const servers=require('../src/main/servers');
  const mc=require('../src/main/minecraft');
  const target=cat.get(server.id);
  const dirs=cat.paths(tmp.root,server.id);
  const version='neoforge-'+target.loader.version;
  const paths=mc.gameDirs({gameDir:dirs.runtime});
  fs.mkdirSync(paths.versionDir(version),{recursive:true});
  fs.writeFileSync(path.join(paths.versionDir(version),'.moss-installed'),'{}');
  fs.writeFileSync(paths.versionJson(version),JSON.stringify({id:version,inheritsFrom:target.minecraft,arguments:{game:['--fml.neoForgeVersion',target.loader.version]}}));
  t.mock.method(cat,'refresh',async()=>({warning:''}));
  t.mock.method(cat,'index',async()=>[]);
  t.mock.method(require('../src/main/settings'),'getSettings',()=>({gameDir:tmp.root,arcanumPunchyMoves:true,['serverRoute.'+server.id]:'main'}));
  t.mock.method(require('../src/main/auth'),'getSelectedAccount',async()=>({username:'Test'}));
  t.mock.method(require('../src/main/java'),'detectJava',async()=>({found:{major:21}}));
  t.mock.method(mc,'installVersion',async()=>{});
  const stages=[];
  t.mock.method(require('../src/main/server-sync'),'sync',async()=>{
    stages.push('sync');
    fs.mkdirSync(dirs.game,{recursive:true});
    fs.writeFileSync(path.join(dirs.game,'options.txt'),original);
  });
  t.mock.method(require('../src/main/punchy-moves'),'apply',async(s,d,enabled,opts)=>{
    assert.equal(enabled,true);
    stages.push('moves');
    return apply(s,d,enabled,{...opts,fetchFile:async f=>fs.readFileSync(path.join(samples,f.folder,f.name))});
  });
  t.mock.method(mc,'launch',async(_v,_s,_a,_log,opts)=>{
    assert.equal(opts.instanceDir,dirs.game);
    assert.ok(fs.existsSync(path.join(dirs.game,'mods',jar)));
    assert.ok(fs.existsSync(path.join(dirs.game,'resourcepacks',pack)));
    assert.equal(fs.readFileSync(path.join(dirs.game,'options.txt'),'utf8'),editPacks(original,true));
    stages.push('launch');
    return {code:0};
  });
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('launch timeout')),5000);
    t.after(()=>clearTimeout(timer));
    servers.configure((type,s)=>{
      if(type==='state'&&s.state==='error')reject(new Error(s.message));
      if(type==='state'&&s.state==='idle')resolve();
    });
    servers.play(server.id);
  });
  assert.deepEqual(stages,['sync','moves','launch']);
});
