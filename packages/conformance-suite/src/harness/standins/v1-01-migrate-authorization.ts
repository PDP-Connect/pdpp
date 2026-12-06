// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AuthorizationFamily } from "../families/authorization.ts";
import { createAuthorizationStandIn } from "./authorization.ts";

type Decision = "accepted" | "rejected" | "violation";

/** Scripted outcomes only: these exercise the report's evidence decision, not a live target. */
export function v1AuthorizationViewFixture(
  invalidDecision: Decision,
  validDecision: Decision = "accepted",
  retain = true
): AuthorizationFamily {
  const base = createAuthorizationStandIn();
  if (!base.declarations) {
    throw new Error("Stand-in is missing declarations");
  }
  let first = true;
  let stored: unknown;
  return {
    ...base,
    declarations: {
      ...base.declarations,
      admit(document) {
        if (first) {
          first = false;
          return Promise.resolve(invalidDecision);
        }
        if (validDecision === "accepted" && retain) {
          stored = document;
        }
        return Promise.resolve(validDecision);
      },
      read() {
        return Promise.resolve(stored);
      },
    },
  };
}
