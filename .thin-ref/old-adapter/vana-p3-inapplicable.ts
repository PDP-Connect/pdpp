// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Packet P3: Core conditions the Vana Personal Server's own source shows to be false, so the duties that depend on
// them are Not applicable rather than Not run. Each row names the record, the Core line and condition the suite
// planned for it, and two kinds of source: the Core line that makes the duty conditional, and the product code that
// shows Vana does not have the thing. A declaration fills only a record no case observed (suite declared-outcomes.ts).
// Product line numbers are those of the packages tree pinned in vana-ps-inapplicable.ts, which guards these rows
// with its own (scripts/repin-static-rows.mjs).
//
// No row is left. Each rule an earlier row excused (4.7-2, 4.7-4, 4.7-11, 4.7-24, 8.L2000b, S10-token-security-8, S10-token-security-9,
// 8.15-7 to 8.15-9, and 3.0-1, 4.7-8a, 4.7-8b, 4.7-25, 4.7-26, 4.7-27, 4.7-29a, 4.7-29b, RS-28b) now ends in one of three
// places, and a static row would override all of them: a result the suite reads from a recorded reply (the evidence-member
// rules, the expiry and signed-URL rules), a signed declaration tied to the tests that cite only the feature's own records
// (`evidence-profiles`, `live-passthrough`; see statements/declarations/), or "not run" with the reason. A row here said so on the
// kit's own word, which a conformance report may not rest on.
//
// What was never declared here, and why (each checked against the code, not the PICS worksheet):
//   confidential clients (P4-6 and the AS-25 / P4-2 / P4-8 / P4-9 / S10-revocation-12 records)
//        Vana has them: the token endpoint authenticates a registered client's secret
//        (packages/core/src/pdpp-http/pdpp-auth.ts:332-381; clients[].clientSecret, schemas/server-config.ts:162-166).
//   extension profiles (S12-extensions-1)
//        Vana serves GET /pdpp/capabilities -> ["connections_v1"] (packages/server/src/routes/pdpp-connections.ts:106).
//   unconditional records (AS-1, S12-extensions-2, S10-token-security-5, the AS-44 / D1 / D4 restore records) and
//        SHOULD records (6.5-2): the suite refuses a declaration for them (declared-outcomes.ts inapplicabilityProblem).
//   7-1822-0: the owner IS shown a stop-use time (core/src/pdpp/held-data-statements.ts:103-116), so the condition is
//        not shown false.

import type { DeclaredInapplicability } from "@pdpp/conformance-suite";

export const vanaP3Inapplicable: readonly DeclaredInapplicability[] = [];
