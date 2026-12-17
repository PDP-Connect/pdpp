// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The operator's security ending, as the Personal Server serves it: POST /pdpp/security-endings with the operator credential
// (the one POST /pdpp/declarations takes), packages/server/src/routes/pdpp-security-endings.ts. The body names the grants and
// the reason in plain text; the grants then end with reason "security", no erasure instruction is created, and the owner is
// shown the ending, the text, and the choice of keep or delete (docs/pdpp-security-endings.md).
//
// The request goes through the suite's recording request, so the reply is the product's own, as the suite captured it.

import type { PdppResponse } from "@pdpp/conformance-suite";
import { pdppRequest } from "@pdpp/conformance-suite";
import { viaServerRoute, WHY } from "./vana-owner-action-path.ts";

export const SECURITY_ENDING_PATH = "/pdpp/security-endings";

/** End one grant for a security reason with the operator's credential. */
export function operatorSecurityEnd(baseUrl: string, operatorToken: string) {
  return (grantId: string, reason: string): Promise<PdppResponse> =>
    // The operator acts, with no owner present: the ledger names it as the operator's route, never a screen action.
    viaServerRoute(
      { action: "operator", route: `POST ${SECURITY_ENDING_PATH}`, site: "vana-ps-security-ending.operatorSecurityEnd", grants: 1, why: WHY.operator },
      () =>
        pdppRequest(baseUrl, SECURITY_ENDING_PATH, {
          method: "POST",
          token: operatorToken,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ grant_ids: [grantId], reason }),
        })
    );
}
