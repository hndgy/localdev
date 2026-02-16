import fs from "fs";
import path from "path";
import os from "os";

/**
 * Why a session registry?
 *
 * You might run multiple localdev instances at once:
 *   Terminal 1: localdev frontend -- pnpm dev
 *   Terminal 2: localdev api -- npm run dev
 *   Terminal 3: localdev blog -- astro dev
 *
 * Each instance adds its own entry. When one exits, it only
 * removes ITS entry — the others stay live. The Caddyfile and
 * /etc/hosts are always regenerated from the full registry.
 *
 * Think of it like a shared whiteboard: each process writes
 * its name, and erases it when it leaves.
 */

export const LOCALDEV_DIR = path.join(os.homedir(), ".localdev");
const SESSIONS_FILE = path.join(LOCALDEV_DIR, "sessions.json");

function ensureDir() {
  if (!fs.existsSync(LOCALDEV_DIR)) fs.mkdirSync(LOCALDEV_DIR, { recursive: true });
}

export function getSessions() {
  ensureDir();
  if (!fs.existsSync(SESSIONS_FILE)) {
    fs.writeFileSync(SESSIONS_FILE, "{}");
  }
  const raw = JSON.parse(fs.readFileSync(SESSIONS_FILE, "utf-8"));

  // Clean up stale sessions (processes that crashed without cleanup)
  const cleaned = {};
  for (const [name, session] of Object.entries(raw)) {
    if (isProcessAlive(session.pid)) {
      cleaned[name] = session;
    }
    // else: orphan — skip it silently
  }

  // Write back if we cleaned anything
  if (Object.keys(cleaned).length !== Object.keys(raw).length) {
    fs.writeFileSync(SESSIONS_FILE, JSON.stringify(cleaned, null, 2));
  }

  return cleaned;
}

export function registerSession(name, { domain, port, pid, command }) {
  const sessions = getSessions();

  if (sessions[name] && isProcessAlive(sessions[name].pid)) {
    throw new Error(
      `"${name}" is already running (PID ${sessions[name].pid}). ` +
      `Stop it first or pick a different name.`
    );
  }

  sessions[name] = { domain, port, pid, command, startedAt: new Date().toISOString() };
  fs.writeFileSync(SESSIONS_FILE, JSON.stringify(sessions, null, 2));
  return sessions;
}

export function unregisterSession(name) {
  const sessions = getSessions();
  delete sessions[name];
  fs.writeFileSync(SESSIONS_FILE, JSON.stringify(sessions, null, 2));
  return sessions;
}

function isProcessAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0); // signal 0 = existence check only
    return true;
  } catch {
    return false;
  }
}
