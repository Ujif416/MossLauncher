'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path'), assert = require('assert/strict');
const root = path.resolve(__dirname, '..');
const released = process.argv.includes('--release');
const source = process.argv.includes('--moves-test') ? path.join(root, 'exports/Arcanum-Punchy-Moves/launcher/win-unpacked/resources/app.asar') : process.argv.includes('--routes-test') ? path.join(root, 'exports/Arcanum-Routes/launcher/win-unpacked/resources/app.asar') : released ? path.join(root, 'release', require('../package.json').version, 'win-unpacked/resources/app.asar') : root;
const fixture = fs.mkdtempSync(path.join(root, 'build', 'servers-check-')); app.setPath('userData', path.join(fixture, 'user-data'));
const report = path.join(root, 'build', released ? 'servers-release-check.log' : 'servers-check.log'); fs.writeFileSync(report, '');
const log = s => { fs.appendFileSync(report, s + '\n'); console.log(s); };
const load = name => require(path.join(source, 'src', name));
const protocol = load('main/protocol'); protocol.registerScheme();
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  const { EVENTS } = load('shared/constants');
  load('main/settings').setSettings({ gameDir: path.join(fixture, 'game') });
  const catalog = load('main/server-catalog'), bundled = load('shared/server-catalog.json');
  bundled.servers[0].millidaHost = 'fixture.millida.host';
  catalog.refresh = async () => ({ catalog: bundled, warning: '' });
  const servers = load('main/servers');
  servers.status = async () => ({ state: 'online', playersOnline: 3, playersMax: 20 });
  load('main/net').fetchJson = async url => { if (url.includes('version_manifest')) return { versions: [] }; throw new Error('Unexpected external request: ' + url); };
  protocol.handle(path.join(source, 'src/renderer'), path.join(source, 'assets/mosslauncher-complete'));
  const w = new BrowserWindow({ show: false, width: 1280, height: 820, webPreferences: { offscreen: true, backgroundThrottling: false, preload: path.join(source, 'src/preload/preload.js'), sandbox: false, contextIsolation: true } });
  load('main/ipc-handlers').register(w); await w.loadURL('app://launcher/index.html');
  const js = code => w.webContents.executeJavaScript(code);
  const wait = async code => { for (let i = 0; i < 100; i++) { if (await js(code)) return; await sleep(50); } throw new Error('UI timeout ' + code); };
  await wait(`!!document.querySelector('.home')`);
  await js(`import('./app-state.js').then(({appState})=>{window.testState=appState;appState.navigateTo('servers')})`);
  await wait(`document.querySelector('.server-card__online')?.textContent.includes('3 / 20')`);
  for (const route of ['msk', 'pl']) {
    await js(`{
      const choice = document.querySelector('.server-card__route');
      choice.value = '${route}';
      choice.dispatchEvent(new Event('change'));
    }`);
    await wait(`document.querySelector('.server-card__address').textContent.includes('fixture.${route}.millida.host')`);
    assert.equal(load('main/settings').getSettings()['serverRoute.create-skybound'], route);
  }
  log('PASS Moscow and Warsaw selection in server card and saved preferences');
  if (bundled.servers.some(s => s.id === 'arcanum-machina')) {
    const card = 'document.querySelector(\'.server-card[data-server-id="arcanum-machina"]\')';
    const region = card + '.querySelector(".server-card__route")';
    assert.deepEqual(await js(`[...${region}.options].map(o => o.textContent)`), ['Авто', 'Основной', 'Москва', 'Варшава']);
    assert.equal(await js(`${region}.value`), 'auto');
    for (const key of ['main', 'pl', 'msk', 'auto']) {
      await js(`${region}.value='${key}'; ${region}.dispatchEvent(new Event('change'))`);
      await wait(`${card}.querySelector('.server-card__address').textContent.includes('arcanumandmachina.${key==="main"||key==="auto"?"":key+"."}millida.host')`);
      await wait(`!${region}.disabled`);
      assert.equal(load('main/settings').getSettings()['serverRoute.arcanum-machina'], key);
      assert.equal(load('main/settings').getSettings()['serverRoute.create-skybound'], 'pl');
    }
    log('PASS Arcanum default Auto, Warsaw, Moscow and separate settings');
    if (!process.argv.includes('--routes-test')) {
      const moves = card + '.querySelector(".server-card__moves [role=switch]")';
      assert.equal(await js('document.querySelectorAll(".server-card__moves").length'), 1);
      assert.equal(await js(moves + '.getAttribute("aria-checked")'), 'false');
      for (const active of [true, false]) {
        await js(moves + '.click()');
        await wait('!' + moves + '.disabled');
        assert.equal(load('main/settings').getSettings().arcanumPunchyMoves, active);
        assert.equal(await js(moves + '.getAttribute("aria-checked")'), String(active));
        if (active && process.argv.includes('--moves-test')) {
          await js(card + '.scrollIntoView({block:"center",behavior:"instant"})');
          await sleep(550);
          fs.writeFileSync(path.join(root, 'exports/Arcanum-Punchy-Moves/preview.png'),
            (await w.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG());
        }
      }
      log('PASS optional Punchy Moves switch is Arcanum only and persists both states');
    }
    assert.deepEqual(await js(`[...document.querySelectorAll('.server-card')].map(card => card.dataset.serverId)`), bundled.servers.map(s => s.id));
    const publisher = load('main/pack-publish');
    let target;
    publisher.publish = async opts => { target = opts.serverId; return { unchanged: true, revision: 'fixture' }; };
    await js(`document.querySelector('.servers .view-head button').click()`);
    await wait(`!!document.querySelector('select option[value="arcanum-machina"]')`);
    await js(`document.querySelector('select option[value="arcanum-machina"]').parentElement.value='arcanum-machina'; [...document.querySelectorAll('button')].find(b => b.textContent==='Опубликовать').click()`);
    await wait(`!document.querySelector('select option[value="arcanum-machina"]') && document.querySelectorAll('.server-card').length===2`);
    assert.equal(target, 'arcanum-machina');
    log('PASS both server cards and Arcanum publication target through renderer and IPC');
  }
  assert.equal(await js(`document.querySelector('.server-card__version').textContent.includes('21.1.266')`), true);
  await sleep(700);
  w.webContents.send(EVENTS.SERVER_STATE, { id: 'create-skybound', state: 'preparing', stage: 'download', done: 0, total: 100, unit: 'bytes' });
  await wait(`document.querySelector('.server-card__play').disabled`);
  await js(`window.refs={card:document.querySelector('.server-card'),buttons:[...document.querySelectorAll('.content button')],bar:document.querySelector('.server-card__bar')};refs.buttons[0].focus();window.focused=document.activeElement;window.rects=refs.buttons.map(b=>JSON.stringify(b.getBoundingClientRect().toJSON()));window.animations=0;document.querySelector('.content').addEventListener('animationstart',e=>{if(e.target.closest('button'))animations++})`);
  for (let i = 1; i <= 100; i++) w.webContents.send(EVENTS.SERVER_STATE, { id: 'create-skybound', state: 'preparing', stage: 'download', done: i, total: 100, unit: 'bytes', file: 'Длинное имя '.repeat(100) });
  await wait(`document.querySelector('.server-card__bar').getAttribute('aria-valuenow')==='100'`);
  assert.equal(await js(`refs.card===document.querySelector('.server-card') && refs.bar===document.querySelector('.server-card__bar') && refs.buttons.every((b,i)=>b===document.querySelectorAll('.content button')[i] && rects[i]===JSON.stringify(b.getBoundingClientRect().toJSON())) && focused===document.activeElement && animations===0`), true);
  log('PASS card: 100 real IPC progress events preserve nodes, geometry, focus, and button animations');
  await w.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true }); await sleep(200);
  fs.writeFileSync(path.join(root, 'build', 'servers-progress.png'), (await w.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG());
  const mods = path.join(catalog.paths(path.join(fixture, 'game'), 'create-skybound').game, 'mods'); fs.mkdirSync(mods, { recursive: true });
  for (let i = 0; i < 395; i++) fs.writeFileSync(path.join(mods, `mod-${i}.jar`), 'fixture');
  await js(`document.querySelector('.server-card__actions button').click()`);
  await wait(`document.querySelectorAll('.server-mods__item').length===395`);
  await js(`window.search=document.querySelector('.server-mods input');search.value='mod-394';search.dispatchEvent(new Event('input'));search.focus()`);
  w.webContents.send(EVENTS.SERVER_STATE, { id: 'create-skybound', state: 'preparing', stage: 'assets', done: 10, total: 100 }); await sleep(100);
  assert.equal(await js(`document.activeElement===search && document.querySelectorAll('.server-mods__item').length===1`), true);
  await js(`testState.navigateTo('home')`); assert.equal(await js(`!!document.querySelector('.server-mods')`), false);
  await js(`testState.navigateTo('servers')`); await wait(`!!document.querySelector('.server-card')`);
  w.webContents.send(EVENTS.SERVER_STATE, { id: 'create-skybound', state: 'error', message: 'Проверочная ошибка загрузки', done: 0, total: 0 });
  await wait(`document.querySelector('.server-card__play').textContent==='Повторить'`);
  assert.equal(await js(`document.querySelector('.server-card__play').disabled`), false);
  w.webContents.send(EVENTS.SERVER_STATE, { id: 'create-skybound', state: 'preparing', stage: 'loader', done: 0, total: 0 });
  await wait(`document.querySelector('.server-card__bar--indeterminate')`);
  assert.equal(await js(`document.querySelector('.server-card__bar').hasAttribute('aria-valuenow')`), false);
  servers.play = () => ({ started:false,state:{id:'create-skybound',state:'error',message:'Повторная попытка доступна',cancelling:false} });
  await js(`testState.update({selectedAccount:'fixture'});document.querySelector('.server-card__play').disabled=false;document.querySelector('.server-card__play').click()`);
  await wait(`document.querySelector('.server-card__play').disabled===false && document.querySelector('.server-card__message').textContent==='Повторная попытка доступна'`);
  log('PASS rejected duplicate request restores retry button');
  log('PASS mod list/search/focus, unknown-size stage, error/retry, navigation cleanup, exact loader label and SLP display');
  w.destroy(); log('COMPLETE'); app.exit(0);
}).catch(e => { log(e.stack); app.exit(1); });
