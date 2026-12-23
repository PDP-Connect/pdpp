// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the kit's `ownerEndings.evidence` must be before the suite serves the inventory: the named test is a file in the
// checkout the kit sits in and holds the test's name, and every interface and separate route names a source file that is
// there (or the pinned component whose repository holds it). A declared list that cites a test nobody can find, or code that
// is not there, is the kit's word and nothing more, so the run refuses to take it as a pinned inventory.

import type { ReadRepoFile } from "../../run/citations-3.ts";
import type { KitRun } from "./kit-config.ts";

type Declared = NonNullable<KitRun["parameters"]["ownerEndings"]>;

export interface EndingInventoryTestRun {
  readonly test: string;
  readonly name: string;
  readonly product: string;
  readonly status: "pass" | "fail";
  readonly outputSha256: string;
}

export function endingInventoryRunProblem(
  evidence: Declared["evidence"], pin: unknown, run: EndingInventoryTestRun | undefined
): string | undefined {
  if (!run) return "no executed inventory test was recorded";
  if (typeof pin !== "string" || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(pin) || run.product !== pin) {
    return "the inventory test was not run against the pinned product revision";
  }
  if (run.test !== evidence.test || run.name !== evidence.name || !/^[0-9a-f]{64}$/u.test(run.outputSha256)) {
    return "the executed inventory test does not match the declaration or lacks an output digest";
  }
  if (run.status !== "pass") return "the inventory test did not pass";
  return undefined;
}

/** Why the declared inventory is not pinned to the product's code, or undefined when its evidence resolves. */
export function endingsEvidenceProblem(declared: Declared, read: ReadRepoFile | undefined, components: readonly string[]): string | undefined {
  if (read === undefined) return "the run has no read of the product's files, so the inventory's evidence cannot be found";
  const text = read(declared.evidence.test);
  if (text === undefined) return `the test ${declared.evidence.test} that pins the inventory is not in the product's checkout`;
  if (!text.includes(declared.evidence.name)) return `${declared.evidence.test} holds no test named "${declared.evidence.name}"`;
  for (const entry of [...declared.interfaces, ...declared.separate]) {
    const component = "component" in entry ? entry.component : undefined;
    if (component !== undefined) {
      if (!components.includes(component)) return `the source ${entry.source} names the component "${component}", which the kit does not pin`;
    } else if (read(entry.source) === undefined) {
      return `the source ${entry.source} of ${entry.route} is not in the product's checkout`;
    }
  }
  return undefined;
}
