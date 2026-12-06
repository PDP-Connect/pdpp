// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { FamilyCase } from "../harness/runner.ts";
import { judged } from "./case-judgements.ts";
import { HELD_DATA_CLIENT_CASES } from "./held-data-family-client.ts";
import { HELD_DATA_RETAINED_CASES } from "./held-data-family-held.ts";
import { HELD_DATA_RECIPIENT_CASES } from "./held-data-family-recipient.ts";

/** Every held-data family case, in Core order. */
export const HELD_DATA_FAMILY_CASES: readonly FamilyCase<"heldData">[] = [
  ...HELD_DATA_CLIENT_CASES,
  ...HELD_DATA_RETAINED_CASES,
  ...HELD_DATA_RECIPIENT_CASES,
].map((testCase) => (testCase.verdict === "per-record" ? testCase : judged(testCase)));
