'use strict';
const { Resolver } = require('node:dns').promises;
const { isIP } = require('node:net');

const resolver = new Resolver({ timeout: 1500, tries: 2 });
const millida = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.millida\.host$/i;

function routesFor(server) {
  const { host, port } = server.address;
  const routes = { auto: server.address };
  const name = millida.exec(server.millidaHost || host)?.[1];
  if (name && (server.millidaHost || port === 25565)) {
    routes.main = { host: name + '.millida.host', port: 25565 };
    routes.msk = { host: name + '.msk.millida.host', port: 25565 };
    routes.pl = { host: name + '.pl.millida.host', port: 25565 };
  }
  return routes;
}

function selectedRoute(server, preferences) {
  const routes = routesFor(server);
  const saved = preferences['serverRoute.' + server.id];
  const route = Object.hasOwn(routes, saved) ? saved : 'auto';
  return { routes, route, address: routes[route] };
}

// Probe in parallel. Keep the original host, including when DNS uses SRV.
async function resolveRoute(server, preferences, probe, timeout = 4800) {
  const { route, routes, address } = selectedRoute(server, preferences);
  if (route !== 'auto' || !routes.main) return { address, route };
  const results = [];
  let timer;
  const checks = ['main', 'msk', 'pl'].map(async key => {
    try {
      const status = await probe({ address: routes[key] });
      if (status.state === 'online' && Number.isFinite(status.latencyMs))
        results.push({ route: key, address: routes[key], status });
    } catch { /* One failed route must not block launch. */ }
  });
  await Promise.race([Promise.all(checks), new Promise(done => { timer = setTimeout(done, timeout); })]);
  clearTimeout(timer);
  return results.sort((a, b) => a.status.latencyMs - b.status.latencyMs
    || Number(b.route === 'main') - Number(a.route === 'main'))[0]
    || { address: routes.main, route: 'main', status: { state: 'unknown' } };
}

async function endpoints(address, dns = resolver, random = Math.random) {
  const { host, port } = address;
  if (port !== 25565 || isIP(host)) return [address];
  let records;
  try {
    records = await dns.resolveSrv('_minecraft._tcp.' + host);
  } catch {
    return [address];
  }
  if (!records.length) return [address];
  const result = [];
  const remaining = records.filter(r => r.name && r.name !== '.' && r.port > 0)
    .sort((a, b) => a.priority - b.priority);
  while (remaining.length) {
    const group = remaining.filter(r => r.priority === remaining[0].priority);
    const total = group.reduce((sum, r) => sum + r.weight, 0);
    let ticket = random() * (total || group.length);
    const index = group.findIndex(record => {
      ticket -= total ? record.weight : 1;
      return ticket < 0;
    });
    const [record] = remaining.splice(index, 1);
    result.push({ host: record.name.replace(/\.$/, ''), port: record.port });
  }
  return result;
}

module.exports = { millida, selectedRoute, resolveRoute, endpoints };
