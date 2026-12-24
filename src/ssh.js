'use strict';

// Builds argv for the system ssh client. SH-8 never implements the SSH
// protocol itself and never sees passwords or private keys: authentication
// stays with ssh, your agent and your key files.

function buildSshArgs(server, { command, localForward, remoteForward } = {}) {
  const args = [];
  if (server.port && Number(server.port) !== 22) args.push('-p', String(server.port));
  if (server.identityFile) args.push('-i', expandHome(server.identityFile));
  if (server.proxyJump) args.push('-J', server.proxyJump);
  if (server.forwardAgent === 'yes' || server.forwardAgent === true) args.push('-A');
  if (server.serverAliveInterval) {
    args.push('-o', `ServerAliveInterval=${server.serverAliveInterval}`);
  }
  for (const f of server.localForwards || []) args.push('-L', f);
  for (const f of server.remoteForwards || []) args.push('-R', f);
  if (localForward) args.push('-L', localForward);
  if (remoteForward) args.push('-R', remoteForward);
  for (const [k, v] of Object.entries(server.options || {})) args.push('-o', `${k}=${v}`);
  args.push(server.user ? `${server.user}@${server.hostname}` : server.hostname);
  if (command) args.push(command);
  return args;
}

function expandHome(p) {
  if (p === '~') return process.env.HOME || p;
  if (p.startsWith('~/')) return (process.env.HOME || '~') + p.slice(1);
  return p;
}

// Shell-quote one argv token for display / copy-paste.
function quote(token) {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(token)
    ? token
    : "'" + String(token).replace(/'/g, "'\\''") + "'";
}

function commandLine(server, options) {
  return ['ssh', ...buildSshArgs(server, options)].map(quote).join(' ');
}

module.exports = { buildSshArgs, commandLine, expandHome, quote };
