# SH-8 skill

Use SH-8 when a user wants to manage SSH servers: list or search saved
hosts, import an OpenSSH config, check reachability, or get the exact
`ssh` command for a server.

- CLI: `node bin/sh8.js list|add|check|connect|import|export|snippet|workspace|vault|doctor`
- MCP: `node bin/sh8.js mcp` — read-only tools `list_servers`,
  `search_servers`, `ssh_command`, `check_server`, `list_snippets`.
- The store is `~/.sh8/store.json` (or `$SH8_STORE`); it never contains
  passwords or private keys. Connecting always goes through the system
  `ssh` client, and only when the user asks.
