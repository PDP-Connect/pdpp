// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { FamilyCase } from "../harness/runner.ts";
import { judged } from "./case-judgements.ts";
import { ACCESS_CASES } from "./resource-family-access.ts";
import { BLOB_CASES } from "./resource-family-blobs.ts";
import { CHANGE_TRACKING_CASES } from "./resource-family-change-tracking.ts";
import { DATA_MODEL_CASES } from "./resource-family-data-model.ts";
import { FRESHNESS_CASES } from "./resource-family-freshness.ts";
import { INTROSPECTION_CASES } from "./resource-family-introspection.ts";
import { READ_CASES } from "./resource-family-reads.ts";
import { storedRecordKeys } from "./resource-family-record-keys.ts";
import { SUBJECT_CASES } from "./resource-family-subject.ts";
import { SYNC_CASES } from "./resource-family-sync.ts";
import { horizonCase } from "./resource-family-sync-horizons.ts";

export const RESOURCE_CASES: readonly FamilyCase<"resources">[] = [
  ...ACCESS_CASES,
  ...READ_CASES,
  ...SYNC_CASES,
  horizonCase,
  ...BLOB_CASES,
  ...DATA_MODEL_CASES,
  ...CHANGE_TRACKING_CASES,
  storedRecordKeys,
  ...SUBJECT_CASES,
  ...FRESHNESS_CASES,
  ...INTROSPECTION_CASES,
].map(judged);
