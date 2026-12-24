# SH-8

Your SSH servers, snippets and workspaces in one folder. Import the hosts
you already keep in `~/.ssh/config`, find them with fuzzy search, check
which ones are reachable, and connect through the system `ssh` client —
from a CLI, a local web studio, or a read-only MCP server for AI tools.

Zero dependencies. Node.js 18 or newer. SH-8 never implements the SSH
protocol and never sees your passwords or private keys: authentication
stays with `ssh`, your agent and your key files.

Inspired by [localtonet/elio](https://github.com/localtonet/elio).

## Quick start

```sh
git clone https://github.com/tunnabri-ops/SH-8.git
cd SH-8

node bin/sh8.js import                 # read ~/.ssh/config
node bin/sh8.js list                   # all servers
node bin/sh8.js list wb1               # fuzzy search
node bin/sh8.js check                  # who is reachable right now?
node bin/sh8.js connect web-1          # opens ssh in this terminal
```

Or install the `sh8` command from the folder with `npm link`.

## Commands

| Command | What it does |
| --- | --- |
| `sh8 list [query] [--tag T] [--group G]` | List or fuzzy-search servers |
| `sh8 add <name> <host> [--user U] [--port P] [--key FILE] [--jump HOST] [--group G] [--tag T] [--forward L:host:R]` | Add a server |
| `sh8 remove <name>` / `sh8 show <name>` | Remove, or show details plus the ssh command |
| `sh8 connect <name> [--dry-run] [-- command...]` | Connect with system `ssh` |
| `sh8 check [name]` | TCP reachability, latency and SSH banner |
| `sh8 import [file]` | Import concrete hosts from an OpenSSH config |
| `sh8 export` | Print your servers as an OpenSSH config |
| `sh8 snippet add <name> <command...>` / `sh8 snippet list` | Save command snippets |
| `sh8 run <snippet> <server> [--dry-run]` | Run a snippet over ssh |
| `sh8 workspace add <name> <server...>` / `sh8 workspace check <name>` | Group servers; check them together |
| `sh8 vault export <file>` / `sh8 vault import <file>` | Move your store between machines, encrypted |
| `sh8 doctor` | Check the `ssh` binary, store and key-file permissions |
| `sh8 serve [--port 8788]` | Local web studio on 127.0.0.1 |
| `sh8 mcp` | Read-only MCP stdio server |

## How it works

- **Store** — one JSON file at `~/.sh8/store.json` (override with
  `SH8_STORE`), written atomically with `0600` permissions. It holds
  server definitions, snippets and workspaces. No passwords, no keys.
- **OpenSSH config** — the parser understands `Host` aliases, wildcards
  and negations, `Host *` defaults with first-value-wins resolution,
  `LocalForward`/`RemoteForward`, jump hosts, and keeps unknown options
  so import → export round-trips. `Match` blocks are skipped, not guessed.
- **Check** — one TCP connect per server with timing; SSH servers send a
  banner first, so you see the version string too. Reachability only —
  it never authenticates.
- **Vault** — AES-256-GCM with a scrypt-derived key. Set the passphrase
  in `SH8_PASSPHRASE` (never as a command-line argument) and carry one
  encrypted file to another machine.
- **Web studio** — search, add, remove, check, and copy the exact `ssh`
  command. It binds 127.0.0.1 only and deliberately cannot open a
  session or run a command itself.
- **MCP server** — five read-only tools for AI clients: `list_servers`,
  `search_servers`, `ssh_command`, `check_server`, `list_snippets`.
  There is no connect or run tool.

## Examples

```sh
sh8 add web-1 web1.example.com --user deploy --group production --tag eu --tag web
sh8 add db-1 10.0.0.5 --port 2222 --jump web-1 --forward "5432 localhost:5432"
sh8 snippet add disk df -h
sh8 run disk web-1
sh8 workspace add morning web-1 db-1
sh8 workspace check morning
SH8_PASSPHRASE='…' sh8 vault export ~/sh8.vault
```

See [`examples/`](examples/) for a sample OpenSSH config and store file.

## Limits, stated plainly

- SH-8 is a manager around your system `ssh`, not a terminal emulator:
  no tabs, panes, themes, remote desktop or file transfer UI. Use
  `scp`/`rsync` with the same host names for files.
- No cloud sync. The encrypted vault file is the way to move between
  machines; where you put it is up to you.
- `check` proves a TCP port answers, not that login will succeed.
- The web studio is a local convenience page, not a hosted service —
  do not expose it beyond your own machine.

## Development

```sh
npm test        # node:test suite, no dependencies to install
```

## License

MIT — see [LICENSE](LICENSE).
