// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { ConnectorSnapshot } from "./app-directory.ts";
import { readBundledConnectorSnapshot, readConnectorSnapshot } from "./app-directory-sources.ts";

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

test("live and bundled catalogue readers retain only valid connector identities", async (t) => {
  const [valid, invalid] = snapshot(["Valid", "Invalid"]).connectors;
  assert.ok(valid && invalid);
  const identity = { version: "1.0.0-rc.2", digest: `sha256:${"a".repeat(64)}` };
  const input = {
    ...snapshot([]),
    connectors: [
      { ...valid, artifact_identity: identity },
      { ...invalid, artifact_identity: { ...identity, version: "1.0.0-rc.02" } },
    ],
  };
  const expected: ConnectorSnapshot = {
    ...input,
    connectors: [{ ...valid, artifact_identity: identity }, invalid],
  };
  assert.deepEqual(await readConnectorSnapshot({ loadLive: async () => input, readBundled }), expected);

  const siteRoot = await mkdtemp(path.join(tmpdir(), "catalogue-identity-"));
  t.after(() => rm(siteRoot, { recursive: true, force: true }));
  const data = path.join(siteRoot, "src", "data");
  await mkdir(data, { recursive: true });
  await writeFile(path.join(data, "connector-catalog.json"), JSON.stringify(input));
  assert.deepEqual(await readBundledConnectorSnapshot(siteRoot), expected);
});
