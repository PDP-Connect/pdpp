// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

test("a pinned preview catalogue uses the assessed snapshot without a live fetch", async () => {
  const live = snapshot(["Later release"]);
  const loadLive = test.mock.fn(() => Promise.resolve(live));
  const result = await readConnectorSnapshot({ loadLive, pinnedRevision: BUNDLED.source_commit, readBundled });
  assert.equal(result, BUNDLED);
  assert.equal(loadLive.mock.callCount(), 0);
});

test("a pinned preview rejects a different bundled revision", async () => {
  const loadLive = test.mock.fn(() => Promise.resolve(snapshot(["Other release"])));
  await assert.rejects(readConnectorSnapshot({ loadLive, pinnedRevision: "different", readBundled }), {
    message: "Pinned connector catalogue revision does not match the bundled snapshot.",
  });
  assert.equal(loadLive.mock.callCount(), 0);
});

test("live and bundled catalogues preserve only valid release tuples", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "pdpp-catalogue-release-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const raw = snapshot(["Valid", "LeadingZero", "Newline", "InvalidDigest", "MissingProfile"]);
  const release = {
    version: "1.0.0-0a+001",
    digest: `sha256:${"a".repeat(64)}`,
    collection_profile_version: "0.1.0",
  };
  const releases = [
    release,
    { ...release, version: "1.0.0-beta.01" },
    { ...release, version: "1.0.0\n" },
    { ...release, digest: `${release.digest}\n` },
    { version: release.version, digest: release.digest },
  ];
  const badIdentities = {
    ...raw,
    connectors: raw.connectors.map((connector, index) => ({ ...connector, release: releases[index] })),
  };
  const directory = join(root, "src", "data");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "connector-catalog.json"), JSON.stringify(badIdentities));
  const bundled = await readBundledConnectorSnapshot(root);
  const live = await readConnectorSnapshot({ loadLive: () => Promise.resolve(badIdentities), readBundled });
  assert.deepEqual(live, bundled);
  assert.deepEqual(
    live.connectors.map(({ key }) => key),
    raw.connectors.map(({ key }) => key)
  );
  assert.deepEqual(
    live.connectors.map(({ release: identity }) => identity),
    [release, undefined, undefined, undefined, undefined]
  );
});
