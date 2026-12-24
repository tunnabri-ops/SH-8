# Changelog

## 1.0.0 — 2026-12-24

First release.

- OpenSSH config import/export with alias, wildcard and `Host *`
  resolution, jump hosts, port forwards and unknown-option preservation.
- Server store with groups, tags and fuzzy search; command snippets;
  workspaces with a combined reachability check.
- TCP reachability check with latency and SSH banner.
- Encrypted vault export/import (AES-256-GCM, scrypt) for moving the
  store between machines.
- Local web studio (127.0.0.1) and a read-only MCP stdio server.
- Zero dependencies; Node.js 18+.
