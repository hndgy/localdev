import fs from "fs";
import { execSync, spawnSync } from "child_process";
import { createInterface } from "readline";
import chalk from "chalk";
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

function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function isBrewInstalled() {
  try { execSync("which brew", { stdio: "pipe" }); return true; } catch { return false; }
}

export async function ensureCaddy() {
  if (isCaddyInstalled()) return;

  if (!isBrewInstalled()) {
    throw new Error(
      "Caddy is required but not installed.\n" +
      "  Homebrew not found — install Caddy manually: https://caddyserver.com/docs/install"
    );
  }

  const answer = await ask(
    chalk.yellow("  Caddy is required but not installed. Install via Homebrew? [Y/n] ")
  );

  if (answer.toLowerCase() === "n" || answer.toLowerCase() === "no") {
    throw new Error("Caddy is required. Install with: brew install caddy");
  }

  console.log(chalk.gray("  Installing Caddy..."));
  try {
    execSync("brew install caddy", { stdio: "inherit" });
    console.log(chalk.green("  ✔ Caddy installed successfully\n"));
  } catch {
    throw new Error("Failed to install Caddy via Homebrew. Try manually: brew install caddy");
  }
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
