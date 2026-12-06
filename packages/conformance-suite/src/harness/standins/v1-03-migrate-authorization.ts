// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AuthorizationFamily } from "../families/authorization.ts";
import { createAuthorizationStandIn } from "./authorization.ts";

interface Row {
  required_fields?: string[] | undefined;
}
function changeRows(rows: Row[], fault: "omit-empty" | "omit-row"): Row[] {
  if (fault === "omit-row") {
    return [];
  }
  return rows.map((row) => (row.required_fields?.length === 0 ? { ...row, required_fields: undefined } : row));
}

/** Removes a result field from a synthetic response, independent of the grant issuer. */
export function v1RequiredFieldsStandIn(fault: "none" | "omit-empty" | "omit-row"): AuthorizationFamily {
  const base = createAuthorizationStandIn();
  return {
    ...base,
    async request(request) {
      const response = await base.request(request);
      if (fault === "none" || new URL(request.url).pathname !== "/token" || response.status !== 200) {
        return response;
      }
      const body = (await response.json()) as { authorization_details?: { grant?: { streams?: Row[] } }[] };
      for (const detail of body.authorization_details ?? []) {
        if (detail.grant?.streams) {
          detail.grant.streams = changeRows(detail.grant.streams, fault);
        }
      }
      return Response.json(body, { status: response.status });
    },
  };
}
