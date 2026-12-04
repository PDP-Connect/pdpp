// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConnectorSnapshot } from "./app-directory.ts";
import { readBundledConnectorSnapshot, readConnectorSnapshot } from "./app-directory-sources.ts";
import { publishedArtifactIdentity } from "./connector-catalog.mjs";

function snapshot(names: string[]): ConnectorSnapshot {
  return {
    connectors: names.map((name) => ({
      display_name: name,
      key: name.toLowerCase(),
      labels: [],
      source_path: `connectors/${name.toLowerCase()}`,
      tier: "supported" as const,
    })),
    generated_at: "2026-11-04T02:08:53.000Z",
    layer_digest: "sha256:layer",
    manifest_digest: "sha256:manifest",
    source: "ghcr.io/pdp-connect/connector-catalog",
    source_commit: "abc",
  };
}

const BUNDLED = snapshot(["Bundled"]);
const readBundled = () => Promise.resolve(BUNDLED);

test("the live catalogue wins when it loads", async () => {
  const live = snapshot(["Live"]);
  assert.deepEqual(await readConnectorSnapshot({ loadLive: () => Promise.resolve(live), readBundled }), live);
});

test("a failed live load falls back to the copy in the repo", async (t) => {
  t.mock.method(console, "warn", () => undefined);
  const result = await readConnectorSnapshot({
    loadLive: () => Promise.reject(new Error("registry down")),
    readBundled,
  });
  assert.equal(result, BUNDLED);
});

test("an empty or malformed live catalogue falls back too", async (t) => {
  t.mock.method(console, "warn", () => undefined);
  const results = await Promise.all(
    [snapshot([]), { connectors: "nope" }, null].map((bad) =>
      readConnectorSnapshot({ loadLive: () => Promise.resolve(bad), readBundled })
    )
  );
  for (const result of results) {
    assert.equal(result, BUNDLED);
  }
});

const artifactDigest = `sha256:${"a".repeat(64)}`;

test("only numeric prerelease identifiers reject leading zeroes", () => {
  for (const version of ["1.0.0-01", "1.0.0-alpha.01", "1.0.0\n"]) {
    assert.equal(publishedArtifactIdentity({ version, digest: artifactDigest }), undefined, version);
  }
  for (const version of ["1.0.0-0", "1.0.0-0a", "1.0.0+001", "1.0.0-alpha-0.1+000"]) {
    const identity = { version, digest: artifactDigest };
    assert.deepEqual(publishedArtifactIdentity(identity), identity, version);
  }
});

test("live and bundled catalogue readers preserve the same artifact identity", async (t) => {
  t.mock.method(console, "warn", () => undefined);
  const root = await mkdtemp(join(tmpdir(), "pdpp-connector-catalog-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fixture = snapshot(["Valid", "LeadingZero", "BadDigest"]);
  const identity = { version: "1.0.0-0a+001", digest: artifactDigest };
  const raw = {
    ...fixture,
    connectors: fixture.connectors.map((connector, i) => ({
      ...connector,
      artifact_identity: [
        identity,
        { version: "1.0.0-alpha.01", digest: artifactDigest },
        { version: "1.0.0", digest: fixture.layer_digest },
      ][i],
    })),
  };
  const dir = join(root, "src", "data");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "connector-catalog.json"), JSON.stringify(raw));

  const live = await readConnectorSnapshot({
    loadLive: async () => raw,
    readBundled: async () => { throw new Error("live fixture should not fall back"); },
  });
  const fallback = await readConnectorSnapshot({
    loadLive: async () => { throw new Error("offline"); },
    readBundled: () => readBundledConnectorSnapshot(root),
  });
  assert.deepEqual(live, fallback);
  assert.deepEqual(live.connectors[0]?.artifact_identity, identity);
  assert.deepEqual(live.connectors.map((c) => c.key), ["valid", "leadingzero", "baddigest"]);
  assert.equal(Object.hasOwn(live.connectors[1]!, "artifact_identity"), false);
  assert.equal(Object.hasOwn(live.connectors[2]!, "artifact_identity"), false);
});
