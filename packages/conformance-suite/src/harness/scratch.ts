// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Where the suite puts what it makes while it runs (a browser's profile, a work folder). Anyone's machine has the
// system temporary folder, which honours TMPDIR; the suite makes no assumption about a folder in the home directory.
// Set PDPP_CONFORMANCE_SCRATCH to put it elsewhere (a larger disk, a folder you want to keep).

import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";

/** The folder for scratch work, created if it does not exist. */
export function scratchRoot(env: NodeJS.ProcessEnv = process.env): string {
  const root = env.PDPP_CONFORMANCE_SCRATCH || tmpdir();
  mkdirSync(root, { recursive: true });
  return root;
}
