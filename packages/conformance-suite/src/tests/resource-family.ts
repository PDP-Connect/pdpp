// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { FamilyCase } from "../harness/runner.ts";
import { judged } from "./case-judgements.ts";
import { CAPTURED_OWNER_REMOVAL_CASE } from "./collection-removal-evidence.ts";
import { COLLECTION_FRESHNESS_CASES } from "./resource-collection-freshness.ts";
import { RESOURCE_CONTRACT_CHANGE_CASES } from "./resource-contract-change.ts";
import { RESOURCE_EXTENSION_CASES } from "./resource-extension-contracts.ts";
import { ACCESS_CASES } from "./resource-family-access.ts";
import { BLOB_CASES } from "./resource-family-blobs.ts";
import { CHANGE_TRACKING_CASES } from "./resource-family-change-tracking.ts";
import { DATA_MODEL_CASES } from "./resource-family-data-model.ts";
import { FRESHNESS_CASES } from "./resource-family-freshness.ts";
import { INTROSPECTION_CASES } from "./resource-family-introspection.ts";
import { INVALID_CURSOR_CASES } from "./resource-family-invalid-cursor.ts";
import { READ_CASES } from "./resource-family-reads.ts";
import { storedRecordKeys } from "./resource-family-record-keys.ts";
import { SUBJECT_CASES } from "./resource-family-subject.ts";
import { SYNC_CASES } from "./resource-family-sync.ts";
import { horizonCase } from "./resource-family-sync-horizons.ts";
import { PROTECTED_SOURCES_CASE } from "./resource-protected-sources.ts";
import { RESOURCE_PROVENANCE_CASE } from "./resource-provenance.ts";
import { RESOURCE_PROVIDER_ACTION_CASES } from "./resource-provider-actions.ts";

export const RESOURCE_CASES: readonly FamilyCase<"resources">[] = [
  ...ACCESS_CASES,
  ...READ_CASES,
  ...SYNC_CASES,
  ...INVALID_CURSOR_CASES,
  horizonCase,
  ...BLOB_CASES,
  ...DATA_MODEL_CASES,
  ...CHANGE_TRACKING_CASES,
  storedRecordKeys,
  ...SUBJECT_CASES,
  ...FRESHNESS_CASES,
  ...COLLECTION_FRESHNESS_CASES,
  PROTECTED_SOURCES_CASE,
  ...RESOURCE_EXTENSION_CASES,
  ...RESOURCE_CONTRACT_CHANGE_CASES,
  ...RESOURCE_PROVIDER_ACTION_CASES,
  RESOURCE_PROVENANCE_CASE,
  ...INTROSPECTION_CASES,
  CAPTURED_OWNER_REMOVAL_CASE,
].map(judged);
