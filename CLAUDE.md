# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

`localdev` is a macOS CLI tool that maps local dev servers to custom `.test` domains. Run `localdev frontend -- pnpm dev` and your app is reachable at `http://frontend.test`. On exit (Ctrl+C), everything is cleaned up automatically.

Requires Caddy (`brew install caddy`) and sudo access (for `/etc/hosts` writes and DNS cache flushing).

## Setup (Development)

```bash
git clone https://github.com/hndgy/localdev.git
cd localdev
npm install
npm link    # makes `localdev` available globally for development
```

**Note:** `package.json` `bin` points to `./src/cli.js`.

## Architecture

Single-process Node.js CLI (ESM modules, sole dependency: `chalk`). No build step, no tests, no bundler.

### File Roles

- **cli.js** — Entry point. Parses args, orchestrates the lifecycle: allocate port → register session → update `/etc/hosts` → configure Caddy → spawn child process → cleanup on exit.
- **sessions.js** — Read/write `~/.localdev/sessions.json`. Multiple `localdev` instances coexist via this shared registry. Automatically prunes dead PIDs on read (`kill(pid, 0)` check).
- **hosts.js** — Manages a marker-delimited block (`# >>> localdev managed` / `# <<< localdev managed`) inside `/etc/hosts`. Writes via `sudo cp` from a temp file. Also flushes macOS DNS cache.
- **caddy.js** — Generates `~/.localdev/Caddyfile` from active sessions and starts/reloads/stops Caddy accordingly.
- **ports.js** — Random port allocation in 10000–59999 (avoids common dev ports). Also provides `detectPortFromOutput()` regex matching for dev server stdout.

### Data Flow

```
cli.js → sessions.js (register)
       → hosts.js    (sync /etc/hosts + flush DNS)
       → caddy.js    (generate Caddyfile + reload)
       → spawn child with PORT env var
       → on stdout: detectPortFromOutput() → update proxy if port differs
       → on exit: reverse all of the above
```

### Runtime Files

| Path | Purpose |
|------|---------|
| `~/.localdev/sessions.json` | Active session registry (shared across instances) |
| `~/.localdev/Caddyfile` | Auto-generated Caddy reverse proxy config |

### Key Design Decisions

- **PORT env injection** — The allocated port is passed as `PORT` (and `SERVER_PORT` for Spring Boot) to the child process. Most frameworks respect this.
- **Port detection fallback** — If the child process announces a different port on stdout (framework ignored `PORT`), Caddy config is silently updated to proxy to the real port.
- **Marker-based /etc/hosts editing** — Only content between the `# >>> localdev managed` markers is touched; user entries are preserved.
- **Session registry prunes on read** — `getSessions()` checks each PID liveness and removes dead entries, so crashed processes don't leave stale state.
