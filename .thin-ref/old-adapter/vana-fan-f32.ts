// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Slice f32: Core records whose condition the Vana Personal Server's own source shows to be false. Each row names the
// record and the Core condition it is excused by; the suite's inapplicabilityProblem checks the condition text. No row
// is left (below).

import type { DeclaredInapplicability } from "@pdpp/conformance-suite";

/**
 * No row is left here. 8.L2373a closes by the signed `signed-blob-redirect` declaration; 8.L2374a is decided by its own case
 * (RS-1/get-blob-bytes), which observes the blob read; 8.12-34 is a permission no case measures, and the owner-filter facts are
 * all measured (no declaration closes them).
 */
export const vanaF32Inapplicable: readonly DeclaredInapplicability[] = [];
