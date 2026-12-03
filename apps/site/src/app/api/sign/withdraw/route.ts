// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { verifyToken } from "@/lib/signing/index.ts";
import { withdrawSignatory } from "@/lib/signing/providers.ts";
import { createWithdrawalHandlers } from "@/lib/signing/withdrawal.ts";
import { siteFlags } from "@/lib/site-config.ts";

export const runtime = "nodejs";

const handlers = createWithdrawalHandlers({
  isSigningLive: () => siteFlags.signingLive,
  verifyToken,
  withdrawSignatory,
});

export const { GET, HEAD, POST } = handlers;
