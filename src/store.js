'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const fuzzy = require('./fuzzy');

function defaultStorePath() {
  return process.env.SH8_STORE || path.join(os.homedir(), '.sh8', 'store.json');
}

function emptyStore() {
  return { version: 1, servers: [], snippets: [], workspaces: [] };
}

function load(file) {
  const target = file || defaultStorePath();
  if (!fs.existsSync(target)) return emptyStore();
  const data = JSON.parse(fs.readFileSync(target, 'utf8'));
  return {
    version: 1,
    servers: Array.isArray(data.servers) ? data.servers : [],
    snippets: Array.isArray(data.snippets) ? data.snippets : [],
    workspaces: Array.isArray(data.workspaces) ? data.workspaces : [],
  };
}

function save(store, file) {
  const target = file || defaultStorePath();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = target + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, target);
  return target;
}

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function validateServer(input) {
  const server = { ...input };
  if (!server.name || !NAME_RE.test(server.name)) {
    throw new Error('server name must start alphanumeric and use letters, digits, dot, dash or underscore');
  }
  server.hostname = server.hostname || server.host || server.name;
  delete server.host;
  server.port = server.port === undefined ? 22 : Number(server.port);
  if (!Number.isInteger(server.port) || server.port < 1 || server.port > 65535) {
    throw new Error(`invalid port: ${input.port}`);
  }
  server.tags = [...new Set((server.tags || []).map((t) => String(t).trim()).filter(Boolean))];
  server.localForwards = server.localForwards || [];
  server.remoteForwards = server.remoteForwards || [];
  server.options = server.options || {};
  for (const field of ['user', 'identityFile', 'proxyJump', 'group', 'note']) {
    if (server[field] === '') delete server[field];
  }
  return server;
}

function addServer(store, input, { replace = false } = {}) {
  const server = validateServer(input);
  const i = store.servers.findIndex((s) => s.name === server.name);
  if (i >= 0 && !replace) throw new Error(`server "${server.name}" already exists (use --replace)`);
  if (i >= 0) store.servers[i] = server; else store.servers.push(server);
  return server;
}

function removeServer(store, name) {
  const i = store.servers.findIndex((s) => s.name === name);
  if (i < 0) throw new Error(`no server named "${name}"`);
  return store.servers.splice(i, 1)[0];
}

function findServer(store, name) {
  return store.servers.find((s) => s.name === name) || null;
}

function searchServers(store, query, { tag, group } = {}) {
  let items = store.servers;
  if (tag) items = items.filter((s) => (s.tags || []).includes(tag));
  if (group) items = items.filter((s) => s.group === group);
  return fuzzy.search(items, query || '', ['name', 'hostname', 'user', 'group', 'tags']);
}

function addSnippet(store, input) {
  if (!input.name || !NAME_RE.test(input.name)) throw new Error('invalid snippet name');
  if (!input.command) throw new Error('snippet needs a command');
  const snippet = { name: input.name, command: input.command, note: input.note || undefined };
  const i = store.snippets.findIndex((s) => s.name === snippet.name);
  if (i >= 0) store.snippets[i] = snippet; else store.snippets.push(snippet);
  return snippet;
}

function addWorkspace(store, input) {
  if (!input.name || !NAME_RE.test(input.name)) throw new Error('invalid workspace name');
  const members = input.servers || [];
  for (const name of members) {
    if (!findServer(store, name)) throw new Error(`workspace references unknown server "${name}"`);
  }
  const workspace = { name: input.name, servers: members };
  const i = store.workspaces.findIndex((w) => w.name === workspace.name);
  if (i >= 0) store.workspaces[i] = workspace; else store.workspaces.push(workspace);
  return workspace;
}

module.exports = {
  defaultStorePath, emptyStore, load, save, validateServer,
  addServer, removeServer, findServer, searchServers, addSnippet, addWorkspace,
};
