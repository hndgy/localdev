import net from "net";
import { getSessions } from "./sessions.js";

/**
 * Reserved ports — common dev servers and databases.
 *
 * WHY: if localdev grabs port 3000 and injects it via PORT env var, but then
 * you open another terminal and `pnpm create vite`, Vite tries 3000,
 * finds it taken, falls back to 3001... and confusion ensues.
 *
 * By allocating in the 10000-59999 range, we're invisible to your
 * normal development workflow.
 */
const RESERVED = new Set([
  3000, 3001, 3002, 3003, 3004, 3005,
  4000, 4173, 4200, 4321,
  5000, 5001, 5173, 5174, 5500,
  8000, 8080, 8081, 8443, 8888,
  9000, 9090, 9229,
  3306, 5432, 6379, 27017,
]);

const PORT_MIN = 10000;
const PORT_MAX = 59999;

/**
 * Try to bind to a port. Resolves true if free, false if taken.
 */
function testPort(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.once("listening", () => srv.close(() => resolve(true)));
    srv.listen(port, "127.0.0.1");
  });
}

/**
 * Find a free port. Random pick + verify strategy.
 */
export async function allocatePort() {
  const sessions = getSessions();
  const usedPorts = new Set(Object.values(sessions).map((s) => s.port));

  for (let i = 0; i < 50; i++) {
    const port = PORT_MIN + Math.floor(Math.random() * (PORT_MAX - PORT_MIN));
    if (RESERVED.has(port) || usedPorts.has(port)) continue;
    if (await testPort(port)) return port;
  }

  throw new Error("No free port found after 50 attempts");
}

/**
 * Detect port from a process's stdout/stderr output.
 *
 * Most dev servers print something like:
 *   "Local: http://localhost:5173"
 *   "ready on port 3000"
 *   "listening on http://127.0.0.1:8080"
 *
 * We regex match common patterns and extract the port.
 */
export function detectPortFromOutput(text) {
  const patterns = [
    /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d+)/i,
    /(?:port|listening on|started on|running on)\s*:?\s*(\d+)/i,
    /Local:\s+https?:\/\/[^:]+:(\d+)/i,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      const port = parseInt(match[1], 10);
      if (port > 0 && port < 65536) return port;
    }
  }

  return null;
}
