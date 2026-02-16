#!/usr/bin/env node

import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import chalk from "chalk";
import { getSessions, registerSession, unregisterSession, LOCALDEV_DIR } from "./sessions.js";
import { allocatePort, detectPortFromOutput } from "./ports.js";
import { syncHosts, flushDNS } from "./hosts.js";
import { generateCaddyfile, reloadCaddy, isCaddyInstalled } from "./caddy.js";

// ── Parse Arguments ───────────────────────────────────────────────
//
// Usage: localdev <name> [options] -- <command...>
//
// Examples:
//   localdev frontend -- pnpm dev
//   localdev api --port 4000 -- npm run dev
//   localdev blog --suffix dev -- astro dev
//   localdev docs -- npx serve ./dist
//
// The "--" separator is key: everything before is localdev's options,
// everything after is YOUR command.

const args = process.argv.slice(2);

// ── Built-in subcommands (no "--" needed) ─────────────────────────
if (args[0] === "ls" || args[0] === "list") {
  listSessions();
  process.exit(0);
}

if (args[0] === "clean") {
  cleanSessions();
  process.exit(0);
}

if (args[0] === "--help" || args[0] === "-h" || args.length === 0) {
  printUsage();
  process.exit(0);
}

// Split on "--"
const dashIdx = args.indexOf("--");
if (dashIdx === -1 || dashIdx === 0) {
  printUsage();
  process.exit(1);
}

const appArgs = args.slice(0, dashIdx);
const userCmd = args.slice(dashIdx + 1);

if (userCmd.length === 0) {
  console.error(chalk.red("✖ No command provided after --"));
  printUsage();
  process.exit(1);
}

// Parse localdev args
const name = appArgs[0];
if (!name || name.startsWith("-")) {
  console.error(chalk.red("✖ First argument must be the app name"));
  printUsage();
  process.exit(1);
}

// Validate name
if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(name)) {
  console.error(
    chalk.red("✖ Name must be lowercase alphanumeric with optional hyphens")
  );
  process.exit(1);
}

// Parse flags
let portOverride = null;
let suffix = "test";

for (let i = 1; i < appArgs.length; i++) {
  if ((appArgs[i] === "--port" || appArgs[i] === "-p") && appArgs[i + 1]) {
    portOverride = parseInt(appArgs[i + 1], 10);
    i++;
  } else if ((appArgs[i] === "--suffix" || appArgs[i] === "-s") && appArgs[i + 1]) {
    suffix = appArgs[i + 1].replace(/^\./, "");
    i++;
  } else if (appArgs[i] === "--help" || appArgs[i] === "-h") {
    printUsage();
    process.exit(0);
  }
}

const domain = `${name}.${suffix}`;
const commandStr = userCmd.join(" ");

// ── Main ──────────────────────────────────────────────────────────
async function main() {
  // Preflight check
  if (!isCaddyInstalled()) {
    console.error(chalk.red("✖ Caddy is not installed. Run: brew install caddy"));
    process.exit(1);
  }

  // Allocate port
  const port = portOverride || (await allocatePort());

  console.log("");
  console.log(chalk.bold("  ⚡ localdev"));
  console.log("");
  console.log(`  ${chalk.gray("App")}       ${chalk.cyan(name)}`);
  console.log(`  ${chalk.gray("Domain")}    ${chalk.green(`http://${domain}`)}`);
  console.log(`  ${chalk.gray("Port")}      ${chalk.yellow(port)}`);
  console.log(`  ${chalk.gray("Command")}   ${chalk.dim(commandStr)}`);
  console.log("");

  // Register session
  try {
    const sessions = registerSession(name, {
      domain,
      port,
      pid: process.pid,
      command: commandStr,
    });

    // Update DNS
    process.stdout.write(chalk.gray("  [1/3] Updating /etc/hosts... "));
    syncHosts(sessions);
    flushDNS();
    console.log(chalk.green("✔"));

    // Update Caddy
    process.stdout.write(chalk.gray("  [2/3] Configuring Caddy... "));
    generateCaddyfile(sessions);
    const caddyStatus = reloadCaddy(sessions);
    console.log(chalk.green(`✔ (${caddyStatus})`));

    console.log(chalk.gray("  [3/3] Starting dev server...\n"));
  } catch (err) {
    console.error(chalk.red(`\n  ✖ ${err.message}`));
    process.exit(1);
  }

  // ── Spawn the user's command ──────────────────────────────
  //
  // We inject PORT as an environment variable. Most dev servers
  // respect this:
  //   - Vite → reads PORT
  //   - Next.js → reads PORT
  //   - Express → process.env.PORT
  //   - Spring Boot → uses SERVER_PORT (we inject both)
  //
  const env = {
    ...process.env,
    PORT: String(port),
    SERVER_PORT: String(port), // Spring Boot
  };

  const child = spawn("sh", ["-c", commandStr], {
    cwd: process.cwd(),
    env,
    stdio: ["inherit", "pipe", "pipe"],
  });

  // Pipe output through — but also watch for port detection
  let detectedPort = null;
  let announced = false;

  function onData(stream, data) {
    stream.write(data);

    // Try to detect the port from output (first few seconds only)
    if (!announced) {
      const text = data.toString();
      const found = detectPortFromOutput(text);
      if (found) {
        detectedPort = found;
        // If detected port differs from what we injected, update Caddy
        if (found !== port) {
          updateProxyPort(name, found);
        }
        announceReady(found);
        announced = true;
      }
    }
  }

  child.stdout.on("data", (data) => onData(process.stdout, data));
  child.stderr.on("data", (data) => onData(process.stderr, data));

  // If no port detected within 10s, announce with injected port
  setTimeout(() => {
    if (!announced) {
      announceReady(port);
      announced = true;
    }
  }, 10000);

  // ── Cleanup on exit ───────────────────────────────────────
  //
  // This is CRITICAL. Without cleanup:
  //   - /etc/hosts keeps stale entries
  //   - Caddy keeps proxying to dead ports
  //   - Next `localdev` invocation with same name fails
  //
  function cleanup() {
    console.log(chalk.gray(`\n\n  Cleaning up ${name}...`));

    try {
      const sessions = unregisterSession(name);
      syncHosts(sessions);
      flushDNS();
      generateCaddyfile(sessions);
      reloadCaddy(sessions);
      console.log(chalk.gray(`  ✔ ${domain} removed\n`));
    } catch (err) {
      console.error(chalk.yellow(`  ⚠ Cleanup warning: ${err.message}`));
    }
  }

  // Handle various exit scenarios
  child.on("exit", (code) => {
    cleanup();
    process.exit(code || 0);
  });

  process.on("SIGINT", () => {
    child.kill("SIGINT");
    // Don't cleanup here — let child's exit handler do it
  });

  process.on("SIGTERM", () => {
    child.kill("SIGTERM");
  });

  // Safety net: if process exits abnormally
  process.on("exit", () => {
    try { child.kill(); } catch {}
  });
}

// ── Helpers ───────────────────────────────────────────────────────

/**
 * If the dev server announces a different port than what we injected
 * (e.g., tool doesn't respect PORT env var), update the proxy config.
 */
function updateProxyPort(appName, realPort) {
  try {
    const sessions = getSessions();
    if (sessions[appName]) {
      sessions[appName].port = realPort;
      const sessionsFile = path.join(LOCALDEV_DIR, "sessions.json");
      fs.writeFileSync(sessionsFile, JSON.stringify(sessions, null, 2));
      generateCaddyfile(sessions);
      reloadCaddy(sessions);
    }
  } catch {
    // Non-fatal — the injected port should still work
  }
}

function announceReady(activePort) {
  console.log("");
  console.log(
    chalk.bold.green("  ✔ Ready! ") +
    chalk.white("→ ") +
    chalk.cyan.underline(`http://${domain}`) +
    chalk.gray(` (proxy → :${activePort})`)
  );
  console.log("");
}

function listSessions() {
  const sessions = getSessions();
  const entries = Object.entries(sessions);

  if (entries.length === 0) {
    console.log(chalk.gray("\n  No active sessions.\n"));
    return;
  }

  console.log(chalk.bold("\n  ⚡ Active sessions\n"));
  for (const [n, s] of entries) {
    console.log(
      `  ${chalk.cyan(n.padEnd(16))} ${chalk.green(("http://" + s.domain).padEnd(28))} ` +
      `${chalk.gray("→ :") + chalk.yellow(s.port)}  ${chalk.dim(s.command)}`
    );
  }
  console.log("");
}

function cleanSessions() {
  const sessions = getSessions();
  try {
    syncHosts(sessions);
    flushDNS();
    generateCaddyfile(sessions);
    reloadCaddy(sessions);
    console.log(chalk.green("\n  ✔ Cleaned up stale sessions & refreshed DNS/proxy\n"));
    const count = Object.keys(sessions).length;
    if (count > 0) {
      console.log(chalk.gray(`  ${count} active session(s) remain.\n`));
    }
  } catch (err) {
    console.error(chalk.red(`  ✖ ${err.message}\n`));
  }
}

function printUsage() {
  console.log("");
  console.log(chalk.bold("  ⚡ localdev") + " — attach a local domain to any dev server");
  console.log("");
  console.log(chalk.yellow("  Usage:"));
  console.log("    localdev <name> [options] -- <command...>");
  console.log("");
  console.log(chalk.yellow("  Examples:"));
  console.log("    localdev frontend -- pnpm dev");
  console.log("    localdev api --port 4000 -- npm run dev");
  console.log("    localdev blog --suffix dev -- astro dev");
  console.log("    localdev docs -- npx serve ./dist");
  console.log("");
  console.log(chalk.yellow("  Commands:"));
  console.log("    localdev ls              List active sessions");
  console.log("    localdev clean           Remove stale sessions & cleanup");
  console.log("");
  console.log(chalk.yellow("  Options:"));
  console.log("    -p, --port <port>      Override port (default: auto)");
  console.log("    -s, --suffix <suffix>  Domain suffix (default: test)");
  console.log("    -h, --help             Show this help");
  console.log("");
  console.log(chalk.yellow("  How it works:"));
  console.log("    1. Allocates a port & injects it as PORT env var");
  console.log("    2. Adds name.test → 127.0.0.1 in /etc/hosts");
  console.log("    3. Configures Caddy to reverse proxy to your dev server");
  console.log("    4. Cleans up everything on Ctrl+C");
  console.log("");
  console.log(chalk.gray("  Requires: brew install caddy"));
  console.log("");
}


// ── Run ───────────────────────────────────────────────────────────
main().catch((err) => {
  console.error(chalk.red(`\n  ✖ ${err.message}\n`));
  process.exit(1);
});
