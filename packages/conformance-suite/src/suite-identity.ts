// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { SPEC_SOURCE } from "./requirements/catalog.ts";

const repository = fileURLToPath(new URL("../../../", import.meta.url));
const suite = "packages/conformance-suite";

function sources(directory: string): string[] {
  return readdirSync(join(repository, directory), { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      return sources(path);
    }
    return entry.isFile() && entry.name.endsWith(".ts") ? [path] : [];
  });
}

// Hash the installed checkout itself. A branch name or release number cannot
// distinguish two fixture revisions, and a Git HEAD can hide working-tree edits.
function suiteDigest(): string {
  const paths = [
    "pnpm-lock.yaml",
    `${suite}/package.json`,
    SPEC_SOURCE.path,
    `${suite}/scripts/reference-target.sh`,
    `${suite}/targets/reference-implementation.json`,
    ...sources(`${suite}/src`),
    ...sources(`${suite}/test/fixtures`),
    ...sources("packages/reference-contract/src"),
    ...sources("packages/list-envelope/src"),
  ].sort((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)));
  const manifest = paths.map((path) => [
    path,
    createHash("sha256")
      .update(readFileSync(join(repository, path)))
      .digest("hex"),
  ]);
  if (!manifest.some(([path, digest]) => path === SPEC_SOURCE.path && digest === SPEC_SOURCE.sha256)) {
    throw new Error("The bundled Core specification differs from the adopted revision.");
  }
  return createHash("sha256").update(JSON.stringify(manifest)).digest("hex");
}

export const SUITE_SHA256 = suiteDigest();
