import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readTarget, sha256 } from "../../src/source/target.ts";
import { assessFamilies } from "../../src/suite.ts";
import type { TargetAdapter } from "../../src/harness/adapter.ts";

// The standard run command requires a Core role. This intake uses the same
// family checks for declarations and Collection Profile fixture transcripts.
const [targetFile, out] = process.argv.slice(2);
if (!(targetFile && out)) {
  throw new Error("Usage: assess.ts <input.json> <assessment.json>");
}
const config = JSON.parse(readFileSync(targetFile, "utf8"));
const url = new URL(config.declaration.url);
const loopback = ["127.0.0.1", "[::1]"].includes(url.hostname);
if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) || url.username || url.password || url.search || url.hash) {
  throw new Error("Declaration URL must use HTTPS or loopback HTTP without credentials, query or fragment");
}
const response = await readTarget(url, "GET", { readBody: true });
if (response.kind !== "http" || !response.body) {
  throw new Error(`Could not read declaration at ${url}`);
}
const digest = sha256(response.body);
if (digest !== config.declaration.sha256) {
  throw new Error(`${url}: SHA-256 ${digest} is not the pinned ${config.declaration.sha256}`);
}
const declarationText = Buffer.from(response.body).toString("utf8");
const declaration = JSON.parse(declarationText);
let publisherDocuments: NonNullable<TargetAdapter["families"]>["publisherDocuments"];
if (config.transcript) {
  const normalizer = fileURLToPath(new URL("./runtime-document.py", import.meta.url));
  execFileSync("python3", ["-I", normalizer, config.transcript.file, config.transcript.normalized], {
    input: response.body,
  });
  publisherDocuments = {
    kind: "publisherDocuments",
    limits: [],
    runtimeOutput: readFileSync(config.transcript.normalized),
  };
}
const assessment = await assessFamilies(
  {
    targetId: config.targetId,
    targetVersion: config.targetVersion,
    families: {
      sourceArtifacts: { kind: "sourceArtifacts", limits: [], declaration, declarationText },
      ...(publisherDocuments ? { publisherDocuments } : {}),
    },
  },
  [],
);
writeFileSync(out, `${JSON.stringify(assessment, null, 2)}\n`, { mode: 0o600 });
process.exitCode = assessment.exitCode ?? 0;
