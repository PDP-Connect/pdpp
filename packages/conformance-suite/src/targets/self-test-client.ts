// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite's self-test target for the client role: `--target self-test-client`.
//
// The client duties are measured by playing the authorization server and resource server against a
// client (CLIENT.md). The suite already holds a conforming client, the held-data stand-in's client,
// which its calibration tests run every client case against with no fault set. This target supplies
// that client, and a fresh held-data stand-in for each held-data case, so the suite's own client
// duties run end to end against a client the suite owns. It supplies only the hooks the stand-in
// implements; a hook it lacks stays absent, so the cases that need it stay not run and name it.

import type { TargetAdapter } from "../harness/adapter.ts";
import { stop } from "../harness/case-stop.ts";
import type { ClientUnderTest } from "../harness/client-adapter.ts";
import type { OpenIssuerBoundClient } from "../harness/client-issuer.ts";
import type { OpenRecordReader } from "../harness/client-record-reader.ts";
import type { FamilyAdapters } from "../harness/family.ts";
import { openIssuerAppWith, openRecordReaderWith, openResultReaderWith } from "../harness/standins/client-readers.ts";
import { createHeldDataStandIn } from "../harness/standins/held-data-stand-in.ts";

const LIFECYCLE_AUTHORIZATION = `Basic ${Buffer.from("fixture-client:fixture-lifecycle-secret").toString("base64")}`;

/**
 * The issuer-bound application authenticates its erasure report with the client credential the issuer fixture
 * registers for that case; the stand-in builds that variant only when told the case id, which the plain client
 * is not given. The credential goes on the lifecycle requests the report makes and on no others.
 */
function authenticatesReports(open: OpenIssuerBoundClient): OpenIssuerBoundClient {
  return async () => {
    const app = await open();
    const { reportLifecycle } = app;
    if (!reportLifecycle) {
      return app;
    }
    return {
      ...app,
      reportLifecycle: async (handle) => {
        const realFetch = globalThis.fetch;
        globalThis.fetch = ((input, init) => {
          const headers = new Headers(init?.headers);
          headers.set("Authorization", LIFECYCLE_AUTHORIZATION);
          return realFetch(input, { ...init, headers });
        }) as typeof fetch;
        try {
          await reportLifecycle(handle);
        } finally {
          globalThis.fetch = realFetch;
        }
      },
    };
  };
}

/**
 * One reader application for the plain client cases. The stand-in builds two: the record reader, which
 * serves the cases that read records, errors and credentials, and the authorization-result reader, which
 * also interprets every grant in a token result (several grants, a refresh result). A conforming client does
 * both, but the fixture issues its token once, so the target cannot ask the case which it wants. It takes the
 * token response itself, as the client would, and gives the reader that response: the result reader when the
 * result carries more than one grant or the case authorizes a second source, the record reader otherwise. One
 * POST /token reaches the fixture, the same request either reader sends.
 *
 * Limit: a refresh result that adds a grant is read by the record reader, which does not refuse it. The result
 * reader does, but only the record reader reports the required-field floor CL-33 reads, so one reader cannot
 * serve both cases (see the CL-13 multi-grant refresh case in the expected file).
 */
function plainReader(defects: ReadonlySet<string>): OpenRecordReader {
  const record = openRecordReaderWith(defects);
  const result = openResultReaderWith(defects);
  return async (setup) => {
    const tokenUrl = `${setup.fixtureUrl}/token`;
    const issued = await fetch(tokenUrl, { method: "POST" });
    const body = await issued.text();
    const token = JSON.parse(body) as { authorization_details?: unknown; refresh_token?: unknown };
    const grants = Array.isArray(token.authorization_details) ? token.authorization_details.length : 0;
    const open = grants > 1 || setup.selection !== undefined ? result : record;
    // The reader's first request is this POST; it receives the response already taken, and later requests go out.
    const realFetch = globalThis.fetch;
    globalThis.fetch = ((input, init) => {
      globalThis.fetch = realFetch;
      return input === tokenUrl
        ? Promise.resolve(new Response(body, { status: issued.status, headers: issued.headers }))
        : realFetch(input, init);
    }) as typeof fetch;
    try {
      return await open(setup);
    } finally {
      globalThis.fetch = realFetch;
    }
  };
}

const CLIENT_SELF_TEST_LIMIT =
  "This is the suite's self-test for the client role: every client case runs against the suite's own fault-free reference client and its held-data stand-in. The verdicts show the suite's client cases and oracles working end to end; they make no claim about any deployed client.";

const CLIENT_FAULTY_LIMIT =
  "This is the suite's seeded-fault twin for the client role: the suite's reference client with named defects switched on. A case that passes here did not catch its defect; the verdicts say nothing about any deployed client.";

export class SelfTestClientAdapter implements TargetAdapter {
  readonly targetId: string;
  readonly targetVersion: string;
  readonly roles = ["client"] as const;
  readonly limits: readonly string[];
  readonly capabilities = {
    blobs: false,
    incrementalSync: false,
    ownerTokens: false,
    refreshTokens: false,
    selfExport: false,
    separatedDeployment: false,
    singleUseGrants: false,
    views: false,
  };
  private under: ClientUnderTest | undefined;
  private heldData: ReturnType<typeof createHeldDataStandIn> | undefined;
  private readonly defects: readonly string[];

  /**
   * `defects` seeds the client with those departures from its conforming behavior, for every case. Empty (the
   * default) is the conforming client; a non-empty list is the seeded-fault twin (self-test-client-faults.ts),
   * which every client case that passes on the conforming client is measured against.
   */
  constructor(defects: readonly string[] = [], label?: string) {
    this.defects = defects;
    this.limits = [defects.length ? CLIENT_FAULTY_LIMIT : CLIENT_SELF_TEST_LIMIT];
    this.targetId = defects.length ? "pdpp-suite-self-test-client-faulty" : "pdpp-suite-self-test-client";
    this.targetVersion = label ? `0.1.0+${label}` : "0.1.0";
  }

  get baseUrl(): string {
    return this.requireClient().fixture.url;
  }

  async setup() {
    const base = await createHeldDataStandIn(this.defects).openClient({});
    const active = new Set(this.defects);
    this.under = {
      ...base,
      // One reader and one issuer-bound application cover the cases the stand-in builds separately.
      openRecordReader: plainReader(active),
      openIssuerBoundClient: authenticatesReports(openIssuerAppWith(active)),
    };
    return { streams: [] };
  }

  async teardown(): Promise<void> {
    await this.under?.fixture.close();
  }

  get clientUnderTest(): ClientUnderTest {
    return this.requireClient();
  }

  /** The held-data family in use by the current case. */
  get families(): Partial<FamilyAdapters> {
    return this.heldData ? { heldData: this.heldData } : {};
  }

  /** Each held-data case gets a fresh stand-in, as the calibration tests do. */
  beginFamilyCase(family: keyof FamilyAdapters): Promise<void> {
    if (family === "heldData") {
      this.heldData = createHeldDataStandIn(this.defects);
    }
    return Promise.resolve();
  }

  ownerToken = (): never => {
    throw stop.control("client.owner", "The client self-test has no owner token.");
  };
  issueGrant = this.ownerToken;
  revokeGrant = this.ownerToken;

  private requireClient(): ClientUnderTest {
    if (!this.under) {
      throw new Error("The client self-test is not set up.");
    }
    return this.under;
  }
}
