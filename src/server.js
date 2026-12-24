'use strict';

// Local web studio. Binds 127.0.0.1 only. It can list, search, add and
// remove servers, check reachability and show the ssh command to run —
// it deliberately cannot open a session or run a command itself.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const storeLib = require('./store');
const checkLib = require('./check');
const sshLib = require('./ssh');

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1_000_000) reject(new Error('body too large'));
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function createServer(storeFile) {
  const indexHtml = path.join(__dirname, '..', 'public', 'index.html');
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    try {
      const store = storeLib.load(storeFile);
      if (req.method === 'GET' && url.pathname === '/') {
        return send(res, 200, fs.readFileSync(indexHtml, 'utf8'), 'text/html; charset=utf-8');
      }
      if (req.method === 'GET' && url.pathname === '/api/servers') {
        const q = url.searchParams.get('q') || '';
        const servers = storeLib.searchServers(store, q).map((s) => ({
          ...s, command: sshLib.commandLine(s),
        }));
        return send(res, 200, { servers, snippets: store.snippets, workspaces: store.workspaces });
      }
      if (req.method === 'POST' && url.pathname === '/api/servers') {
        const body = await readBody(req);
        const server = storeLib.addServer(store, body, { replace: Boolean(body.replace) });
        storeLib.save(store, storeFile);
        return send(res, 201, { server });
      }
      if (req.method === 'DELETE' && url.pathname.startsWith('/api/servers/')) {
        const name = decodeURIComponent(url.pathname.slice('/api/servers/'.length));
        storeLib.removeServer(store, name);
        storeLib.save(store, storeFile);
        return send(res, 200, { removed: name });
      }
      if (req.method === 'POST' && url.pathname === '/api/check') {
        const body = await readBody(req);
        const targets = body.name
          ? [storeLib.findServer(store, body.name)].filter(Boolean)
          : store.servers;
        if (body.name && !targets.length) throw new Error(`no server named "${body.name}"`);
        return send(res, 200, { results: await checkLib.checkServers(targets) });
      }
      return send(res, 404, { error: 'not found' });
    } catch (err) {
      return send(res, 400, { error: err.message });
    }
  });
}

function serve(storeFile, port = 8788) {
  const server = createServer(storeFile);
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

module.exports = { createServer, serve };
