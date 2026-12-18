// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { fail, notRun } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";

/** Keep adverse observations; a normalized affirmative value cannot verify what the owner actually read. */
export function durabilityWordingWithoutProse(
  matches: boolean,
  notice: "durability-notice" | "pending-read-propagation" | "single-disk-no-survival",
  adverseDetail: string
) {
  if (!matches) {
    return fail(adverseDetail);
  }
  return notRun(
    reason.fixture(
      `captured-owner-wording:${notice}`,
      "Requires the text served to the owner and an independent reading bound to that text."
    )
  );
}
