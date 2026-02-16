# ⚡ localdev — Local Domain CLI

Attach any dev server to a custom local domain in one command.

```bash
localdev frontend -- pnpm dev        # → http://frontend.test
localdev api -- npm run dev           # → http://api.test
localdev docs -- npx serve ./dist     # → http://docs.test
```

No config files. No dashboard. Just prefix your dev command and you're live.

## How it works

```
localdev frontend -- pnpm dev

  ⚡ localdev

  App       frontend
  Domain    http://frontend.test
  Port      34821
  Command   pnpm dev

  [1/3] Updating /etc/hosts... ✔
  [2/3] Configuring Caddy... ✔ (started)
  [3/3] Starting dev server...

  > vite
  > Local: http://localhost:34821

  ✔ Ready! → http://frontend.test (proxy → :34821)
```

When you hit **Ctrl+C**, everything is cleaned up automatically — /etc/hosts entry removed, Caddy config updated, DNS flushed. Zero leftovers.

### Under the hood

1. **Port allocation** — picks a random port in 10000–59999 (avoids 3000, 8080, 5173... so your dev workflow stays clean)
2. **PORT injection** — passes the port via `PORT` env var (respected by Vite, Next.js, Express, etc.)
3. **Port detection** — also watches stdout for port announcements as a fallback
4. **DNS** — adds `name.test → 127.0.0.1` in `/etc/hosts`
5. **Reverse proxy** — Caddy routes `Host: name.test` → `localhost:PORT`
6. **Session registry** — multiple `localdev` instances coexist peacefully via `~/.localdev/sessions.json`

## Install

```bash
npm i -g localdev
```

Caddy (reverse proxy) is installed automatically on first run if missing.

## Usage

```bash
# Basic usage
localdev <n> -- <command>

# Override port
localdev api --port 4000 -- npm run dev

# Custom domain suffix (default: .test)
localdev blog --suffix dev -- astro dev    # → http://blog.dev

# List active sessions
localdev ls

# Clean up stale sessions (crashed processes)
localdev clean
```

## Multiple sessions

Run them in separate terminals — they all coexist:

```bash
# Terminal 1
localdev frontend -- pnpm dev          # → http://frontend.test

# Terminal 2
localdev api -- npm run dev             # → http://api.test

# Terminal 3
localdev admin -- vite --port 34821    # → http://admin.test
```

Check what's running:

```bash
$ localdev ls

  ⚡ Active sessions

  frontend         http://frontend.test        → :34821  pnpm dev
  api              http://api.test             → :28443  npm run dev
  admin            http://admin.test           → :51092  vite
```

## Why `.test` not `.local`?

On macOS, `.local` is used by mDNS/Bonjour (AirDrop, printer discovery, etc.), causing 5+ second DNS resolution delays. `.test` is reserved by RFC 2606 specifically for testing — instant resolution, zero conflicts.

## File locations

| Path | Purpose |
|------|---------|
| `~/.localdev/sessions.json` | Active session registry |
| `~/.localdev/Caddyfile` | Generated Caddy config |
