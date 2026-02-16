import fs from "fs";
import { execSync, spawnSync } from "child_process";
import { LOCALDEV_DIR } from "./sessions.js";
import path from "path";

const CADDYFILE = path.join(LOCALDEV_DIR, "Caddyfile");

/**
 * Regenerate the Caddyfile from all active sessions.
 * Each session becomes one reverse_proxy block.
 */
export function generateCaddyfile(sessions) {
  const entries = Object.entries(sessions);

  if (entries.length === 0) {
    fs.writeFileSync(CADDYFILE, "# No active sessions\n");
    return;
  }

  const blocks = entries.map(
    ([name, s]) =>
      `# ${name}\nhttp://${s.domain} {\n    reverse_proxy localhost:${s.port}\n}`
  );

  const content =
    `# ── localdev Caddyfile ── auto-generated ──\n\n` + blocks.join("\n\n") + "\n";

  fs.writeFileSync(CADDYFILE, content);
}

export function isCaddyInstalled() {
  try { execSync("which caddy", { stdio: "pipe" }); return true; } catch { return false; }
}

export function isCaddyRunning() {
  return spawnSync("pgrep", ["-x", "caddy"], { stdio: "pipe" }).status === 0;
}

/**
 * Stop any stale Caddy process that might be holding the admin port.
 * This happens when a previous `localdev` was force-killed without cleanup.
 */
function stopStaleCaddy() {
  try { execSync("caddy stop", { stdio: "pipe", timeout: 5000 }); } catch {}
  // Give it a moment to release the port
  spawnSync("sleep", ["0.5"]);
}

/**
 * Start or reload Caddy.
 * If no sessions left, stop Caddy entirely.
 */
export function reloadCaddy(sessions) {
  if (!isCaddyInstalled()) {
    throw new Error("Caddy not installed — run: brew install caddy");
  }

  const hasEntries = Object.keys(sessions).length > 0;

  if (!hasEntries) {
    if (isCaddyRunning()) {
      try { execSync("caddy stop", { stdio: "pipe", timeout: 5000 }); } catch {}
    }
    return "stopped";
  }

  if (isCaddyRunning()) {
    try {
      execSync(`caddy reload --config "${CADDYFILE}"`, { stdio: "pipe", timeout: 10000 });
      return "reloaded";
    } catch {
      // Reload failed — stale process? Stop and start fresh.
      stopStaleCaddy();
    }
  }

  try {
    execSync(`caddy start --config "${CADDYFILE}"`, { stdio: "pipe", timeout: 10000 });
    return "started";
  } catch {
    // Admin port might still be held by a zombie — force kill and retry
    try { execSync("pkill -x caddy", { stdio: "pipe" }); } catch {}
    spawnSync("sleep", ["1"]);
    execSync(`caddy start --config "${CADDYFILE}"`, { stdio: "pipe", timeout: 10000 });
    return "started";
  }
}
