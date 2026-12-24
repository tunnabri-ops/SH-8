#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const storeLib = require('../src/store');
const sshconfig = require('../src/sshconfig');
const sshLib = require('../src/ssh');
const checkLib = require('../src/check');
const vault = require('../src/vault');

const HELP = `sh8 — your SSH servers, snippets and workspaces in one folder

Usage:
  sh8 list [query] [--tag T] [--group G]     list / fuzzy-search servers
  sh8 add <name> <host> [options]            add a server
      --user U --port P --key FILE --jump HOST --group G --tag T (repeat)
      --forward L:host:R --note TEXT --replace
  sh8 remove <name>                          remove a server
  sh8 show <name>                            details + ssh command
  sh8 connect <name> [--dry-run] [-- command...]
  sh8 check [name]                           TCP reachability + SSH banner
  sh8 import [~/.ssh/config]                 import OpenSSH config hosts
  sh8 export                                 print an OpenSSH config
  sh8 snippet add <name> <command...>        save a command snippet
  sh8 snippet list
  sh8 run <snippet> <server> [--dry-run]     run a snippet over ssh
  sh8 workspace add <name> <server...>       group servers into a workspace
  sh8 workspace list
  sh8 workspace check <name>                 check every server in it
  sh8 vault export <file>                    encrypted export (SH8_PASSPHRASE)
  sh8 vault import <file>                    restore an encrypted export
  sh8 doctor                                 check ssh, keys and the store
  sh8 serve [--port 8788]                    local web studio (127.0.0.1)
  sh8 mcp                                    read-only MCP stdio server

Store: $SH8_STORE or ~/.sh8/store.json
`;

function parseFlags(args) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { positional.push(...args.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = args[i + 1];
      if (next === undefined || next.startsWith('--')) flags[key] = true;
      else { (flags[key] = flags[key] || []).push(next); i++; }
    } else positional.push(a);
  }
  for (const [k, v] of Object.entries(flags)) {
    if (Array.isArray(v) && v.length === 1 && k !== 'tag') flags[k] = v[0];
  }
  return { flags, positional };
}

function table(rows) {
  if (!rows.length) return '(none)';
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)));
  return rows.map((r) => r.map((c, i) => String(c).padEnd(widths[i])).join('  ').trimEnd()).join('\n');
}

function serverRow(s) {
  return [s.name, `${s.user ? s.user + '@' : ''}${s.hostname}:${s.port}`,
    s.group || '-', (s.tags || []).join(',') || '-'];
}

function runSsh(server, command, dryRun) {
  console.log(sshLib.commandLine(server, { command }));
  if (dryRun) return 0;
  const child = spawn('ssh', sshLib.buildSshArgs(server, { command }), { stdio: 'inherit' });
  return new Promise((resolve) => {
    child.on('error', (err) => { console.error(`ssh failed to start: ${err.message}`); resolve(1); });
    child.on('close', (code) => resolve(code ?? 1));
  });
}

async function main(argv) {
  const [cmd, ...rest] = argv;
  const { flags, positional } = parseFlags(rest);
  const storeFile = flags.store || undefined;
  const store = storeLib.load(storeFile);
  const save = () => storeLib.save(store, storeFile);

  switch (cmd) {
    case undefined:
    case 'help':
    case '--help':
      console.log(HELP);
      return 0;

    case 'list': {
      const servers = storeLib.searchServers(store, positional[0] || '',
        { tag: flags.tag && flags.tag[0] || flags.tag, group: flags.group });
      console.log(table([['NAME', 'ADDRESS', 'GROUP', 'TAGS'], ...servers.map(serverRow)]));
      return 0;
    }

    case 'add': {
      const [name, host] = positional;
      if (!name || !host) throw new Error('usage: sh8 add <name> <host> [options]');
      const server = storeLib.addServer(store, {
        name, hostname: host, user: flags.user, port: flags.port,
        identityFile: flags.key, proxyJump: flags.jump, group: flags.group,
        tags: flags.tag ? [].concat(flags.tag) : [],
        localForwards: flags.forward ? [flags.forward] : [],
        note: flags.note,
      }, { replace: Boolean(flags.replace) });
      save();
      console.log(`added ${server.name} (${sshLib.commandLine(server)})`);
      return 0;
    }

    case 'remove':
      storeLib.removeServer(store, positional[0]);
      save();
      console.log(`removed ${positional[0]}`);
      return 0;

    case 'show': {
      const server = storeLib.findServer(store, positional[0]);
      if (!server) throw new Error(`no server named "${positional[0]}"`);
      console.log(JSON.stringify(server, null, 2));
      console.log(sshLib.commandLine(server));
      return 0;
    }

    case 'connect': {
      const server = storeLib.findServer(store, positional[0]);
      if (!server) throw new Error(`no server named "${positional[0]}"`);
      const command = positional.slice(1).join(' ') || undefined;
      return runSsh(server, command, flags['dry-run']);
    }

    case 'check': {
      const targets = positional[0]
        ? [storeLib.findServer(store, positional[0])].filter(Boolean)
        : store.servers;
      if (positional[0] && !targets.length) throw new Error(`no server named "${positional[0]}"`);
      const results = await checkLib.checkServers(targets);
      for (const r of results) {
        console.log(r.ok
          ? `ok    ${r.name}  ${r.host}:${r.port}  ${r.ms}ms  ${r.banner || ''}`
          : `FAIL  ${r.name}  ${r.host}:${r.port}  ${r.error}`);
      }
      return results.every((r) => r.ok) ? 0 : 1;
    }

    case 'import': {
      const file = positional[0] || path.join(os.homedir(), '.ssh', 'config');
      const hosts = sshconfig.concreteHosts(sshconfig.parse(fs.readFileSync(file, 'utf8')));
      let added = 0;
      for (const h of hosts) {
        const name = h.aliases[0];
        if (storeLib.findServer(store, name) && !flags.replace) continue;
        storeLib.addServer(store, { ...h, name, aliases: undefined },
          { replace: Boolean(flags.replace) });
        added++;
      }
      save();
      console.log(`imported ${added} of ${hosts.length} hosts from ${file}`);
      return 0;
    }

    case 'export':
      process.stdout.write(sshconfig.stringify(store.servers));
      return 0;

    case 'snippet': {
      if (positional[0] === 'add') {
        const snippet = storeLib.addSnippet(store,
          { name: positional[1], command: positional.slice(2).join(' ') });
        save();
        console.log(`saved snippet ${snippet.name}: ${snippet.command}`);
        return 0;
      }
      console.log(table([['NAME', 'COMMAND'],
        ...store.snippets.map((s) => [s.name, s.command])]));
      return 0;
    }

    case 'run': {
      const snippet = store.snippets.find((s) => s.name === positional[0]);
      const server = storeLib.findServer(store, positional[1]);
      if (!snippet) throw new Error(`no snippet named "${positional[0]}"`);
      if (!server) throw new Error(`no server named "${positional[1]}"`);
      return runSsh(server, snippet.command, flags['dry-run']);
    }

    case 'workspace': {
      if (positional[0] === 'add') {
        const ws = storeLib.addWorkspace(store,
          { name: positional[1], servers: positional.slice(2) });
        save();
        console.log(`saved workspace ${ws.name}: ${ws.servers.join(', ')}`);
        return 0;
      }
      if (positional[0] === 'check') {
        const ws = store.workspaces.find((w) => w.name === positional[1]);
        if (!ws) throw new Error(`no workspace named "${positional[1]}"`);
        const targets = ws.servers.map((n) => storeLib.findServer(store, n));
        const results = await checkLib.checkServers(targets);
        for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'}  ${r.name}  ${r.ms}ms`);
        return results.every((r) => r.ok) ? 0 : 1;
      }
      console.log(table([['NAME', 'SERVERS'],
        ...store.workspaces.map((w) => [w.name, w.servers.join(', ')])]));
      return 0;
    }

    case 'vault': {
      const passphrase = process.env.SH8_PASSPHRASE;
      if (!passphrase) throw new Error('set SH8_PASSPHRASE first (never pass it as an argument)');
      if (positional[0] === 'export') {
        fs.writeFileSync(positional[1], vault.encrypt(store, passphrase), { mode: 0o600 });
        console.log(`wrote encrypted vault to ${positional[1]}`);
        return 0;
      }
      if (positional[0] === 'import') {
        const restored = vault.decrypt(fs.readFileSync(positional[1], 'utf8'), passphrase);
        storeLib.save({ ...storeLib.emptyStore(), ...restored }, storeFile);
        console.log(`restored ${restored.servers.length} servers from ${positional[1]}`);
        return 0;
      }
      throw new Error('usage: sh8 vault export|import <file>');
    }

    case 'doctor': {
      const { spawnSync } = require('node:child_process');
      const probe = spawnSync('ssh', ['-V'], { encoding: 'utf8' });
      const sshVersion = probe.error
        ? 'not found on PATH'
        : String(probe.stderr || probe.stdout).trim().split('\n')[0];
      console.log(`ssh: ${sshVersion}`);
      console.log(`store: ${storeFile || storeLib.defaultStorePath()} ` +
        `(${store.servers.length} servers, ${store.snippets.length} snippets)`);
      for (const s of store.servers) {
        if (!s.identityFile) continue;
        const key = sshLib.expandHome(s.identityFile);
        if (!fs.existsSync(key)) console.log(`warn  ${s.name}: key file missing: ${key}`);
        else if (process.platform !== 'win32' && (fs.statSync(key).mode & 0o077)) {
          console.log(`warn  ${s.name}: key file is group/world readable: ${key} (chmod 600)`);
        }
      }
      return 0;
    }

    case 'serve': {
      const { serve } = require('../src/server');
      const port = Number(flags.port || 8788);
      await serve(storeFile, port);
      console.log(`SH-8 studio at http://127.0.0.1:${port} (Ctrl+C to stop)`);
      return new Promise(() => {});
    }

    case 'mcp':
      require('../src/mcp').serveStdio(storeFile);
      return new Promise(() => {});

    default:
      console.error(`unknown command "${cmd}"\n`);
      console.log(HELP);
      return 2;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => { if (typeof code === 'number') process.exit(code); },
    (err) => { console.error(`error: ${err.message}`); process.exit(1); },
  );
}

module.exports = { main, parseFlags };
