// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The Personal Server's processing-profile inventory (Core 1144-1146, 1486-1497, 2682): the processing permissions
// its authorization server can put in a grant, and so the processing authority it can issue. It is empty. The suite
// compares this inventory with the advertisement it observes in the server's metadata, and reports the C7 processing
// procedures Not applicable on it only with a reviewed finding (section9-scenarios.ts procedureOutcome).
//
// Where the product settles it, in packages/ at the commit named in the source:
// - The supported set is the empty list (packages/core/src/pdpp/public-validation.ts:61-69).
// - Discovery advertises exactly that list as pdpp_processing_permissions_supported
//   (packages/core/src/pdpp-http/pdpp-auth.ts:646-650).
// - Admission refuses any processing_permissions value outside that list (public-validation.ts:415-436), so no detail
//   that requests a permission reaches approval.
// - No product code outside that validator and the grant type (packages/core/src/pdpp/types.ts:200) names
//   processing_permissions, so no grant, token or other credential carries processing authority.

import type { ProcessingSupportEvidence } from "@pdpp/conformance-suite";

export const VANA_PROCESSING_SUPPORT: ProcessingSupportEvidence = {
  profiles: [],
  source:
    "Vana Personal Server packages at 0c65c4bfc: SUPPORTED_PROCESSING_PERMISSIONS = [] " +
    "(packages/core/src/pdpp/public-validation.ts:61-69), advertised as pdpp_processing_permissions_supported " +
    "(packages/core/src/pdpp-http/pdpp-auth.ts:646-650), every other value refused at admission " +
    "(public-validation.ts:415-436); no other product code names processing_permissions (types.ts:200 is the type).",
};
