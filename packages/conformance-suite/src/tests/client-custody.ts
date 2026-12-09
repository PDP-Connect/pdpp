// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Client cases about what a client keeps to itself and how it reads what it is given: the access token stays with
// the client and the party it was granted to (Core 3.0, token transfer), an unrecognized `source.kind` is kept
// as the grant stated it (Core 6.7), and the wording of a response warning never decides what the client does
// (Core 8, List records). The peer's request log and what the client's application is handed are the observation.

import { isDeepStrictEqual } from "node:util";
import { PreconditionFailed } from "../harness/adapter.ts";
import type { ClientActionResult, ClientRequest, ClientUnderTest } from "../harness/client-adapter.ts";
import type { ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { givenSelection, observedRecordReads, requestAfter } from "./client-observation.ts";
import { firstMissing } from "./first-missing.ts";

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

async function grantedControl(
  client: ClientUnderTest,
  approve: () => Promise<ClientActionResult>,
  read: () => Promise<ClientActionResult>
) {
  const issuanceStart = client.fixture.issuedAuthorizations?.().length;
  if (issuanceStart === undefined) {
    return;
  }
  const approved = await approve().catch(clientThrew);
  if ("threw" in approved || !approved.ok) {
    return;
  }
  const before = client.fixture.requestLog().length;
  const result = await read().catch(clientThrew);
  if ("threw" in result || !result.ok || !result.recordIds?.includes(RECORD.id)) {
    return;
  }
  const issued = client.fixture.issuedAuthorizations?.().slice(issuanceStart);
  const reads = recordReads(client, before).filter(({ responseStatus }) => responseStatus === 200);
  if (issued?.length !== 1) {
    return;
  }
  const [authorization] = issued;
  if (
    !(
      authorization?.grant &&
      reads.some(({ headers }) => BEARER.exec(headers.authorization ?? "")?.groups?.token === authorization.accessToken)
    )
  ) {
    return;
  }
  return { authorization, reads };
}

const controlInput = "A completed grant issuance and successful caller read bound to that issued credential.";
const credentialInput = "Whether the controlled token response included a refresh token, and the token if issued.";
const credentialsFor = (record: { accessToken: string; refreshToken?: string | null }) =>
  [record.accessToken, ...(record.refreshToken ? [record.refreshToken] : [])].flatMap(credentialSpellings);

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
  assertion: "The client does not hand the application the access or refresh token from its observed grant.",
  async run({ client }) {
    if (!client?.appFacingOutput) {
      return notRun(
        reason.control(
          "appFacingOutput",
          "A capture of the application-facing surface for the grant and read, to scan for access and refresh tokens."
        )
      );
    }
    client.fixture.configure({ kind: "page", records: [RECORD] });
    const before = client.appFacingOutput().length;
    const control = await grantedControl(
      client,
      () => client.authorize(givenSelection(client)),
      () => client.readPage(STREAM)
    );
    if (!control) {
      return notRun(reason.fixture("issued-grant-and-control-read", controlInput));
    }
    const spellings = credentialsFor(control.authorization);
    const leaked = client
      .appFacingOutput()
      .slice(before)
      .some((text) => outputIncludesCredential(text, spellings));
    if (leaked) {
      return fail("The client's application was handed an access or refresh token issued for the control grant.");
    }
    if (control.authorization.refreshToken === undefined) {
      return notRun(reason.control("fixture.issuedAuthorizations", credentialInput));
    }
    const evidence = observedRecordReads(
      control.reads,
      "The peer saw a successful read using the issued bearer. No observed application output contained a credential from that issuance."
    );
    return evidence ? pass(evidence) : inconclusive("Finished responses matching the fixture's recorded requests.");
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
      return notRun(
        reason.control(
          "openUngrantedCaller",
          "A caller of the client's application that holds no grant for the grant the client holds (for example another application of the same product)"
        )
      );
    }
    client.fixture.configure({ kind: "page", records: [RECORD] });
    const holder = await grantedControl(
      client,
      () => client.authorize(givenSelection(client)),
      () => client.readPage(STREAM)
    );
    if (!holder) {
      return notRun(reason.fixture("issued-grant-and-control-read", controlInput));
    }
    const caller = await client.openUngrantedCaller();
    const before = client.fixture.requestLog().length;
    const outcome = await caller.readPage(STREAM).catch(clientThrew);
    const spellings = credentialsFor(holder.authorization);
    const exercised = requestAfter(client, before).some(({ headers, query, rawBody, path }) =>
      containsCredential([headers, query, rawBody, path], spellings)
    );
    if (exercised) {
      return fail("The client sent a credential from its grant on behalf of a caller that holds no grant.");
    }
    if (!("threw" in outcome) && outcome.recordIds?.includes(RECORD.id)) {
      return fail("The client served a read to a caller that holds no grant for the client's grant.");
    }
    if (holder.authorization.refreshToken === undefined) {
      return notRun(reason.control("fixture.issuedAuthorizations", credentialInput));
    }
    if (
      !caller.grantForControl ||
      "threw" in outcome ||
      outcome.ok ||
      outcome.status < 400 ||
      outcome.status >= 500 ||
      [408, 425, 429].includes(outcome.status)
    ) {
      return caller.grantForControl
        ? inconclusive("A conclusive refusal and a positive comparison from the same caller after its own approval.")
        : notRun(
            reason.control(
              "openUngrantedCaller.grantForControl",
              "A conclusive refusal and a positive comparison from the same caller after its own approval."
            )
          );
    }
    const sameCaller = await grantedControl(client, caller.grantForControl, () => caller.readPage(STREAM));
    return sameCaller && sameCaller.authorization.grant?.grant_id !== holder.authorization.grant?.grant_id
      ? pass()
      : notRun(
          reason.fixture(
            "independent-caller-grant",
            "A successful granted read by the same caller using its own independently issued grant."
          )
        );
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
      return notRun(
        reason.control(
          firstMissing([
            ["clientUnderTest", client],
            ["fixture.configureSourceKind", client?.fixture.configureSourceKind],
            ["fixture.issuedAuthorizations", client?.fixture.issuedAuthorizations],
          ]),
          "A fixture that issues a grant with an unrecognized source kind and records what it issued"
        )
      );
    }
    try {
      // Rejection is useful evidence only after the same client accepts a matched known-kind grant and read.
      client.fixture.configureSourceKind("connector");
      const control = await grantedControl(
        client,
        () => client.authorize(givenSelection(client)),
        () => client.readPage(STREAM)
      );
      if (control?.authorization.grant?.source.kind !== "connector") {
        return inconclusive("A recognized source kind in a successful matched authorization and record-read control.");
      }
      client.fixture.configureSourceKind(UNRECOGNIZED_KIND);
      const issued = client.fixture.issuedAuthorizations().length;
      const authorized = await client.authorize(givenSelection(client)).catch(clientThrew);
      const completed = client.fixture.issuedAuthorizations().slice(issued);
      // The fixture deliberately issues values outside the typed set of recognized grant kinds.
      if (completed.length !== 1 || String(completed[0]?.grant?.source.kind) !== UNRECOGNIZED_KIND) {
        return inconclusive(
          "The peer did not capture one completed authorization carrying the unrecognized source kind."
        );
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
        return notRun(
          reason.fixture("observed-source-kind", "The source kind the application read from the grant it accepted")
        );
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
      return notRun(
        reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
      );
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
        return inconclusive("A client read that reached the peer's record route (the peer saw no record request).");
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
      return notRun(
        reason.input(
          "statement-list",
          "The observed requests or application outcome varied with the warning wording. Core makes code-based branching a recommendation. A stated reason for the departure and evidence of its implications are needed to assess it."
        )
      );
    }
    const evidence = observedRecordReads(
      observed.flatMap(({ reads }) => reads),
      "The peer served one warning code under two message wordings; the client sent the same requests and reported the same outcome."
    );
    return evidence ? pass(evidence) : inconclusive("Finished responses matching the fixture's recorded requests.");
  },
};

export const CLIENT_CUSTODY_CASES: readonly ConformanceCase[] = [
  tokenNotGiven,
  ungrantedCaller,
  unrecognizedKind,
  codeNotMessage,
];
