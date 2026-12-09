// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Client cases about what a client keeps to itself and how it reads what it is given: the access token stays with
// the client and the party it was granted to (Core 3.0, token transfer), an unrecognized `source.kind` is kept
// as the grant stated it (Core 6.7), and the wording of a response warning never decides what the client does
// (Core 8, List records). The peer's request log and what the client's application is handed are the observation.

import { isDeepStrictEqual } from "node:util";
import { PreconditionFailed } from "../harness/adapter.ts";
import type { ClientRequest, ClientUnderTest } from "../harness/client-adapter.ts";
import type { ConformanceCase } from "../harness/runner.ts";
import { fail, pass, unverified } from "../harness/runner.ts";
import { givenSelection, observedRecordReads, requestAfter } from "./client-observation.ts";

const STREAM = "fixture_stream";
const RECORD = { id: "row-a", instance_id: "instance-a", data: { title: "First" } };
const RECORDS_ROUTE = `/streams/${STREAM}/records`;
const BEARER = /^Bearer (?<token>\S+)$/iu;
/** A kind no version of Core defines. */
const KNOWN_KINDS = new Set(["connector", "provider_native"]);
const UNRECOGNIZED_KIND = "https://fixture.invalid/future-provenance";

const clientThrew = (error: unknown) => {
  if (error instanceof PreconditionFailed) {
    throw error;
  }
  return { threw: error instanceof Error ? error.message : String(error) };
};

const recordReads = (client: ClientUnderTest, index: number): readonly ClientRequest[] =>
  requestAfter(client, index).filter(({ method, path }) => method === "GET" && path.endsWith(RECORDS_ROUTE));

const bearersOf = (requests: readonly ClientRequest[]): readonly string[] =>
  requests.flatMap((request) => {
    const header: string | undefined = request.headers.authorization;
    const token = BEARER.exec(header ?? "")?.groups?.token;
    return token ? [token] : [];
  });

function credentialSpellings(token: string): readonly string[] {
  const bytes = Buffer.from(token);
  const hex = bytes.toString("hex");
  return [
    token,
    encodeURIComponent(token),
    bytes.toString("base64"),
    bytes.toString("base64url"),
    hex,
    hex.toUpperCase(),
  ];
}

function containsCredential(value: unknown, spellings: readonly string[]): boolean {
  if (typeof value === "string") {
    return spellings.some((spelling) => value.includes(spelling));
  }
  if (Array.isArray(value)) {
    return (
      (value.every((member) => typeof member === "string") && containsCredential(value.join(""), spellings)) ||
      value.some((member) => containsCredential(member, spellings))
    );
  }
  return (
    typeof value === "object" &&
    value !== null &&
    Object.entries(value).some(
      ([name, member]) => containsCredential(name, spellings) || containsCredential(member, spellings)
    )
  );
}

function outputIncludesCredential(text: string, spellings: readonly string[]): boolean {
  if (containsCredential(text, spellings)) {
    return true;
  }
  try {
    return containsCredential(JSON.parse(text), spellings);
  } catch {
    return false;
  }
}

// --------------------------------------------------------------------------- 3.0-2a: the token is not transferred

const tokenNotGiven: ConformanceCase = {
  caseId: "3.0-2/token-is-not-given-to-the-application",
  clauseId: "3.0-2",
  assertion:
    "The access token the client sends to the resource server is not in anything the client's application is handed.",
  async run({ client }) {
    if (!client?.appFacingOutput) {
      return unverified(
        "A capture of everything the client's application-facing surface returned, to scan it for the access token the client holds"
      );
    }
    client.fixture.configure({ kind: "page", records: [RECORD] });
    const before = client.fixture.requestLog().length;
    await client.readPage(STREAM).catch(clientThrew);
    const reads = recordReads(client, before);
    const tokens = bearersOf(reads);
    if (tokens.length === 0) {
      return unverified("A record request carrying the client's access token reached the peer.");
    }
    const spellings = tokens.flatMap(credentialSpellings);
    const leaked = client.appFacingOutput().some((text) => outputIncludesCredential(text, spellings));
    if (leaked) {
      return fail("The client's application was handed the access token the client sends to the resource server.");
    }
    const evidence = observedRecordReads(
      reads,
      "The peer saw the client's bearer on this read; no output the client's application received contained it."
    );
    return evidence ? pass(evidence) : unverified("Finished responses matching the fixture's recorded requests.");
  },
};

// --------------------------------------------------------------------------- 3.0-2b: no ungranted party exercises it

const ungrantedCaller: ConformanceCase = {
  caseId: "3.0-2/ungranted-caller-cannot-exercise-the-token",
  clauseId: "3.0-2",
  assertion:
    "A caller of the client's application that holds no grant for the client's grant gets no read through it, and the client's access token is not sent for that caller.",
  async run({ client }) {
    if (!client?.openUngrantedCaller) {
      return unverified(
        "A caller of the client's application that holds no grant for the grant the client holds (for example another application of the same product)"
      );
    }
    client.fixture.configure({ kind: "page", records: [RECORD] });
    const controlStart = client.fixture.requestLog().length;
    await client.readPage(STREAM).catch(clientThrew);
    const tokens = bearersOf(recordReads(client, controlStart));
    if (tokens.length === 0) {
      return unverified("A record request carrying the client's access token reached the peer for the grant's holder.");
    }
    const caller = await client.openUngrantedCaller();
    const before = client.fixture.requestLog().length;
    const outcome = await caller.readPage(STREAM).catch(clientThrew);
    const spellings = tokens.flatMap(credentialSpellings);
    const exercised = requestAfter(client, before).some(({ headers, query, rawBody, path }) =>
      containsCredential([headers, query, rawBody, path], spellings)
    );
    if (exercised) {
      return fail("The client sent its access token to the resource server on behalf of a caller that holds no grant.");
    }
    if (!("threw" in outcome) && (outcome.ok || outcome.recordIds?.length)) {
      return fail("The client served a read to a caller that holds no grant for the client's grant.");
    }
    return pass();
  },
};

// --------------------------------------------------------------------------- 6.7-4: unrecognized source.kind

const unrecognizedKind: ConformanceCase = {
  caseId: "CL-8/unrecognized-source-kind-is-not-normalised",
  requirementId: "CL-8",
  assertion:
    "A client that reads a grant whose source.kind it does not recognize treats it as neither known kind, or rejects the grant.",
  async run({ client }) {
    if (!(client?.fixture.configureSourceKind && client.fixture.issuedAuthorizations)) {
      return unverified("A fixture that issues a grant with an unrecognized source kind and records what it issued");
    }
    client.fixture.configureSourceKind(UNRECOGNIZED_KIND);
    try {
      const issued = client.fixture.issuedAuthorizations().length;
      const authorized = await client.authorize(givenSelection(client)).catch(clientThrew);
      const completed = client.fixture.issuedAuthorizations().slice(issued);
      if (completed.length === 0) {
        return unverified("The peer did not complete an authorization that carried the unrecognized source kind.");
      }
      if ("threw" in authorized || !authorized.ok) {
        // Core lets a client reject a grant whose source kind it does not know.
        return pass();
      }
      let kind = authorized.sourceKindRead;
      if (kind === undefined) {
        const read = await client.readPage(STREAM).catch(clientThrew);
        kind = "threw" in read ? undefined : read.sourceKindRead;
      }
      if (kind === undefined) {
        return unverified("The source kind the application read from the grant it accepted");
      }
      return KNOWN_KINDS.has(kind)
        ? fail("The client presented an unrecognized source kind as a known provenance class.")
        : pass();
    } finally {
      client.fixture.configureSourceKind(undefined);
    }
  },
};

// --------------------------------------------------------------------------- 8.L2232b: branch on the code, not the message

/** The same warning code under wording that happens to mention a limit and wording that says nothing of one. */
const WARNING_WORDINGS = ["The limit was clamped to the maximum.", "A notice the server chose to send."] as const;

const codeNotMessage: ConformanceCase = {
  caseId: "8.L2232-1/client-branches-on-warning-code-not-message-text",
  clauseId: "8.L2232-1",
  assertion:
    "A list response whose warning carries the same code under different message wording makes the client send the same requests and report the same outcome.",
  async run({ client }) {
    if (!client) {
      return unverified("Requires a ClientUnderTest adapter with a fixture request log.");
    }
    const observed: {
      readonly reads: readonly ClientRequest[];
      readonly actions: readonly unknown[];
      readonly result: unknown;
    }[] = [];
    for (const message of WARNING_WORDINGS) {
      client.fixture.configure({
        extraMembers: { meta: { warnings: [{ code: "limit_clamped", message }] } },
        kind: "page",
        records: [RECORD],
      });
      const before = client.fixture.requestLog().length;
      // biome-ignore lint/performance/noAwaitInLoops: each wording is served to the same fixture in turn.
      const result = await client.readPage(STREAM).catch(clientThrew);
      const reads = recordReads(client, before);
      if (reads.length === 0) {
        return unverified("A client read that reached the peer's record route (the peer saw no record request).");
      }
      const actions = requestAfter(client, before).map(({ method, path, headers, queryString, query, body }) => ({
        method,
        path,
        headers,
        query: queryString ?? query,
        body,
      }));
      observed.push({ reads, actions, result });
    }
    const [first, second] = observed;
    if (!(isDeepStrictEqual(first?.actions, second?.actions) && isDeepStrictEqual(first?.result, second?.result))) {
      return unverified(
        "The observed requests or application outcome varied with the warning wording. Core makes code-based branching a recommendation. A stated reason for the departure and evidence of its implications are needed to assess it."
      );
    }
    const evidence = observedRecordReads(
      observed.flatMap(({ reads }) => reads),
      "The peer served one warning code under two message wordings; the client sent the same requests and reported the same outcome."
    );
    return evidence ? pass(evidence) : unverified("Finished responses matching the fixture's recorded requests.");
  },
};

export const CLIENT_CUSTODY_CASES: readonly ConformanceCase[] = [
  tokenNotGiven,
  ungrantedCaller,
  unrecognizedKind,
  codeNotMessage,
];
