// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { DeclaredInapplicability } from "@pdpp/conformance-suite";
import { loadTestRecords } from "../scripts/declaration-ties.mjs";
import { checkDeclarations } from "../scripts/sign-statements.mjs";

/** Each test id the pinned suite links to Core records, as the tally reads it (scripts/declaration-ties.mjs). */
export type TestRecords = Map<string, readonly { id: string; item: string; condition?: string; coreLine?: number }[]>;

const suiteRoot = join(dirname(fileURLToPath(import.meta.resolve("@pdpp/conformance-suite"))), "..");
/** The suite this adapter runs with, read once: the same map the tally builds from the run's suite. */
export const suiteTestRecords: TestRecords = await loadTestRecords((rel: string) =>
  import(pathToFileURL(join(suiteRoot, rel)).href),
);

const readJson = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

/**
 * The signed "not offered" declarations (declarations.json beside the signed subject.json) as declared inapplicabilities,
 * one per Core record a closed test cites. A declaration counts only as the tally counts it: `checkDeclarations`
 * (scripts/sign-statements.mjs, the code `--verify-declarations` runs) checks the subject against this run's pins, the
 * signer against the trust root, the signature, the dates and the tie of every test to the feature, and returns the tests
 * it closes. This adapter adds no check of its own and drops none.
 *
 * It reads anything only when run.sh named both the signed subject (PDPP_VANA_SUBJECT, set only after the --same-subject
 * check found it equal to this run's pins) and this run's pins (PDPP_VANA_SUBJECT_PINS): the one gate statements pass.
 * A run without statements has none. Nothing here is a verdict: a declared inapplicability never decides a record whose own
 * cases observed a pass or a fail (the suite's declared-outcomes.ts and admissions.ts declaredInapplicable).
 */
export function signedDeclarationsFrom(
  env: NodeJS.ProcessEnv,
  testRecords: TestRecords = suiteTestRecords,
  now: Date = new Date(),
): DeclaredInapplicability[] {
  const subjectFile = env.PDPP_VANA_SUBJECT;
  const pinsFile = env.PDPP_VANA_SUBJECT_PINS;
  if (!subjectFile || !pinsFile) return [];
  const dir = dirname(subjectFile);
  const files = ["declarations.json", "trust-root.json"].map((name) => join(dir, name));
  if (!files.every((file) => existsSync(file)) || !existsSync(pinsFile)) return [];
  let closed: Record<string, string>;
  let items: { feature: string; answer: string; evidence: string; core: string; signer: string; issuedAt: string; signature: string }[];
  try {
    const read = readJson(files[0] as string);
    if (!Array.isArray(read)) return [];
    items = read;
    ({ closed } = checkDeclarations({
      items,
      subject: readJson(subjectFile),
      trustRoot: readJson(files[1] as string),
      pins: readJson(pinsFile),
      now,
      testRecords,
    }));
  } catch {
    return [];
  }
  const rows = new Map<string, DeclaredInapplicability>();
  for (const [test, feature] of Object.entries(closed)) {
    const item = items.find((candidate) => candidate.feature === feature);
    if (!item) continue;
    for (const record of testRecords.get(test) ?? []) {
      if (rows.has(record.id) || record.condition === undefined || record.coreLine === undefined) continue;
      rows.set(record.id, {
        recordId: record.id,
        condition: { coreLine: record.coreLine, condition: record.condition },
        evidence: [
          {
            source: `signed declaration "${feature}" by ${item.signer}, issued ${item.issuedAt} (Core ${item.core})`,
            observation: `${item.answer}. ${item.evidence}`,
          },
        ],
      });
    }
  }
  return [...rows.values()];
}
