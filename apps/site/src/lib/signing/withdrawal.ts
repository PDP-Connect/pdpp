// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { withdrawOutcome } from "./signing-outcome.ts";

const NO_STORE = { "cache-control": "no-store" };

export interface WithdrawalDependencies {
  isSigningLive: () => boolean;
  verifyToken: (token: string, purpose: "withdraw", now: number) => string | null;
  withdrawSignatory: (id: string) => Promise<boolean>;
}

function noStore(response: NextResponse): NextResponse {
  response.headers.set("cache-control", "no-store");
  return response;
}

function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function confirmationPage(token: string, method: "GET" | "HEAD"): NextResponse {
  if (method === "HEAD") {
    return new NextResponse(null, { headers: NO_STORE });
  }
  return new NextResponse(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Withdraw your signature</title></head><body><main><h1>Withdraw your signature?</h1><p>This removes your signature from the register.</p><form action="/api/sign/withdraw" method="post"><input name="token" type="hidden" value="${escapeAttribute(token)}"><button type="submit">Withdraw signature</button></form></main></body></html>`,
    { headers: { ...NO_STORE, "content-type": "text/html; charset=utf-8" } }
  );
}

export function createWithdrawalHandlers(dependencies: WithdrawalDependencies) {
  const unavailable = (request: NextRequest) =>
    noStore(withdrawOutcome(request, "error", { error: "Signing is temporarily unavailable.", status: 503 }));

  function landing(request: NextRequest, method: "GET" | "HEAD"): NextResponse {
    if (!dependencies.isSigningLive()) {
      return noStore(withdrawOutcome(request, "closed", { error: "Signing is not open.", status: 404 }));
    }
    const token = new URL(request.url).searchParams.get("token");
    if (!token) {
      return noStore(withdrawOutcome(request, "invalid", { error: "Withdrawal link is invalid.", status: 400 }));
    }
    const id = dependencies.verifyToken(token, "withdraw", 0);
    if (!id) {
      return noStore(withdrawOutcome(request, "invalid", { error: "Withdrawal link is invalid.", status: 400 }));
    }
    return confirmationPage(token, method);
  }

  return {
    GET: (request: NextRequest): NextResponse => landing(request, "GET"),
    HEAD: (request: NextRequest): NextResponse => landing(request, "HEAD"),
    POST: async (request: NextRequest): Promise<NextResponse> => {
      if (!dependencies.isSigningLive()) {
        return noStore(withdrawOutcome(request, "closed", { error: "Signing is not open.", status: 404 }));
      }
      const token = (await request.formData()).get("token");
      const id = typeof token === "string" ? dependencies.verifyToken(token, "withdraw", 0) : null;
      if (!id) {
        return noStore(withdrawOutcome(request, "invalid", { error: "Withdrawal link is invalid.", status: 400 }));
      }

      try {
        await dependencies.withdrawSignatory(id);
        return noStore(withdrawOutcome(request, "done"));
      } catch (error) {
        console.error("[sign/withdraw] unavailable:", error);
        return unavailable(request);
      }
    },
  };
}
