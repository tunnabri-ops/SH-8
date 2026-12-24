'use strict';

// Read-only MCP stdio server: an AI client can list and search your saved
// servers, read snippets and check reachability. It cannot connect, run
// commands, or read key files.

const storeLib = require('./store');
const checkLib = require('./check');
const sshLib = require('./ssh');

const TOOLS = [
  {
    name: 'list_servers',
    description: 'List saved SSH servers (name, host, user, port, group, tags).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'search_servers',
    description: 'Fuzzy-search saved servers by name, host, user, group or tag.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    },
  },
  {
    name: 'ssh_command',
    description: 'Return the ssh command line for a saved server (does not run it).',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
    },
  },
  {
    name: 'check_server',
    description: 'TCP reachability check for a saved server, with SSH banner if sent.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
    },
  },
  {
    name: 'list_snippets',
    description: 'List saved command snippets.',
    inputSchema: { type: 'object', properties: {} },
  },
];

function publicServer(s) {
  return {
    name: s.name, hostname: s.hostname, user: s.user, port: s.port,
    group: s.group, tags: s.tags || [],
  };
}

async function callTool(store, name, args = {}) {
  switch (name) {
    case 'list_servers':
      return store.servers.map(publicServer);
    case 'search_servers':
      return storeLib.searchServers(store, args.query).map(publicServer);
    case 'ssh_command': {
      const server = storeLib.findServer(store, args.name);
      if (!server) throw new Error(`no server named "${args.name}"`);
      return { command: sshLib.commandLine(server) };
    }
    case 'check_server': {
      const server = storeLib.findServer(store, args.name);
      if (!server) throw new Error(`no server named "${args.name}"`);
      return checkLib.tcpCheck(server.hostname, server.port || 22);
    }
    case 'list_snippets':
      return store.snippets;
    default:
      throw new Error(`unknown tool "${name}"`);
  }
}

async function handleMessage(store, msg) {
  if (!msg || msg.jsonrpc !== '2.0') return null;
  const reply = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id: msg.id, error: { code, message } });
  try {
    switch (msg.method) {
      case 'initialize':
        return reply({
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'sh8', version: '1.0.0' },
        });
      case 'notifications/initialized':
        return null;
      case 'tools/list':
        return reply({ tools: TOOLS });
      case 'tools/call': {
        const result = await callTool(store, msg.params.name, msg.params.arguments);
        return reply({ content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] });
      }
      default:
        return msg.id === undefined ? null : fail(-32601, `method not found: ${msg.method}`);
    }
  } catch (err) {
    return fail(-32000, err.message);
  }
}

function serveStdio(storeFile) {
  const readline = require('node:readline');
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', async (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    const store = storeLib.load(storeFile);
    const response = await handleMessage(store, msg);
    if (response) process.stdout.write(JSON.stringify(response) + '\n');
  });
}

module.exports = { TOOLS, callTool, handleMessage, serveStdio };
