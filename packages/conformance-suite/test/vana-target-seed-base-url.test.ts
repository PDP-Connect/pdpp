import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { createServer } from "node:http";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/vana-target.sh", import.meta.url));

interface Listener {
  port: number;
  seen: string[];
  server: Server;
}

async function listen(): Promise<Listener> {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(`${req.method} ${req.url} ${req.headers.authorization ?? ""}`);
    res.statusCode = 500;
    res.end("no");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return { server, port: address.port, seen };
}

function runSeed(env: Record<string, string>): Promise<{ status: number | null; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(
      "bash",
      [
        "-c",
        `source "${SCRIPT}"\nrequire_checkout() { :; }\nlock_state_dir() { :; }\nclaim_state_dir() { :; }\nrefuse_state_symlinks() { :; }\nowns_dir() { return 0; }\nrecorded_process_alive() { return 0; }\nlaunch_manifest_matches() { return 0; }\ncmd_seed`,
      ],
      {
        env: { ...process.env, PDPP_VANA_STATE_DIR: undefined, ...env },
        stdio: ["ignore", "ignore", "pipe"],
      }
    );
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("close", (status) => resolve({ status, stderr }));
  });
}

test("seed sends the recorded owner token to the base URL target.env recorded, not to the current port's", async () => {
  const recorded = await listen();
  const other = await listen();
  mkdirSync(path.join(homedir(), ".tmp"), { recursive: true });
  const state = mkdtempSync(path.join(homedir(), ".tmp", "vsb-seed-"));
  try {
    writeFileSync(
      path.join(state, "target.env"),
      `export PDPP_VANA_BASE_URL=http://127.0.0.1:${recorded.port}\nexport PDPP_VANA_OWNER_TOKEN=recorded-secret\n`
    );
    // `up` ran on the recorded port; this `seed` names a different one (or none).
    await runSeed({ PDPP_VANA_STATE_DIR: state, PDPP_VANA_PORT: String(other.port) });
    assert.deepEqual(other.seen, [], "the recorded token must never reach a server the run did not start");
    assert.deepEqual(recorded.seen, ["POST /pdpp/v1/owner/token Bearer recorded-secret"]);
  } finally {
    recorded.server.close();
    other.server.close();
    rmSync(state, { force: true, recursive: true });
  }
});
