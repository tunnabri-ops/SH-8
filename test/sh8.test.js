'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { sshconfig, store, fuzzy, vault, check, ssh, mcp, server } = require('../src');

const CONFIG = `
# a comment
Host web-1 web1
    HostName web1.example.com
    User deploy
    IdentityFile ~/.ssh/id_ed25519
    LocalForward 8080 localhost:80
    CustomOption keep-me

Host db-1
    HostName=10.0.0.5
    Port 2222
    ProxyJump web-1

Host *.internal !secret.internal
    User ops
    ServerAliveInterval 30

Host *
    User default-user
    ForwardAgent no
`;

test('parses hosts, aliases, forwards and unknown options', () => {
  const hosts = sshconfig.parse(CONFIG);
  assert.equal(hosts.length, 4);
  assert.deepEqual(hosts[0].aliases, ['web-1', 'web1']);
  assert.equal(hosts[0].hostname, 'web1.example.com');
  assert.deepEqual(hosts[0].localForwards, ['8080 localhost:80']);
  assert.equal(hosts[0].options.CustomOption, 'keep-me');
  assert.equal(hosts[1].port, 2222);
});

test('resolve applies first-value-wins and Host * defaults', () => {
  const hosts = sshconfig.parse(CONFIG);
  const web = sshconfig.resolve(hosts, 'web-1');
  assert.equal(web.user, 'deploy'); // not overwritten by Host *
  assert.equal(web.forwardAgent, 'no'); // filled in by Host *
  const db = sshconfig.resolve(hosts, 'db-1');
  assert.equal(db.user, 'default-user');
  assert.equal(db.proxyJump, 'web-1');
});

test('resolve honours wildcard and negated patterns', () => {
  const hosts = sshconfig.parse(CONFIG);
  assert.equal(sshconfig.resolve(hosts, 'api.internal').user, 'ops');
  assert.equal(sshconfig.resolve(hosts, 'secret.internal').user, 'default-user');
  assert.equal(sshconfig.resolve(hosts, 'api.internal').serverAliveInterval, 30);
});

test('concreteHosts skips wildcards and defaults hostname/port', () => {
  const names = sshconfig.concreteHosts(sshconfig.parse(CONFIG)).map((h) => h.aliases[0]);
  assert.deepEqual(names.sort(), ['db-1', 'web-1', 'web1']);
  const db = sshconfig.concreteHosts(sshconfig.parse(CONFIG)).find((h) => h.aliases[0] === 'db-1');
  assert.equal(db.hostname, '10.0.0.5');
});

test('stringify round-trips through parse', () => {
  const servers = [
    { name: 'web-1', hostname: 'web1.example.com', user: 'deploy', port: 22,
      identityFile: '~/.ssh/id_ed25519', localForwards: ['8080 localhost:80'], options: {} },
    { name: 'db-1', hostname: '10.0.0.5', port: 2222, proxyJump: 'web-1', options: {} },
  ];
  const text = sshconfig.stringify(servers);
  assert.ok(!/Port 22\n/.test(text)); // default port omitted
  const back = sshconfig.concreteHosts(sshconfig.parse(text));
  assert.equal(back[0].user, 'deploy');
  assert.deepEqual(back[0].localForwards, ['8080 localhost:80']);
  assert.equal(back[1].port, 2222);
  assert.equal(back[1].proxyJump, 'web-1');
});

test('store add/find/remove with validation', () => {
  const s = store.emptyStore();
  store.addServer(s, { name: 'web-1', hostname: 'example.com', tags: ['web', 'web'] });
  assert.deepEqual(store.findServer(s, 'web-1').tags, ['web']);
  assert.throws(() => store.addServer(s, { name: 'web-1', hostname: 'x' }), /already exists/);
  store.addServer(s, { name: 'web-1', hostname: 'new.example.com' }, { replace: true });
  assert.equal(store.findServer(s, 'web-1').hostname, 'new.example.com');
  assert.throws(() => store.addServer(s, { name: 'bad name!', hostname: 'x' }), /server name/);
  assert.throws(() => store.addServer(s, { name: 'ok', hostname: 'x', port: 99999 }), /invalid port/);
  store.removeServer(s, 'web-1');
  assert.equal(store.findServer(s, 'web-1'), null);
  assert.throws(() => store.removeServer(s, 'web-1'), /no server/);
});

test('store persists to disk with 0600 permissions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sh8-'));
  const file = path.join(dir, 'store.json');
  const s = store.emptyStore();
  store.addServer(s, { name: 'a', hostname: 'a.example.com' });
  store.save(s, file);
  assert.equal(store.load(file).servers[0].name, 'a');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(store.load(path.join(dir, 'missing.json')), store.emptyStore());
});

test('search filters by tag/group and ranks fuzzy matches', () => {
  const s = store.emptyStore();
  store.addServer(s, { name: 'web-1', hostname: 'web1.example.com', group: 'prod', tags: ['eu'] });
  store.addServer(s, { name: 'web-2', hostname: 'web2.example.com', group: 'prod', tags: ['us'] });
  store.addServer(s, { name: 'db-1', hostname: 'db.example.com', group: 'data', tags: ['eu'] });
  assert.deepEqual(store.searchServers(s, 'wb1').map((x) => x.name), ['web-1']);
  assert.deepEqual(store.searchServers(s, '', { tag: 'eu' }).map((x) => x.name), ['web-1', 'db-1']);
  assert.deepEqual(store.searchServers(s, 'web', { group: 'data' }), []);
  assert.ok(fuzzy.score('web', 'web-1') > fuzzy.score('wb', 'web-1'));
  assert.equal(fuzzy.score('zzz', 'web-1'), -1);
});

test('snippets and workspaces validate references', () => {
  const s = store.emptyStore();
  store.addServer(s, { name: 'web-1', hostname: 'example.com' });
  store.addSnippet(s, { name: 'disk', command: 'df -h' });
  assert.equal(s.snippets[0].command, 'df -h');
  assert.throws(() => store.addSnippet(s, { name: 'x' }), /needs a command/);
  store.addWorkspace(s, { name: 'morning', servers: ['web-1'] });
  assert.throws(() => store.addWorkspace(s, { name: 'bad', servers: ['ghost'] }), /unknown server/);
});

test('vault encrypts, decrypts and rejects a wrong passphrase', () => {
  const data = { servers: [{ name: 'web-1' }], secret: 'not-in-plain-text' };
  const text = vault.encrypt(data, 'correct horse');
  assert.ok(!text.includes('not-in-plain-text'));
  assert.deepEqual(vault.decrypt(text, 'correct horse'), data);
  assert.throws(() => vault.decrypt(text, 'wrong'), /wrong passphrase/);
  assert.throws(() => vault.decrypt('{}', 'x'), /not a vault/);
  assert.throws(() => vault.encrypt(data, ''), /passphrase is required/);
});

test('ssh args cover port, key, jump, forwards and command', () => {
  const serverDef = {
    name: 'db-1', hostname: '10.0.0.5', user: 'admin', port: 2222,
    identityFile: '~/.ssh/id_ed25519', proxyJump: 'web-1',
    localForwards: ['5432 localhost:5432'], options: { ConnectTimeout: '5' },
  };
  const args = ssh.buildSshArgs(serverDef, { command: 'uptime' });
  assert.deepEqual(args.slice(0, 2), ['-p', '2222']);
  assert.ok(args.includes('-J') && args.includes('web-1'));
  assert.ok(args.includes('5432 localhost:5432'));
  assert.ok(args.includes('ConnectTimeout=5'));
  assert.equal(args[args.length - 2], 'admin@10.0.0.5');
  assert.equal(args[args.length - 1], 'uptime');
  assert.ok(!args.some((a) => a.startsWith('~'))); // home expanded
  assert.match(ssh.commandLine(serverDef), /^ssh /);
});

test('tcpCheck reports ok with banner and failure for a closed port', async () => {
  const srv = net.createServer((socket) => socket.write('SSH-2.0-test\r\n'));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  const ok = await check.tcpCheck('127.0.0.1', port);
  assert.equal(ok.ok, true);
  assert.equal(ok.banner, 'SSH-2.0-test');
  srv.close();
  const closed = await check.tcpCheck('127.0.0.1', port, 1000);
  assert.equal(closed.ok, false);
});

test('mcp tools list, search and refuse unknown tools', async () => {
  const s = store.emptyStore();
  store.addServer(s, { name: 'web-1', hostname: 'example.com', user: 'deploy' });
  const list = await mcp.handleMessage(s, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(list.result.tools.length, 5);
  const call = await mcp.handleMessage(s, {
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'ssh_command', arguments: { name: 'web-1' } },
  });
  assert.match(call.result.content[0].text, /deploy@example\.com/);
  const bad = await mcp.handleMessage(s, {
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'connect', arguments: {} },
  });
  assert.ok(bad.error);
});

test('web studio API lists, adds, checks and removes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sh8-web-'));
  const file = path.join(dir, 'store.json');
  const srv = await server.serve(file, 0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const home = await fetch(base + '/');
    assert.match(await home.text(), /SH-8/);
    const added = await fetch(base + '/api/servers', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'local', hostname: '127.0.0.1', port: srv.address().port }),
    });
    assert.equal(added.status, 201);
    const listed = await (await fetch(base + '/api/servers?q=loc')).json();
    assert.equal(listed.servers[0].name, 'local');
    assert.match(listed.servers[0].command, /^ssh /);
    const checked = await (await fetch(base + '/api/check', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'local' }),
    })).json();
    assert.equal(checked.results[0].ok, true);
    const removed = await fetch(base + '/api/servers/local', { method: 'DELETE' });
    assert.equal(removed.status, 200);
    assert.equal((await (await fetch(base + '/api/servers')).json()).servers.length, 0);
  } finally {
    srv.close();
  }
});
