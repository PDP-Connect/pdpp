// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/vana-target.sh", import.meta.url));
const NOT_OWNED = /does not own|not owned/u;

test("standalone seed refuses a state directory that this run does not own", () => {
  const state = mkdtempSync(path.join(homedir(), ".tmp", "vsh-seed-unowned-"));
  const checkout = mkdtempSync(path.join(homedir(), ".tmp", "vsh-seed-ps-"));
  try {
    mkdirSync(path.join(checkout, "packages/server"), { recursive: true });
    writeFileSync(path.join(state, "target.env"), "export PDPP_VANA_BASE_URL=http://127.0.0.1:8421\n");
    const result = spawnSync("bash", ["-c", `source "${SCRIPT}"\ncmd_seed`], {
      env: { ...process.env, PDPP_VANA_STATE_DIR: state, PDPP_VANA_PS: checkout },
      encoding: "utf8",
      timeout: 20_000,
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, NOT_OWNED);
  } finally {
    rmSync(state, { force: true, recursive: true });
    rmSync(checkout, { force: true, recursive: true });
  }
});
