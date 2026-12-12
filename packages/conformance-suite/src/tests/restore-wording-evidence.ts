// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ClauseToRead } from "./prose-reading.ts";

export const wholeDirectoryWording = {
  id: "whole-directory-path-and-limitation",
  text: "identifies whole-data-directory rollback as undetected and says an acknowledged grant ending can be omitted on that path",
} satisfies ClauseToRead;

const detected = {
  "history-loss": { id: "history-loss-stated-detected", text: "identifies history loss as a detected domain, not an undetected restore path" },
  "database-only": { id: "database-only-stated-detected", text: "identifies a database-only restore as a detected path, not an undetected restore path" },
} as const satisfies Record<string, ClauseToRead>;

export function detectedRestoreWording(paths: readonly string[]): readonly ClauseToRead[] {
  return (["history-loss", "database-only"] as const).filter((path) => paths.includes(path)).map((path) => detected[path]);
}
