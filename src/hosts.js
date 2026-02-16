import { execSync } from "child_process";
import fs from "fs";

const HOSTS_FILE = "/etc/hosts";
const MARKER_START = "# >>> localdev managed — do not edit manually";
const MARKER_END = "# <<< localdev managed";

/**
 * Rebuild the localdev-managed block in /etc/hosts from active sessions.
 *
 * Uses a marker-based approach: everything between our markers
 * gets replaced wholesale. Content outside the markers is untouched.
 */
export function syncHosts(sessions) {
  const content = fs.readFileSync(HOSTS_FILE, "utf-8");

  const startIdx = content.indexOf(MARKER_START);
  const endIdx = content.indexOf(MARKER_END);

  let before, after;
  if (startIdx === -1 || endIdx === -1) {
    before = content.trimEnd();
    after = "";
  } else {
    before = content.substring(0, startIdx).trimEnd();
    after = content.substring(endIdx + MARKER_END.length).trimStart();
  }

  const entries = Object.entries(sessions);
  let block = "";

  if (entries.length > 0) {
    const lines = entries.map(
      ([name, s]) => `127.0.0.1   ${s.domain}  # localdev:${name}`
    );
    block = [MARKER_START, ...lines, MARKER_END].join("\n");
  }

  const parts = [before, block, after].filter(Boolean);
  const newContent = parts.join("\n\n") + "\n";

  const tmp = "/tmp/localdev-hosts-tmp";
  fs.writeFileSync(tmp, newContent);

  try {
    execSync(`sudo cp ${tmp} ${HOSTS_FILE}`, { stdio: "pipe" });
    fs.unlinkSync(tmp);
  } catch {
    fs.unlinkSync(tmp);
    throw new Error("Failed to update /etc/hosts — need sudo access");
  }
}

export function flushDNS() {
  try {
    execSync(
      "sudo dscacheutil -flushcache && sudo killall -HUP mDNSResponder",
      { stdio: "pipe" }
    );
  } catch {
    // Non-fatal
  }
}
