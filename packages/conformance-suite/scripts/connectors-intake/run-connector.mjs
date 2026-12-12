// Stand-in for the collection-runtime capture the suite does not have (gap G3). It plays the host side of the
// Collection Profile run protocol (docs/spec/collection-profile.md section 4) the way the deployed host does
// (DataConnect reference-implementation/runtime/index.ts runConnector): spawn the connector process, write one START,
// and record the connector's standard output byte for byte. It reads nothing from the output and decides nothing.
//
//   node run-connector.mjs <repo> <connector-dir> <out-dir> <env-json>
// Writes <out-dir>/start.json, transcript.jsonl (raw stdout), stderr.log, exit.json.
import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [repo, dir, out, envJson] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const manifest = JSON.parse(readFileSync(join(repo, "connectors", dir, "manifest.json"), "utf8"));
const bindings = Object.fromEntries(
  Object.entries(manifest.runtime_requirements?.bindings ?? {}).filter(([, d]) => d.required).map(([k]) => [k, {}])
);
const start = {
  type: "START",
  run_id: `conformance-${dir}`,
  collection_mode: "full_refresh",
  scope: { streams: manifest.streams.map(({ name }) => ({ name })) },
  state: null,
  detail_debts: [],
  bindings,
};
writeFileSync(join(out, "start.json"), `${JSON.stringify(start, null, 1)}\n`);
const env = { PATH: process.env.PATH, NODE_OPTIONS: "", ...JSON.parse(envJson) };
const child = spawn(process.execPath, ["--import", "tsx", join("connectors", dir, "index.ts")], {
  cwd: repo,
  env,
  stdio: ["pipe", "pipe", "pipe"],
});
child.stdout.pipe(createWriteStream(join(out, "transcript.jsonl")));
// As the deployed host does after consuming DONE (DataConnect reference-implementation/runtime/index.ts:6037-6044 at
// origin/main c3542053d7), close the connector's stdin so it can exit. The line is only looked at for its type.
let buffered = "";
child.stdout.on("data", (chunk) => {
  buffered += chunk.toString("utf8");
  const lines = buffered.split("\n");
  buffered = lines.pop() ?? "";
  if (lines.some((line) => line.startsWith('{"type":"DONE"'))) child.stdin.end();
});
child.stderr.pipe(createWriteStream(join(out, "stderr.log")));
child.stdin.write(`${JSON.stringify(start)}\n`);
const timer = setTimeout(() => child.kill("SIGKILL"), 180_000);
child.on("exit", (code, signal) => {
  clearTimeout(timer);
  writeFileSync(join(out, "exit.json"), `${JSON.stringify({ code, signal })}\n`);
});
