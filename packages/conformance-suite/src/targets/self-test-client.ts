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
import { openIssuerAppWith } from "../harness/standins/client-readers.ts";
import { createHeldDataStandIn } from "../harness/standins/held-data-stand-in.ts";
import { peerObservedLifecycleTrace } from "./self-test-client-observations.ts";
import { observeReadback, observedClient, type ReadbackLog } from "./self-test-client-readback.ts";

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
  private readonly readback: ReadbackLog | undefined;

  /**
   * `defects` seeds the client with those departures from its conforming behavior, for every case. Empty (the
   * default) is the conforming client; a non-empty list is the seeded-fault twin (self-test-client-faults.ts),
   * which every client case that passes on the conforming client is measured against. `readback`, when given, notes every
   * read of the client's own account (its stored copy, its held-data model, the record ids it says it read ...).
   */
  constructor(defects: readonly string[] = [], label?: string, readback?: ReadbackLog) {
    this.defects = defects;
    this.readback = readback;
    this.limits = [defects.length ? CLIENT_FAULTY_LIMIT : CLIENT_SELF_TEST_LIMIT];
    this.targetId = defects.length ? "pdpp-suite-self-test-client-faulty" : "pdpp-suite-self-test-client";
    this.targetVersion = label ? `0.1.0+${label}` : "0.1.0";
  }

  get baseUrl(): string {
    return this.requireClient().fixture.url;
  }

  async setup() {
    const base = await createHeldDataStandIn(this.defects).openClient({});
    const under: ClientUnderTest = {
      ...base,
      lifecycleWireTrace: () =>
        peerObservedLifecycleTrace((confidential) => openIssuerAppWith(new Set(this.defects), confidential)),
    };
    this.under = this.readback ? observedClient(under, this.readback) : under;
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
      const standIn = createHeldDataStandIn(this.defects);
      this.heldData = this.readback ? observeReadback(standIn, this.readback) : standIn;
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
