'use strict';

// Minimal, dependency-free OpenSSH client config parser and writer.
// Understands the directives people actually keep in ~/.ssh/config and
// preserves unknown options so an import/export round-trip loses nothing.

const KNOWN = {
  hostname: 'hostname',
  user: 'user',
  port: 'port',
  identityfile: 'identityFile',
  proxyjump: 'proxyJump',
  proxycommand: 'proxyCommand',
  forwardagent: 'forwardAgent',
  serveraliveinterval: 'serverAliveInterval',
  stricthostkeychecking: 'strictHostKeyChecking',
};

function splitLine(line) {
  // "Key value", "Key=value" and "Key = value" are all legal.
  const m = line.match(/^([A-Za-z0-9]+)\s*(?:=\s*|\s+)(.*)$/);
  if (!m) return null;
  return { key: m[1], value: m[2].trim() };
}

function parse(text) {
  const hosts = [];
  let current = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const kv = splitLine(line);
    if (!kv) continue;
    const lower = kv.key.toLowerCase();
    if (lower === 'host') {
      current = {
        aliases: kv.value.split(/\s+/).filter(Boolean),
        localForwards: [],
        remoteForwards: [],
        options: {},
      };
      hosts.push(current);
      continue;
    }
    if (lower === 'match') {
      // Match blocks are conditional; we keep them out of the host list
      // rather than pretending their options always apply.
      current = null;
      continue;
    }
    if (!current) continue; // global options before the first Host
    if (lower === 'localforward') { current.localForwards.push(kv.value); continue; }
    if (lower === 'remoteforward') { current.remoteForwards.push(kv.value); continue; }
    const field = KNOWN[lower];
    if (field) {
      current[field] = field === 'port' || field === 'serverAliveInterval'
        ? Number(kv.value)
        : kv.value;
    } else {
      current.options[kv.key] = kv.value;
    }
  }
  return hosts;
}

// OpenSSH pattern matching for Host lines: * and ? wildcards, ! negation.
function patternMatches(pattern, name) {
  const negated = pattern.startsWith('!');
  const pat = negated ? pattern.slice(1) : pattern;
  const re = new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
  const hit = re.test(name);
  return negated ? !hit : hit;
}

function blockApplies(block, name) {
  let positive = false;
  for (const alias of block.aliases) {
    if (alias.startsWith('!')) {
      if (patternMatches(alias.slice(1), name)) return false;
    } else if (patternMatches(alias, name)) {
      positive = true;
    }
  }
  return positive;
}

// Resolve effective options for an alias the way ssh does:
// the first value obtained for each option wins, blocks in file order.
function resolve(hosts, name) {
  const out = { aliases: [name], localForwards: [], remoteForwards: [], options: {} };
  for (const block of hosts) {
    if (!blockApplies(block, name)) continue;
    for (const [key, value] of Object.entries(block)) {
      if (key === 'aliases' || key === 'localForwards' ||
          key === 'remoteForwards' || key === 'options') continue;
      if (out[key] === undefined) out[key] = value;
    }
    out.localForwards.push(...block.localForwards);
    out.remoteForwards.push(...block.remoteForwards);
    for (const [k, v] of Object.entries(block.options)) {
      if (out.options[k] === undefined) out.options[k] = v;
    }
  }
  if (!out.hostname) out.hostname = name;
  if (!out.port) out.port = 22;
  return out;
}

// Concrete (non-wildcard) hosts, resolved against the whole file.
function concreteHosts(hosts) {
  const names = [];
  for (const block of hosts) {
    for (const alias of block.aliases) {
      if (!alias.includes('*') && !alias.includes('?') && !alias.startsWith('!')) {
        names.push(alias);
      }
    }
  }
  return [...new Set(names)].map((name) => resolve(hosts, name));
}

const WRITE_ORDER = [
  ['hostname', 'HostName'], ['user', 'User'], ['port', 'Port'],
  ['identityFile', 'IdentityFile'], ['proxyJump', 'ProxyJump'],
  ['proxyCommand', 'ProxyCommand'], ['forwardAgent', 'ForwardAgent'],
  ['serverAliveInterval', 'ServerAliveInterval'],
  ['strictHostKeyChecking', 'StrictHostKeyChecking'],
];

function stringify(servers) {
  const blocks = servers.map((s) => {
    const lines = [`Host ${s.name}`];
    for (const [field, label] of WRITE_ORDER) {
      const value = field === 'hostname' ? (s.hostname || s.host) : s[field];
      if (value === undefined || value === null || value === '') continue;
      if (field === 'port' && Number(value) === 22) continue;
      lines.push(`    ${label} ${value}`);
    }
    for (const f of s.localForwards || []) lines.push(`    LocalForward ${f}`);
    for (const f of s.remoteForwards || []) lines.push(`    RemoteForward ${f}`);
    for (const [k, v] of Object.entries(s.options || {})) lines.push(`    ${k} ${v}`);
    return lines.join('\n');
  });
  return blocks.join('\n\n') + (blocks.length ? '\n' : '');
}

module.exports = { parse, resolve, concreteHosts, stringify, patternMatches };
