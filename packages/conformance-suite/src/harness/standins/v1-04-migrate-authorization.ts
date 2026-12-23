// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AuthorizationFamily } from "../families/authorization.ts";
import { createAuthorizationStandIn } from "./authorization.ts";

export function v1MetadataFixture(response: Response): AuthorizationFamily {
  const base = createAuthorizationStandIn();
  return { ...base, request: () => Promise.resolve(response) };
}
