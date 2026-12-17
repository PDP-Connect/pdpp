// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseProseReadings, type ProseReadings } from "@pdpp/conformance-suite";

/**
 * A reader's verdicts on the product's published prose, from a JSON file: `{ "<reading name>": { reader, proseDigest,
 * findings } }`. The file is an input the person running the check supplies; nothing here writes it or judges it. A
 * missing or unreadable file means no readings, and the cases that need one stay not run.
 */
export function loadProseReadings(path: string | undefined): ProseReadings | undefined {
  if (!path) {
    return undefined;
  }
  try {
    return parseProseReadings(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return undefined;
  }
}

/** The reader's verdicts recorded in the kit, each bound by its digest to the exact words it read. */
export const PROSE_READINGS_FILE = fileURLToPath(new URL("../reviews/prose-readings-lifesuite.json", import.meta.url));

/**
 * The readings a run uses: the file named by PDPP_CONFORMANCE_READINGS, else the kit's recorded file. A reading of words
 * the product no longer serves does not decide (the suite compares digests), so the recorded file is safe as the default.
 */
export function runProseReadings(env: NodeJS.ProcessEnv = process.env): ProseReadings | undefined {
  return loadProseReadings(env.PDPP_CONFORMANCE_READINGS ?? PROSE_READINGS_FILE);
}
