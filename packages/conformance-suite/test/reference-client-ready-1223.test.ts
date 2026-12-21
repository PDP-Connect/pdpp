// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { waitForReferenceClientReady } from "./fixtures/contract-product-driver.ts";

test("the reference launcher readiness waits for the exact line, not an exit or a prefix", async () => {
  const up = spawn(process.execPath, ["-e", 'process.stdout.write("PDPP_REFERENCE_CLIENT_READY\\n");'], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  await waitForReferenceClientReady(up, 10_000);
});

test("an early launcher exit exposes exit code and safe stderr class, but not other stderr", async () => {
  const up = spawn(process.execPath, ["-e", 'process.stdout.write("PDPP_REFERENCE_CLIENT_READY_EXTRA\\n"); process.stderr.write("EADDRINUSE fixture-private-text"); process.exitCode = 17;'], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  await assert.rejects(waitForReferenceClientReady(up, 10_000), (error: unknown) =>
    error instanceof Error && /exit 17.*EADDRINUSE/u.test(error.message) && !error.message.includes("fixture-private-text")
  );
});
