// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// In Account entry an app's request is pushed to Account and Account's page opens the server session in the owner's
// browser. A step of the kit that opens a server session itself, with a POST /pdpp/v1/authorize carrying the owner's
// token, is not that route. With `block` set, this stops such a call before it is sent: the case ends as "not run" and
// names the kit file that made the call. Every such call, stopped or sent, is noted beside the run's page captures (time,
// the kit file, and whether it was stopped) so a report can list the rules whose grant did not come through Account.
// The browser's own calls to the server never pass through here.
//
// Which case made the call: the suite appends one line per finished case to PDPP_CASE_TIMES_FILE, and a shard runs its
// cases one after another, so the case now running is the one after the lines already written. Each ledger line carries
// that count (`finishedCases`); the shard's case-times file, in the same order, names the case.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { stop } from "@pdpp/conformance-suite";

const MARK = Symbol.for("pdpp.kit-session-ledger");

export function recordKitOpenedSessions(file: string, options: { readonly block?: boolean } = {}): void {
  const current = globalThis.fetch as typeof fetch & { [MARK]?: true };
  if (current[MARK]) return;
  // One header line at install: a run through Account with no kit attempt still leaves a file saying the block was on.
  try {
    appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), installed: true, blocked: options.block === true })}\n`);
  } catch {
    // A ledger line is never worth a request.
  }
  const wrapped = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    let site: string | null = null;
    try {
      const request = input instanceof Request ? input : undefined;
      const href = request?.url ?? (input instanceof URL ? input.href : String(input));
      const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
      if (method === "POST" && new URL(href).pathname.endsWith("/pdpp/v1/authorize")) {
        site =
          (new Error().stack ?? "")
            .split("\n")
            .map((line) => line.trim())
            .find((line) => line.includes("/conformance/src/") && !line.includes("vana-kit-session-ledger"))
            ?.replace(/^.*\/conformance\/src\//, "") ?? "unknown";
        const times = process.env.PDPP_CASE_TIMES_FILE;
        const finishedCases = times && existsSync(times) ? readFileSync(times, "utf8").split("\n").filter(Boolean).length : null;
        appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), origin: new URL(href).origin, finishedCases, site, blocked: options.block === true })}\n`);
      }
    } catch {
      // A ledger line is never worth a request.
    }
    if (site !== null && options.block) {
      return Promise.reject(
        stop.control(
          "account-entry.owner-session",
          `This step opens the owner's session with the kit's own POST /pdpp/v1/authorize (${site.split(":")[0]}); in Account entry the owner's session is opened by Account's page, and this step has no route through Account`
        )
      );
    }
    return current(input, init);
  }) as typeof fetch & { [MARK]?: true };
  wrapped[MARK] = true;
  globalThis.fetch = wrapped;
}
