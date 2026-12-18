'use strict';
const { servers } = require('../shared/server-catalog.json');
const { selectedRoute } = require('./server-routes');

// Only retain known server IDs. Never store addresses, chat or raw log lines.
function watchConnections(stream, options, change) {
  const known = new Map();
  for (const server of servers) {
    for (const {host, port} of Object.values(selectedRoute(server, {}).routes)) {
      known.set(host.toLowerCase() + ':' + port, server.id);
    }
    if (server.millidaHost) known.set(server.millidaHost + ':25565', server.id);
  }
  if (options.serverId && options.directConnect) {
    const addr = options.directConnect.toLowerCase();
    known.set(addr.includes(':') ? addr : addr + ':25565', options.serverId);
  }
  let pending = '', target = null;
  function read(chunk) {
    const lines = (pending + chunk.toString()).split('\n');
    pending = lines.pop().slice(-2048);
    for (const raw of lines) {
      const line = raw.replace(/\x1b\[[0-9;]*m/g, '').trimEnd();
      const event = line.match(/^\[[^\]]+\] \[Render thread\/(?:INFO|WARN)\](?: \[([^\]]+)\])?: (.*)$/);
      if (!event || event[2].includes('[CHAT]')) continue;
      const [, logger = '', message] = event;
      const connect = message.match(/^Connecting to ([a-z0-9.-]+), (\d+)$/i);
      if (connect && (!logger || logger.includes('ConnectScreen'))) {
        change(null);
        target = known.get(connect[1].toLowerCase() + ':' + connect[2]);
      } else if (/^(?:Stopping!|Starting integrated minecraft server|Unloading synced configs from server|Disconnected from server|Disconnecting from server|Can't connect to server|Connection lost|Client disconnected|Failed to connect to)/i.test(message) ||
                 /^(?:\[PatPat[^\]]*\]: )?Disconnected from the server/.test(message)) {
        target = null;
        change(null);
      } else if (target && (!logger || logger.includes('AdvancementTree')) &&
                 /^Loaded \d+ advancements$/.test(message)) {
        change(target);
        target = null;
      }
    }
  }
  stream.on('data', read);
  return () => stream.off('data', read);
}
module.exports = { watchConnections, servers };
