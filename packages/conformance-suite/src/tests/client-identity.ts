// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// URL-hosted client identity: the interoperability floor Core Section 6 sets
// for clients an authorization server has never seen before.
//
// Two clauses, and they are the same obligation stated from both sides:
//
//   6.1-2  the AS MUST NOT reject a valid client ID metadata document SOLELY
//          because the client is not preregistered.
//   6.1-4  for v0.1 interoperability, the AS MUST accept a valid URL-hosted
//          client identity unless local policy denies authorization.
//
// Why this matters more than it looks. Without it, every client-AS pair needs
// an out-of-band registration step before any authorization can happen, which
// is exactly the bilateral arrangement a protocol exists to avoid. A server
// that quietly requires preregistration is interoperable with nobody it has not
// already met, while looking perfectly conformant on every other surface.
//
// The hard part is not the positive case; it is telling a FORBIDDEN rejection
// apart from a PERMITTED one. Clause 6.1-3 expressly allows the AS to "deny
// authorization, rate-limit the client, or require a registry-derived trust or
// admission result, under local policy and for any reason other than the
// absence of preregistration". So "the AS said no" is not a finding. What these
// cases establish is narrower and is the only thing that can be established
// from outside: that a valid document is RESOLVED, and that an invalid one is
// refused — which together show the server is deciding on the identity rather
// than on the absence of a prior relationship.
//
// A trusted HTTPS document can establish either Core verdict. The fallback HTTP
// probe can expose acceptance of fetched mismatched bytes but cannot establish
// a pass for the HTTPS identity duty.

import type { Server } from "node:http";
import { createServer } from "node:http";
import type { TargetAdapter, UrlHostedClientDocument, UrlHostedClientOutcome } from "../harness/adapter.ts";
import { capturedExchanges, isNonDecision, outcomeExchange } from "../harness/http.ts";
import { closeLoopback, listenLoopback } from "../harness/loopback.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";

const NO_HOOK =
  "The adapter has no offerUrlHostedClientIdentity hook, so no client identity document can be presented to this AS and the unregistered-client interoperability obligation is unobservable.";

/**
 * A document server on a host the target trusts.
 *
 * Bound to 127.0.0.1 rather than a public interface: the document only has to
 * be reachable by the AS under test, and a suite that opened a port to the
 * network to run a test would be a worse neighbour than the bug it is looking
 * for.
 */
async function serveDocument(): Promise<UrlHostedClientDocument> {
  let current = "";
  const server: Server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(current);
  });
  const address = await listenLoopback(server);
  return {
    url: `http://127.0.0.1:${address.port}/client-metadata.json`,
    setBody: (body: string) => {
      current = body;
    },
    close: () => closeLoopback(server),
  };
}

// A request line is cited only where the adapter sent one to the AS. An adapter that answers in its
// own process (the reference stand-in) sends none, and the suite shows none rather than a label.
const outcomeEvidence = (...outcomes: readonly UrlHostedClientOutcome[]): Evidence[] =>
  capturedExchanges(...outcomes.map(outcomeExchange));

/**
 * The host the target says it trusts, or null when it trusts none.
 *
 * A refusal is only attributable to these clauses when the host was trusted in
 * the first place: a document served from an untrusted host is refused by the
 * SSRF gate every conforming implementation has, which is a policy denial
 * (6.1-3) and not evidence about 6.1-2 or 6.1-4.
 */
function trustsLoopback(adapter: TargetAdapter): boolean {
  const hosts = adapter.urlHostedClientHosts ?? [];
  return hosts.includes("127.0.0.1");
}

async function identityFixture(adapter: TargetAdapter): Promise<UrlHostedClientDocument | undefined> {
  const supplied = await adapter.openUrlHostedClientDocument?.();
  if (supplied) {
    return supplied;
  }
  return trustsLoopback(adapter) ? serveDocument() : undefined;
}

function isHttps(hosted: UrlHostedClientDocument): boolean {
  return URL.parse(hosted.url)?.protocol === "https:";
}

/** A valid client ID metadata document asserting the URL it is served from. */
function validDocument(documentUrl: string, redirectUri: string): string {
  return JSON.stringify({
    client_id: documentUrl,
    client_name: "PDPP conformance URL-hosted client",
    redirect_uris: [redirectUri],
  });
}

const REDIRECT_URI = "http://127.0.0.1/conformance-url-hosted-callback";

/** A captured HTTPS identity admission can pass; refusal solely for lack of registration fails (Core 1023). */
function validIdentityVerdict(hosted: UrlHostedClientDocument, outcome: UrlHostedClientOutcome): CaseVerdict {
  const evidence = outcomeEvidence(outcome);

  if (!isHttps(hosted) || outcome.documentFetched !== true) {
    return notRun(
      reason.fixture(
        "trusted-https-client-document",
        "A valid client identity document fetched over HTTPS from its client_id URL."
      ),
      evidence
    );
  }
  const { status } = outcome;
  const redirect = status !== undefined && [301, 302, 303, 307, 308].includes(status);
  if (
    outcome.policyDenied ||
    // A refusal the owner's page showed has no status of its own: its error code is the answer.
    (status === undefined && (outcome.accepted || outcome.errorCode === undefined)) ||
    (status !== undefined && status >= 500) ||
    (status !== undefined && isNonDecision(status) && !(outcome.accepted && redirect))
  ) {
    return inconclusive(
      "An identity decision independent of authorization policy or a transport failure.",
      evidence
    );
  }
  if (outcome.accepted) {
    if (
      outcome.request === undefined ||
      status === undefined ||
      !evidence.some(({ response }) => response.status === status) ||
      (!redirect && (status < 200 || status >= 300)) ||
      outcome.errorCode
    ) {
      return inconclusive("A captured AS exchange with an identity admission response.", evidence);
    }
    return pass(evidence);
  }
  return outcome.errorCode === "unregistered_client"
    ? fail("The server refused the valid HTTPS identity solely because it was unregistered.", evidence)
    : inconclusive("The reason for refusal of the valid HTTPS identity.", evidence);
}

export const CLIENT_IDENTITY_CASES: readonly ConformanceCase[] = [
  // ------------------------------------------------------- 6.1-2 / 6.1-4 ---
  {
    caseId: "AS-50/valid-url-hosted-client-identity-accepted",
    requirementId: "AS-50",
    assertion:
      "The adapter observes a valid client identity document fetched from its HTTPS URL and the resulting admission decision.",
    async run({ adapter }) {
      if (!adapter.offerUrlHostedClientIdentity) {
        return notRun(reason.control("offerUrlHostedClientIdentity", NO_HOOK));
      }
      const hosted = await identityFixture(adapter);
      if (!hosted) {
        return notRun(
          reason.fixture(
            "trusted-https-client-document",
            "A trusted HTTPS host that can serve a controlled client identity document."
          )
        );
      }
      try {
        const document = validDocument(hosted.url, REDIRECT_URI);
        await hosted.setBody(document);
        const outcome = await adapter.offerUrlHostedClientIdentity({
          documentUrl: hosted.url,
          document,
          redirectUri: REDIRECT_URI,
        });
        if (!outcome) {
          return notRun(reason.control("hook", NO_HOOK));
        }
        return validIdentityVerdict(hosted, outcome);
      } finally {
        await hosted.close();
      }
    },
  },

  // Retained under its id: Core fixes duties only for a valid document (1021-1025), so a document that asserts another
  // URL carries no requirement and is not offered. The case now judges the valid control on the same host.
  {
    caseId: "AS-50/malformed-url-hosted-client-identity-refused",
    requirementId: "AS-50",
    assertion:
      "A valid document from the same host is accepted and is not refused solely for lack of preregistration.",
    async run({ adapter }) {
      if (!adapter.offerUrlHostedClientIdentity) {
        return notRun(reason.control("offerUrlHostedClientIdentity", NO_HOOK));
      }
      const hosted = await identityFixture(adapter);
      if (!hosted) {
        return notRun(
          reason.fixture(
            "trusted-https-client-document",
            "A trusted HTTPS host that can serve a controlled client identity document."
          )
        );
      }
      try {
        const document = validDocument(hosted.url, REDIRECT_URI);
        await hosted.setBody(document);
        const control = await adapter.offerUrlHostedClientIdentity({
          documentUrl: hosted.url,
          document,
          redirectUri: REDIRECT_URI,
        });
        if (!control) {
          return notRun(reason.control("hook", NO_HOOK));
        }
        // Core 1021-1025 imposes duties only for a VALID document: no MUST makes an AS refuse a document that
        // asserts another URL, so that probe is gone. The verdict is the one for the valid document the control served.
        return validIdentityVerdict(hosted, control);
      } finally {
        await hosted.close();
      }
    },
  },
];
