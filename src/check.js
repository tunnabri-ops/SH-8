'use strict';

const net = require('node:net');

// One TCP connect with timing and, for SSH ports, the server banner.
// This proves reachability only — it never authenticates.
function tcpCheck(host, port, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = net.connect({ host, port });
    let banner = '';
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ host, port, ms: Date.now() - started, ...result });
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      // SSH servers speak first; give the banner a brief moment.
      setTimeout(() => finish({ ok: true, banner: banner.trim() || undefined }), 150);
    });
    socket.on('data', (chunk) => { banner += chunk.toString('utf8'); });
    socket.once('timeout', () => finish({ ok: false, error: `timeout after ${timeoutMs}ms` }));
    socket.once('error', (err) => finish({ ok: false, error: err.code || err.message }));
  });
}

async function checkServers(servers, timeoutMs) {
  const results = [];
  for (const server of servers) {
    const r = await tcpCheck(server.hostname, server.port || 22, timeoutMs);
    results.push({ name: server.name, ...r });
  }
  return results;
}

module.exports = { tcpCheck, checkServers };
