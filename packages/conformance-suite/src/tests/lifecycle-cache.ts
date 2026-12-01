// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { fail, pass } from "../harness/runner.ts";
import { T0, unverified } from "./held-data.ts";
import { capabilityAbsent, lifecycleCase } from "./lifecycle-case.ts";

const CACHE_LIMIT = 60_000;

const originalBound = (earlierReadDeadline: boolean) =>
  lifecycleCase(
    "RS-3",
    earlierReadDeadline
      ? "D1a-restored-cache-honors-original-read-deadline"
      : "D1a-restored-cache-keeps-original-lifetime",
    "D1a. A pre-revocation positive cache result cannot authorize restored reads past the earlier original limit.",
    "protocol-visible",
    async (fixture, _query, deployment) => {
      const absent = capabilityAbsent(deployment, "introspection-cache");
      if (absent) {
        return absent;
      }
      const probe = fixture.introspectionProbe;
      if (!(probe?.cached && fixture.captureMain && fixture.restoreMain)) {
        return unverified("No positive cache, original lifetime and main-store restore probes.");
      }
      const readDeadline = T0 + (earlierReadDeadline ? 20_000 : 120_000);
      const grant = await fixture.issue({ expiresAt: readDeadline, tokenExpiresAt: readDeadline });
      if (!(grant && (await probe.read(grant.accessToken, "records")).authorized)) {
        return unverified("No successful record read before revocation.");
      }
      const original = await probe.cached(grant.accessToken);
      if (!original || original.requestedAt !== T0) {
        return unverified("No original positively cached introspection observed.");
      }
      const deadline = Math.min(original.requestedAt + original.lifetimeMs, T0 + CACHE_LIMIT, readDeadline);
      if (deadline <= T0 + 2) {
        return unverified("Original cache window is too short for this controlled restore.");
      }
      const snapshot = await fixture.captureMain();
      await fixture.advanceTo(T0 + 1);
      if (!(await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" })).acknowledged) {
        return unverified("No acknowledged revocation for the cached grant.");
      }
      await fixture.advanceTo(deadline - 1);
      await fixture.restoreMain(snapshot);
      // A read while still inside the original cache window is expressly allowed.
      await probe.read(grant.accessToken, "records");
      await fixture.advanceTo(deadline + 1);
      const after = await probe.read(grant.accessToken, "records");
      return after.authorized || after.status === 200
        ? fail("Restore or renewed cache use let read authority outlast its original limit.")
        : pass();
    }
  );

const lateIntrospection = (surface: "records" | "signed-blob") =>
  lifecycleCase(
    "RS-3",
    `D1a-late-positive-introspection-cannot-authorize-${surface}`,
    "D1a. Positive introspection delivered over 60 seconds after request start cannot authorize a read or signed blob URL.",
    "protocol-visible",
    async (fixture, _query, deployment) => {
      const absent = surface === "signed-blob" && capabilityAbsent(deployment, "signed-blobs");
      if (absent) {
        return absent;
      }
      const probe = fixture.introspectionProbe;
      if (!probe?.holdNextPositive) {
        return unverified("No interception of computed introspection responses on the actual RS read path.");
      }
      const control = await fixture.issue({});
      const grant = await fixture.issue({});
      if (!(control && grant && (await probe.read(control.accessToken, surface)).authorized)) {
        return unverified("No baseline authorized result on the requested surface.");
      }
      const held = await probe.holdNextPositive();
      const pending = probe.read(grant.accessToken, surface);
      // Retain rejection for the verdict while always releasing a held response on cleanup.
      const observed = pending.catch(() => null);
      try {
        const captured = await held.computed;
        if (captured?.active !== true || captured.requestedAt !== T0) {
          return unverified("No buffered positive response with its original request timestamp.");
        }
        await fixture.advanceTo(T0 + 1);
        if (!(await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" })).acknowledged) {
          return unverified("No acknowledged revocation while the response was held.");
        }
        await fixture.advanceTo(captured.requestedAt + CACHE_LIMIT + 1);
      } finally {
        await held.release();
      }
      const after = await observed;
      return after?.authorized ? fail("A delayed stale positive response authorized an RS result.") : pass();
    }
  );

export const LIFECYCLE_CACHE_CASES = [
  originalBound(false),
  originalBound(true),
  lateIntrospection("records"),
  lateIntrospection("signed-blob"),
] as const;
