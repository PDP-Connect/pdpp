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
import type { FamilyAdapters } from "../harness/family.ts";
import { createHeldDataStandIn } from "../harness/standins/held-data-stand-in.ts";

const CLIENT_SELF_TEST_LIMIT =
  "This is the suite's self-test for the client role: every client case runs against the suite's own fault-free reference client and its held-data stand-in. The verdicts show the suite's client cases and oracles working end to end; they make no claim about any deployed client.";

export class SelfTestClientAdapter implements TargetAdapter {
  readonly targetId = "pdpp-suite-self-test-client";
  readonly targetVersion = "0.1.0";
  readonly roles = ["client"] as const;
  readonly limits = [CLIENT_SELF_TEST_LIMIT] as const;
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

  get baseUrl(): string {
    return this.requireClient().fixture.url;
  }

  async setup() {
    this.under = await createHeldDataStandIn().openClient({});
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
      this.heldData = createHeldDataStandIn();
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
