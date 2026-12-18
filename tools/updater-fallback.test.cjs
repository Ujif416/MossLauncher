const test=require('node:test');
const assert=require('node:assert/strict');
const net=require('../src/main/net');
const updater=require('../src/main/updater');
const settings={updateRepo:'Ujif416/MossLauncher'};
test('installation refreshes official metadata and ignores renderer-supplied link and checksum', async t=>{
  const version='99.0.0', repo=settings.updateRepo, portable=updater.isPortableBuild();
  const name='MossLauncher-'+(portable?'Portable':'Setup')+'-'+version+'-x64.exe';
  const url='https://github.com/'+repo+'/releases/download/v'+version+'/'+name;
  const hash='c'.repeat(64);
  const data={tag_name:'v'+version,assets:[{name,browser_download_url:url,digest:'sha256:'+hash}]};
  t.mock.method(net,'fetchJson',async()=>data);
  const download=t.mock.method(net,'downloadFile',async()=>{throw Error('offline test');});
  const request={repo,latestVersion:version,portable,asset:{name,url:'https://example.org/a.exe',sha256:'f'.repeat(64)}};
  await assert.rejects(updater.installChecked(settings,request),/offline test/);
  assert.equal(download.mock.calls[0].arguments[0],url);
  assert.ok(download.mock.calls.every(c=>c.arguments[2].sha256===hash));
  const before=download.mock.callCount();
  await assert.rejects(updater.installChecked(settings,{...request,latestVersion:'1.0.1'}),/изменился/);
  data.assets[0].browser_download_url='https://example.org/'+name;
  await assert.rejects(updater.installChecked(settings,request),/Адрес выпуска/);
  assert.equal(download.mock.callCount(),before);
});
const manifest=['Setup','Portable'].map((k,i)=>String(i+1).repeat(64)+'  MossLauncher-'+k+'-1.0.19-x64.exe').join('\r\n');
function offline(t,body=manifest,status=403){
  t.mock.method(net,'fetchJson',async()=>{throw Object.assign(Error('quota'),{status});});
  return t.mock.method(net,'request',async url=>{
    assert.equal(url,'https://github.com/Ujif416/MossLauncher/releases/latest/download/SHA256SUMS.txt');
    return {status:200,body:Buffer.from(body)};
  });
}
for(const portable of [false,true])test('official release without API, portable='+portable,async t=>{
  const before=process.env.PORTABLE_EXECUTABLE_FILE;
  t.after(()=>{if(before===undefined)delete process.env.PORTABLE_EXECUTABLE_FILE;else process.env.PORTABLE_EXECUTABLE_FILE=before;});
  if(portable)process.env.PORTABLE_EXECUTABLE_FILE='app.exe';else delete process.env.PORTABLE_EXECUTABLE_FILE;
  offline(t,manifest,portable?429:403);
  const x=await updater.checkForUpdates(settings);
  assert.equal(x.latestVersion,'1.0.19');
  assert.equal(x.asset.sha256,(portable?'2':'1').repeat(64));
  assert.equal(x.asset.url,'https://github.com/Ujif416/MossLauncher/releases/download/v1.0.19/MossLauncher-'+(portable?'Portable':'Setup')+'-1.0.19-x64.exe');
});
test('reject mixed versions',async t=>{
  offline(t,manifest.replace('1.0.19','1.0.20'));
  await assert.rejects(updater.checkForUpdates(settings),/Не удалось/);
});
test('custom repositories stay separate',async t=>{
  const req=offline(t);
  await assert.rejects(updater.checkForUpdates({updateRepo:'another/project'}),/quota/);
  assert.equal(req.mock.callCount(),0);
});
test('missing checksum prevents installer launch',async t=>{
  const download=t.mock.method(net,'downloadFile',async()=>{throw Error('unexpected download')});
  await assert.rejects(updater.downloadAndInstall({asset:{url:'https://example.org/a.exe',name:'a.exe'}}),/SHA-256/);
  assert.equal(download.mock.callCount(),0);
});
test('mirror pins the same version and checksum without executing anything',async t=>{
  offline(t);
  const x=await updater.checkForUpdates(settings);
  const urls=[];
  t.mock.method(net,'downloadFile',async (url,dest,opts)=>{
    urls.push(url);assert.equal(opts.sha256,x.asset.sha256);throw Error('offline test');
  });
  await assert.rejects(updater.downloadAndInstall(x),/offline test/);
  assert.deepEqual(urls,[x.asset.url,'https://s3.twcstorage.ru/16ea7843-721c-40d2-8233-7e888b857134/launcher/releases/1.0.19/'+x.asset.name]);
});
