// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Loaded after the network guard's own preload in a child process a test starts. It allows the origins the test names in
// PDPP_TEST_GRANT_ORIGINS, one by one, and nothing else, because the guard allows only servers the process bound itself.
import { registerEphemeralOrigin } from "../../../../scripts/hermetic/guard-runtime.mjs";

for (const origin of (process.env.PDPP_TEST_GRANT_ORIGINS ?? "").split(",").filter(Boolean)) {
  registerEphemeralOrigin(origin);
}
