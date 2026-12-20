const {test} = require('node:test');
const assert = require('node:assert/strict');
const {resolveRoute} = require('../src/main/server-routes');
const s = require('../src/main/server-catalog').get('arcanum-machina');
const pref = route => ({['serverRoute.' + s.id]:route});
test('Auto checks three hosts, selects fastest online and keeps virtual hostname', async () => {
  const calls = [];
  const result = await resolveRoute(s, {}, async ({address}) => {
    calls.push(address.host);
    if (address.host.includes('.msk.')) throw Error('timeout');
    return {state:'online', latencyMs:address.host.includes('.pl.') ? 30 : 100};
  });
  assert.equal(new Set(calls).size,3);
  assert.equal(result.address.host,'arcanumandmachina.pl.millida.host');
});
test('Unavailable status does not block Quick Play, slow routes bounded', async () => {
  const result = await resolveRoute(s, pref('auto'), () => new Promise(()=>{}), 15);
  assert.equal(result.address.host,s.millidaHost);
  assert.equal((await resolveRoute(s,{},async()=>({state:'unknown'}))).route,'main');
});
test('Explicit choice and unrelated servers never trigger other probes', async () => {
  let n=0;
  for (const route of ['main','msk','pl']) assert.equal((await resolveRoute(s,pref(route),()=>n++)).route,route);
  const local={id:'fixture',address:{host:'example.org',port:25565}};
  assert.equal((await resolveRoute(local,{},()=>n++)).address,local.address);
  assert.equal(n,0);
});
