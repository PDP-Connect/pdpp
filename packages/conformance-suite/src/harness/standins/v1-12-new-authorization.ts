// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { DATA_ACCESS } from "../client-selection.ts";

const grant = { grant_id: "test-grant", streams: [] };
const entry = { type: DATA_ACCESS, grant };

export const singleGrantEnvelopeExamples = {
  grant,
  matching: { active: true, authorization_details: [entry] },
  duplicate: { active: true, authorization_details: [entry, entry] },
  noGrant: { active: true, authorization_details: [{ type: DATA_ACCESS }] },
  wrongShape: { active: true, authorization_details: [{ type: DATA_ACCESS, grant: { grant_id: "test-grant" } }] },
  notActive: { active: false },
};
