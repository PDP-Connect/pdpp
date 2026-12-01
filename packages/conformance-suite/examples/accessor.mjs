// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { PreconditionFailed } from "../src/harness/adapter.ts";
import { startClientFixture } from "../src/harness/client-adapter.ts";

const run = promisify(execFile);
const driver = fileURLToPath(new URL("./loopback-reader.py", import.meta.url));

/** Bind application actions here. Each factory instance owns its fixture and cache. */
export default function createTarget(binding = process.env.PDPP_EXAMPLE_BINDING ?? "query") {
  let fixture;
  let directory;
  const unavailable = () => {
    throw new PreconditionFailed("The example reader has no incremental resume or lifecycle operation.");
  };
  const invoke = async (action, input) => {
    const { stdout } = await run("python3", [driver, fixture.url, directory, action, JSON.stringify(input)], {
      env: { ...process.env, PDPP_EXAMPLE_BINDING: binding, PDPP_INITIAL_TOKEN: fixture.accessToken },
    });
    return JSON.parse(stdout);
  };
  return {
    targetId: "example-python-accessor",
    targetVersion: "1",
    roles: ["client"],
    capabilities: {
      blobs: false,
      incrementalSync: false,
      ownerTokens: false,
      refreshTokens: false,
      selfExport: false,
      separatedDeployment: false,
      singleUseGrants: false,
      views: false,
    },
    get baseUrl() {
      return fixture.url;
    },
    async setup() {
      directory = await mkdtemp(join(tmpdir(), "pdpp-example-reader-"));
      fixture = await startClientFixture(undefined, { clientId: "fixture-client" });
      return { streams: [] };
    },
    async teardown() {
      try {
        await fixture?.close();
      } finally {
        if (directory) {
          await rm(directory, { recursive: true, force: true });
        }
      }
    },
    get clientUnderTest() {
      return {
        fixture,
        declaresProvenancePolicy: true,
        authorize: (selection) => invoke("authorize", selection),
        readPage: (stream, cursor) => invoke("read", { stream, cursor }),
        syncOnce: (stream) => invoke("baseline", { stream }),
        syncAgain: unavailable,
      };
    },
    ownerToken: unavailable,
    issueGrant: unavailable,
    revokeGrant: unavailable,
  };
}
