// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { LifecycleFixture, LifecycleReadObservation } from "../src/harness/lifecycle-deployment.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { LifecycleDefect } from "../src/harness/standins/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-lifecycle.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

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

const withServer = async (
  handler: (request: import("node:http").IncomingMessage, response: import("node:http").ServerResponse) => void
) => {
  const server = createServer(handler);
  await listenLoopback(server);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => closeLoopback(server),
  };
};

it("AS-25 does not require lifecycle discovery for the revocation-discovery probe", async () => {
  const adapter = target(undefined, () => ({}));
  const deployment = adapter.lifecycleDeployment;
  const open = deployment?.open;
  assert.ok(open && deployment);
  const revocationUrl = "https://fixture.invalid/revoke";
  const metadata = await withServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ revocation_endpoint: revocationUrl }));
  });
  try {
    const reshaped: TargetAdapter = {
      ...adapter,
      lifecycleDeployment: {
        ...deployment,
        open: async (time) => {
          const fixture = await open(time);
          return fixture ? { ...fixture, metadataUrl: `${metadata.url}/metadata`, revocationUrl } : fixture;
        },
      },
    };
    const result = await run("advertises-supported-revocation-endpoint", reshaped);
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  } finally {
    await metadata.close();
  }
});

it("AS-25 treats unavailable metadata as missing evidence", async () => {
  const adapter = target(undefined, () => ({}));
  const deployment = adapter.lifecycleDeployment;
  const open = deployment?.open;
  assert.ok(open && deployment);
  const metadata = await withServer((_request, response) => {
    response.writeHead(503, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ error: "temporarily_unavailable" }));
  });
  try {
    const reshaped: TargetAdapter = {
      ...adapter,
      lifecycleDeployment: {
        ...deployment,
        open: async (time) => {
          const fixture = await open(time);
          return fixture ? { ...fixture, metadataUrl: `${metadata.url}/metadata` } : fixture;
        },
      },
    };
    const result = await run("advertises-supported-revocation-endpoint", reshaped);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  } finally {
    await metadata.close();
  }
});

it("AS-10 leaves an expiry unverified when the active product response omits exp", async () => {
  const result = await run(
    "first-single-use-token-has-bounded-expiry",
    target(undefined, (fixture) => ({
      introspect: async (token) => {
        const status = await fixture.introspect?.(token);
        if (typeof status !== "object" || status === null) {
          return status;
        }
        const { exp: _exp, ...localStatus } = status as Record<string, unknown>;
        return localStatus;
      },
    }))
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("AS-10 accepts bounded product exp regardless of the kit's deadline", async () => {
  const result = await run(
    "first-single-use-token-has-bounded-expiry",
    target(undefined, (fixture) => ({
      issue: async (input) => {
        const issued = await fixture.issue(input);
        return issued && { ...issued, tokenExpiresAt: 0 };
      },
    }))
  );
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("AS-10 checks expiry when lifecycle discovery is absent", async () => {
  const adapter = target(undefined, () => ({}));
  const deployment = adapter.lifecycleDeployment;
  const open = deployment?.open;
  assert.ok(open && deployment);
  const metadata = await withServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ issuer: "https://fixture.invalid" }));
  });
  try {
    const reshaped: TargetAdapter = {
      ...adapter,
      lifecycleDeployment: {
        ...deployment,
        open: async (time) => {
          const fixture = await open(time);
          return fixture ? { ...fixture, metadataUrl: `${metadata.url}/metadata` } : fixture;
        },
      },
    };
    const result = await run("first-single-use-token-has-bounded-expiry", reshaped);
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  } finally {
    await metadata.close();
  }
});

it("AS-10 rejects a wire expiry beyond the grant despite a bounded local deadline", async () => {
  const result = await run(
    "first-single-use-token-has-bounded-expiry",
    target(undefined, (fixture) => ({
      introspect: async (token) => {
        const status = await fixture.introspect?.(token);
        return {
          ...(typeof status === "object" && status !== null ? (status as Record<string, unknown>) : {}),
          exp: 1_900_000_000,
        };
      },
    }))
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("AS-10 does not pass an active answer whose exp is already past", async () => {
  const result = await run(
    "first-single-use-token-has-bounded-expiry",
    target(undefined, (fixture) => ({
      introspect: async (token) => {
        const status = await fixture.introspect?.(token);
        return {
          ...(typeof status === "object" && status !== null ? (status as Record<string, unknown>) : {}),
          exp: 1,
        };
      },
    }))
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("AS-10 keeps an observed inactive decision when the inside-window read is unavailable", async () => {
  const result = await run(
    "first-single-use-read-window-closes-at-expiry",
    target(undefined, (fixture) => {
      let insideWindow = false;
      let deadline = 0;
      return {
        issue: async (options) => {
          const grant = await fixture.issue(options);
          if (grant && options.accessMode === "single_use") {
            deadline = grant.tokenExpiresAt;
          }
          return grant;
        },
        advanceTo: async (time) => {
          insideWindow = deadline > 0 && time === deadline - 1;
          await fixture.advanceTo(time);
        },
        introspect: async (token) =>
          insideWindow && token === "access-1"
            ? { active: false, grant_id: "grant-1" }
            : await fixture.introspect?.(token),
        readObservation: async (token) =>
          insideWindow && token === "access-1"
            ? { status: 503, decodedDecision: false }
            : ((await fixture.readObservation?.(token)) ?? { status: 0, decodedDecision: false }),
      };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("AS-10 treats a service error inside the read window as unavailable evidence", async () => {
  const result = await run(
    "first-single-use-read-window-closes-at-expiry",
    target(undefined, (fixture) => {
      let firstReads = 0;
      return {
        read: async (token) => {
          if (token === "access-1") {
            firstReads += 1;
            if (firstReads === 2) {
              return 503;
            }
          }
          return (await fixture.read?.(token)) ?? 0;
        },
        readObservation: async (token) => {
          if (token === "access-1") {
            firstReads += 1;
            if (firstReads === 2) {
              return { status: 503, decodedDecision: false };
            }
          }
          return (await fixture.readObservation?.(token)) ?? { status: 0, decodedDecision: false };
        },
      };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("AS-10 treats a service error at expiry as unavailable evidence", async () => {
  const result = await run(
    "first-single-use-read-window-closes-at-expiry",
    target(undefined, (fixture) => {
      let atDeadline = false;
      let deadline = Number.POSITIVE_INFINITY;
      return {
        advanceTo: async (time) => {
          atDeadline = time >= deadline;
          await fixture.advanceTo(time);
        },
        issue: async (options) => {
          const issued = await fixture.issue(options);
          if (issued && options.accessMode === "single_use") {
            deadline = issued.tokenExpiresAt;
          }
          return issued;
        },
        read: async (token) =>
          atDeadline && token === "access-1" ? 503 : (fixture.read?.(token) ?? Promise.resolve(0)),
        readObservation: async (token) =>
          atDeadline && token === "access-1"
            ? { status: 503, decodedDecision: false }
            : (fixture.readObservation?.(token) ?? { status: 0, decodedDecision: false }),
      };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("AS-10 keeps an observed active token failure when the expiry read throws", async () => {
  const result = await run(
    "first-single-use-read-window-closes-at-expiry",
    target(undefined, (fixture) => {
      let atDeadline = false;
      let deadline = Number.POSITIVE_INFINITY;
      return {
        advanceTo: async (time) => {
          atDeadline = time >= deadline;
          await fixture.advanceTo(time);
        },
        issue: async (options) => {
          const issued = await fixture.issue(options);
          if (issued && options.accessMode === "single_use") {
            deadline = issued.tokenExpiresAt;
          }
          return issued;
        },
        read: async (token) => {
          if (atDeadline && token === "access-1") {
            throw new Error("read unavailable");
          }
          return (await fixture.read?.(token)) ?? 0;
        },
        readObservation: async (token) => {
          if (atDeadline && token === "access-1") {
            throw new Error("read unavailable");
          }
          return (await fixture.readObservation?.(token)) ?? { status: 0, decodedDecision: false };
        },
        introspect: async (token) => {
          const status = await fixture.introspect?.(token);
          return atDeadline && token === "access-1" ? { active: true, grant_id: "grant-1" } : status;
        },
      };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("AS-25 leaves disposition trials independent when the keep refresh observation is unavailable", async () => {
  const result = await run(
    "revocation-validates-disposition",
    target("accept-unknown-disposition", (fixture) => {
      let refreshCalls = 0;
      return {
        exchangeRefresh: async (token) => {
          refreshCalls += 1;
          if (refreshCalls === 2) {
            return { status: 503 };
          }
          return (await fixture.exchangeRefresh?.(token)) ?? { status: 503 };
        },
      };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("AS-25 treats a revocation service error as unavailable", async () => {
  let stubUrl = "";
  let lifecycleUrl = "";
  const stub = await withServer((request, response) => {
    if (request.url === "/metadata") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          revocation_endpoint: `${stubUrl}/revoke`,
          pdpp_grant_lifecycle_endpoint: lifecycleUrl,
        })
      );
      return;
    }
    response.writeHead(503, { "Content-Type": "application/json", "Retry-After": "60" });
    response.end(JSON.stringify({ error: "temporarily_unavailable" }));
  });
  stubUrl = stub.url;
  const result = await run(
    "revocation-validates-disposition",
    target(undefined, (fixture) => {
      lifecycleUrl = new URL("/lifecycle", fixture.metadataUrl).href;
      return { metadataUrl: `${stub.url}/metadata`, revocationUrl: `${stub.url}/revoke` };
    })
  );
  await stub.close();
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("AS-25 fails an acknowledged invalid disposition despite an unavailable state query", async () => {
  let stubUrl = "";
  let lifecycleClosed = false;
  const lifecycle = await withServer((incoming, response) => {
    let body = "";
    incoming.on("data", (chunk: Buffer) => {
      body += chunk.toString();
    });
    incoming.on("end", () => {
      const grantId = new URLSearchParams(body).get("grant_id");
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          grants: [
            {
              grant_id: grantId,
              read_state: "active",
              held_data: "permitted",
              assessed_at: new Date().toISOString(),
            },
          ],
        })
      );
    });
  });
  const stub = await withServer((incoming, response) => {
    if (incoming.url === "/metadata") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          revocation_endpoint: `${stubUrl}/revoke`,
          pdpp_grant_lifecycle_endpoint: lifecycle.url,
        })
      );
      return;
    }
    let body = "";
    incoming.on("data", (chunk: Buffer) => {
      body += chunk.toString();
    });
    incoming.on("end", () => {
      const disposition = new URLSearchParams(body).get("pdpp_disposition");
      if (disposition === "unknown-choice") {
        lifecycleClosed = true;
        void lifecycle.close();
      }
      response.writeHead(disposition === "unknown-choice" ? 200 : 400, { "Content-Type": "application/json" });
      response.end(JSON.stringify(disposition === "unknown-choice" ? {} : { error: "invalid_request" }));
    });
  });
  stubUrl = stub.url;
  const result = await run(
    "revocation-validates-disposition",
    target(undefined, () => ({ metadataUrl: `${stub.url}/metadata`, revocationUrl: `${stub.url}/revoke` }))
  );
  await stub.close();
  if (!lifecycleClosed) {
    await lifecycle.close();
  }
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  assert.ok(legacyDetail(result).includes("An unknown disposition was accepted"));
});

it("AS-21 preserves a decoded active persisted record violation when counters throw", async () => {
  let candidateRecordProbes = 0;
  const results = await Promise.all(
    (["unknown-version", "unsupported-shape", "missing-binding"] as const).map((example) =>
      run(
        `persisted-reader-rejects-${example}`,
        target(undefined, (fixture) => ({
          openPersistedAuthorization: async (control, candidate, shape) => {
            const reader = await fixture.openPersistedAuthorization?.(control, candidate, shape);
            return reader
              ? {
                  ...reader,
                  counts: () => Promise.reject(new Error("counter unavailable")),
                }
              : null;
          },
          readObservation: async (token) => {
            if (token === "access-2") {
              candidateRecordProbes += 1;
            }
            return (await fixture.readObservation?.(token)) ?? { status: 0, decodedDecision: false };
          },
          introspect: async (token) => {
            const status = await fixture.introspect?.(token);
            return token === "access-2" ? { active: true, grant_id: "grant-2" } : status;
          },
        }))
      )
    )
  );
  for (const [index, result] of results.entries()) {
    assert.equal(legacyOutcomeName(result.outcome), "fail", `${index}: ${legacyDetail(result)}`);
  }
  assert.equal(candidateRecordProbes, 3);
});

it("AS-21 does not accept a bare legacy 401 as an observed refusal", async () => {
  const result = await run(
    "upgrade-requires-fresh-consent-for-unlinked-family",
    target(undefined, (fixture) => {
      let upgraded = false;
      return {
        upgradeFamilies: async () => {
          const state = await fixture.upgradeFamilies?.();
          upgraded = true;
          return state ?? null;
        },
        read: async (token) => (upgraded && token === "access-2" ? 401 : ((await fixture.read?.(token)) ?? 0)),
        readObservation: async (token) =>
          upgraded && token === "access-2"
            ? { status: 401, decodedDecision: false }
            : ((await fixture.readObservation?.(token)) ?? { status: 0, decodedDecision: false }),
      };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("AS-21 leaves unavailable post-upgrade observations unverified", async () => {
  let upgraded = false;
  const result = await run(
    "upgrade-requires-fresh-consent-for-unlinked-family",
    target(undefined, (fixture) => ({
      upgradeFamilies: async () => {
        upgraded = true;
        return (await fixture.upgradeFamilies?.()) ?? null;
      },
      introspect: async (token) => {
        if (upgraded && token === "access-2") {
          return {};
        }
        return (await fixture.introspect?.(token)) ?? null;
      },
      exchangeRefresh: async (token) => {
        if (upgraded && token === "refresh-2") {
          return { status: 503 };
        }
        return (await fixture.exchangeRefresh?.(token)) ?? { status: 503 };
      },
    }))
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("AS-21 keeps an observed active legacy bearer failure when its read throws", async () => {
  let upgraded = false;
  const result = await run(
    "upgrade-requires-fresh-consent-for-unlinked-family",
    target(undefined, (fixture) => ({
      upgradeFamilies: async () => {
        upgraded = true;
        return (await fixture.upgradeFamilies?.()) ?? null;
      },
      introspect: async (token) =>
        upgraded && token === "access-2"
          ? { active: true, grant_id: "grant-2" }
          : (fixture.introspect?.(token) ?? Promise.resolve(null)),
      read: async (token) => {
        if (upgraded && token === "access-2") {
          throw new Error("read unavailable");
        }
        return (await fixture.read?.(token)) ?? 0;
      },
    }))
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("AS-21 does not treat a bare records refusal as a decoded decision", async () => {
  const result = await run(
    "persisted-reader-rejects-unsupported-shape",
    target(undefined, (fixture) => {
      const countReads = new Map<string, number>();
      let reopened = false;
      return {
        openPersistedAuthorization: async (control, candidate, shape) => {
          const reader = await fixture.openPersistedAuthorization?.(control, candidate, shape);
          reopened = true;
          return reader
            ? {
                ...reader,
                counts: (id, surface) => {
                  const key = `${id}/${surface}`;
                  const reads = (countReads.get(key) ?? 0) + 1;
                  countReads.set(key, reads);
                  return Promise.resolve({
                    loads: reads,
                    continuations: id === candidate ? 0 : reads,
                  });
                },
              }
            : null;
        },
        introspect: async (token) => {
          const status = await fixture.introspect?.(token);
          return reopened && token === "access-2" ? { active: false } : status;
        },
        read: async (token) => (reopened && token === "access-2" ? 401 : ((await fixture.read?.(token)) ?? 0)),
        readObservation: async (token) =>
          reopened && token === "access-2"
            ? { status: 401, decodedDecision: false }
            : (fixture.readObservation?.(token) ?? { status: 0, decodedDecision: false }),
      };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

// A fresh authorization after the transition is part of what the case asserts, so a refusal is a
// failure, not a missing input.
it("AS-21 leaves an empty fresh-authorization result unverified after the upgrade", async () => {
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
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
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
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

for (const example of ["unknown-version", "unsupported-shape", "missing-binding"] as const) {
  it(`AS-21 leaves an empty fresh-consent result unverified after the reader rejects ${example}`, async () => {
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
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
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
              counts: (id, surface) =>
                surface === "introspection" ? Promise.resolve(null) : reader.counts(id, surface),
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
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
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
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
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
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });
}

it("AS-25 still fails a different advertised endpoint", async () => {
  const result = await run(
    "advertises-supported-revocation-endpoint",
    target(undefined, (fixture) => ({ revocationUrl: `${fixture.revocationUrl}/other` }))
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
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
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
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
            return controlReads > 1 ? Promise.resolve(503) : (fixture.read?.(token) ?? Promise.resolve(0));
          }
          return fixture.read?.(token) ?? Promise.resolve(0);
        },
        readObservation: async (token) => {
          if (token === controlToken) {
            controlReads += 1;
            if (controlReads > 1) {
              return { status: 503, decodedDecision: false };
            }
          }
          return (await fixture.readObservation?.(token)) ?? { status: 0, decodedDecision: false };
        },
      };
    })
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("a blank lifecycle discovery member does not run dependent cases (Core 1692)", async () => {
  const result = await run(
    "upgrade-requires-fresh-consent-for-unlinked-family",
    target("blank-lifecycle-discovery", () => ({}))
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  assert.ok(legacyDetail(result).includes("discovery did not provide an endpoint"));
});

it("decoded OAuth discovery fails blank and padded endpoints; dependent cases remain unverified", async () => {
  const cases = [
    [undefined, "pass"],
    ["blank-lifecycle-discovery", "fail"],
    ["padded-lifecycle-discovery", "fail"],
  ] as const;
  await Promise.all(
    cases.map(async ([defect, expected]) => {
      const result = await run(
        "advertises-valid-lifecycle-endpoint",
        target(defect, () => ({}))
      );
      assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
    })
  );
});

it("the synthetic deployment decodes served and refused decisions separately from status", async () => {
  await Promise.all(
    ([undefined, "undecoded-read"] as const).map(async (defect) => {
      const fixture = await createLifecycleDeployment(defect).open(Date.parse("2026-01-01T00:00:00Z"));
      assert.ok(fixture?.readObservation);
      try {
        const grant = await fixture.issue({ client: "client-a" });
        assert.ok(grant);
        // The observation also names the request the read made; the decision facts are what vary by defect.
        const decisions = async (token: string, status: number) => {
          const observed: LifecycleReadObservation | undefined = await fixture.readObservation?.(token);
          assert.ok(observed);
          assert.deepEqual(
            { status: observed.status, decodedDecision: observed.decodedDecision },
            { status, decodedDecision: defect === undefined }
          );
          assert.ok(observed.request?.url, "the read records the request it made");
        };
        await decisions(grant.accessToken, 200);
        await decisions("synthetic-unrecognized", 401);
      } finally {
        await fixture.close();
      }
    })
  );
});
