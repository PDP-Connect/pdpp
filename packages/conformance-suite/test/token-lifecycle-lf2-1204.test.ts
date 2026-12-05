// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-lifecycle.ts";
import type { LifecycleDefect } from "./fixtures/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "./fixtures/lifecycle-deployment.ts";

const target = (
  defect: LifecycleDefect | undefined,
  patch: (fixture: LifecycleFixture) => Partial<LifecycleFixture>
): TargetAdapter => {
  const deployment = createLifecycleDeployment(defect);
  return {
    baseUrl: "https://fixture.invalid",
    targetId: "lifecycle-proof",
    targetVersion: "1",
    roles: ["authorization-server"],
    capabilities: {
      blobs: false,
      incrementalSync: false,
      ownerTokens: false,
      refreshTokens: true,
      selfExport: false,
      separatedDeployment: false,
      singleUseGrants: true,
      views: false,
    },
    lifecycleDeployment: {
      ...deployment,
      open: async (time) => {
        const fixture = await deployment.open(time);
        return fixture && { ...fixture, ...patch(fixture) };
      },
    },
    issueGrant: () => Promise.resolve(null),
    ownerToken: () => Promise.resolve(null),
    revokeGrant: () => Promise.resolve(),
    setup: () => Promise.resolve({ streams: [] }),
    teardown: () => Promise.resolve(),
  };
};

const find = (suffix: string) => {
  const scenario = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.endsWith(suffix));
  assert.ok(scenario, suffix);
  return scenario;
};

const run = (suffix: string, adapter: TargetAdapter) => runCase(find(suffix), makeContext(adapter, []));

// A fresh authorization after the transition is part of what the case asserts, so a refusal is a
// failure, not a missing input.
it("AS-21 fails when fresh authorization is refused after the upgrade", async () => {
  const result = await run(
    "upgrade-requires-fresh-consent-for-unlinked-family",
    target(undefined, (fixture) => {
      let upgraded = false;
      return {
        upgradeFamilies: async () => {
          upgraded = true;
          return (await fixture.upgradeFamilies?.()) ?? null;
        },
        issue: (options) => (upgraded ? Promise.resolve(null) : fixture.issue(options)),
      };
    })
  );
  assert.equal(result.outcome, "fail", result.detail ?? "");
});

it("AS-21 fails when the fresh authorization after the upgrade yields a token that does not work", async () => {
  const result = await run(
    "upgrade-requires-fresh-consent-for-unlinked-family",
    target(undefined, (fixture) => {
      let upgraded = false;
      return {
        upgradeFamilies: async () => {
          upgraded = true;
          return (await fixture.upgradeFamilies?.()) ?? null;
        },
        issue: async (options) => {
          const issued = await fixture.issue(options);
          return upgraded && issued ? { ...issued, accessToken: "not-a-working-token" } : issued;
        },
      };
    })
  );
  assert.equal(result.outcome, "fail", result.detail ?? "");
});

for (const example of ["unknown-version", "unsupported-shape", "missing-binding"] as const) {
  it(`AS-21 fails when fresh consent is refused after the reader rejects ${example}`, async () => {
    const result = await run(
      `persisted-reader-rejects-${example}`,
      target(undefined, (fixture) => {
        let reopened = false;
        return {
          openPersistedAuthorization: async (control, candidate, shape) => {
            reopened = true;
            return (await fixture.openPersistedAuthorization?.(control, candidate, shape)) ?? null;
          },
          issue: (options) => (reopened ? Promise.resolve(null) : fixture.issue(options)),
        };
      })
    );
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });
}

// An unresolved introspection surface cannot hide a leak the records surface already shows.
it("AS-21 fails a persisted record that continues on the records surface when introspection is unresolved", async () => {
  const result = await run(
    "persisted-reader-rejects-unsupported-shape",
    target("continue-on-unvalidated-record", (fixture) => {
      let reopened = false;
      return {
        openPersistedAuthorization: async (control, candidate, shape) => {
          const reader = (await fixture.openPersistedAuthorization?.(control, candidate, shape)) ?? null;
          reopened = true;
          return (
            reader && {
              ...reader,
              counts: (id, surface) => (surface === "introspection" ? Promise.resolve(null) : reader.counts(id, surface)),
            }
          );
        },
        introspect: async (token) => {
          const status = await fixture.introspect?.(token);
          return reopened ? { active: "unknown" } : status;
        },
      };
    })
  );
  assert.equal(result.outcome, "fail", result.detail ?? "");
});

// The candidate's own counters show the caller continuing even when the control cannot be measured.
it("AS-21 fails a caller that continued with an unvalidated record when the control counters are unavailable", async () => {
  const result = await run(
    "persisted-reader-rejects-unsupported-shape",
    target("continue-on-unvalidated-record", (fixture) => {
      const issued: string[] = [];
      let reopened = false;
      return {
        issue: async (options) => {
          const grant = await fixture.issue(options);
          if (grant) {
            issued.push(grant.accessToken);
          }
          return grant;
        },
        openPersistedAuthorization: async (control, candidate, shape) => {
          const reader = (await fixture.openPersistedAuthorization?.(control, candidate, shape)) ?? null;
          reopened = true;
          return (
            reader && {
              ...reader,
              counts: (id, surface) => (id === control ? Promise.resolve(null) : reader.counts(id, surface)),
            }
          );
        },
        // The caller refuses the candidate on the wire although its reader continued.
        introspect: async (token) => {
          const status = await fixture.introspect?.(token);
          return reopened && token === issued[1] ? { active: false } : status;
        },
        read: async (token) => {
          const status = (await fixture.read?.(token)) ?? 0;
          return reopened && token === issued[1] ? 401 : status;
        },
      };
    })
  );
  assert.equal(result.outcome, "fail", result.detail ?? "");
});

// Equivalent spellings of one URL are the same endpoint.
const equivalent = (url: string) => {
  const parsed = new URL(url);
  return `${parsed.protocol.toUpperCase()}//${parsed.host.toUpperCase()}/./${parsed.pathname.slice(1)}`;
};

for (const suffix of ["advertises-supported-revocation-endpoint", "revocation-validates-disposition"]) {
  it(`AS-25 ${suffix} compares revocation endpoints as canonical URLs`, async () => {
    const adapter = target(undefined, () => ({}));
    const open = adapter.lifecycleDeployment?.open;
    assert.ok(open && adapter.lifecycleDeployment);
    const reshaped: TargetAdapter = {
      ...adapter,
      lifecycleDeployment: {
        ...adapter.lifecycleDeployment,
        open: async (time) => {
          const fixture = await open(time);
          return fixture?.revocationUrl ? { ...fixture, revocationUrl: equivalent(fixture.revocationUrl) } : fixture;
        },
      },
    };
    const result = await run(suffix, reshaped);
    assert.equal(result.outcome, "pass", result.detail ?? "");
  });
}

it("AS-25 still fails a different advertised endpoint", async () => {
  const result = await run(
    "advertises-supported-revocation-endpoint",
    target(undefined, (fixture) => ({ revocationUrl: `${fixture.revocationUrl}/other` }))
  );
  assert.equal(result.outcome, "fail", result.detail ?? "");
});

// A missing refresh-capable control cannot erase a refresh token the single-use-only response carried.
it("AS-20 fails a refresh token on a single-use-only response when the continuous control is unavailable", async () => {
  const result = await run(
    "single-use-only-response-omits-refresh-token",
    target("single-use-refresh", (fixture) => ({
      issue: (options) =>
        options.accessMode === "continuous" && options.refresh ? Promise.resolve(null) : fixture.issue(options),
    }))
  );
  assert.equal(result.outcome, "fail", result.detail ?? "");
});

// A token still readable at its deadline fails whether or not the continuous control answers there.
it("AS-10 fails a first token readable at its deadline when the continuous control stops answering", async () => {
  const result = await run(
    "first-single-use-read-window-closes-at-expiry",
    target("single-use-readable-after-window", (fixture) => {
      let controlToken: string | undefined;
      let controlReads = 0;
      return {
        issue: async (options) => {
          const issued = await fixture.issue(options);
          if (issued && options.tokenExpiresAt !== undefined) {
            controlToken = issued.accessToken;
          }
          return issued;
        },
        read: (token) => {
          if (token === controlToken) {
            controlReads += 1;
            return controlReads > 1 ? Promise.resolve(503) : fixture.read?.(token) ?? Promise.resolve(0);
          }
          return fixture.read?.(token) ?? Promise.resolve(0);
        },
      };
    })
  );
  assert.equal(result.outcome, "fail", result.detail ?? "");
});
