// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Read cases of the resources family judge the decided response, not a response that merely has the right body shape.

import assert from "node:assert/strict";
import { test } from "node:test";
import { collapsedFamilyCase } from "./family-collapse.ts";
import type { Answer, Edit, Exchange } from "./fixtures/edit-proxy.ts";
import { behind, byId, json, parsed, rowsOf, sinceOf } from "./fixtures/resource-front.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const INSTANCE_PARAM = /instance_id=[^"&]+/u;
const RECORDS = /\/streams\/[^/]+\/records$/u;
const BLOB = /\/blobs?\//u;
const BLOB_FETCH_PATH = /\/blobs\/[^/?]+/u;
const isList = (exchange: Exchange) => RECORDS.test(exchange.url.pathname);
const verdict = async (id: string, edit: Parameters<typeof behind>[0]) => {
  let outcome = "";
  await behind(edit, async (family) => {
    ({ outcome } = await collapsedFamilyCase(byId(id), { families: { resources: family } }));
  });
  return outcome;
};

test("a blob endpoint may deliver a 302 with Location and no-store", async () => {
  await behind(
    {
      edit: ({ method, url }, answer) =>
        method === "GET" && BLOB.test(url.pathname) && answer.status === 200
          ? {
              status: 302,
              headers: { location: "/fixture-signed-blob", "cache-control": "no-store" },
              body: "",
            }
          : answer,
    },
    async (family) => {
      for (const id of ["RS-1", "RS-23e", "RS-18a"]) {
        // biome-ignore lint/performance/noAwaitInLoops: the blob authorization case deletes its fixture record.
        const results = await runLegacyFamilyAssertions(byId(id), { families: { resources: family } });
        assert.equal(results.find(({ caseId }) => caseId.startsWith(`${id}/`))?.outcome, "pass", id);
        if (id === "RS-18a") {
          for (const record of ["8.L2367a", "8.L2369a"]) {
            const direct = results.find(({ caseId }) => caseId.endsWith(`@${record}`));
            assert.equal(direct?.outcome, "not-verified", record);
            assert.ok(direct.missingInput.includes("redirect"), record);
          }
          assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2380a"))?.outcome, "pass");
        }
      }
    }
  );
});

// ---- sameSet counts duplicates

const DUPLICATED = (answer: Answer): Answer => {
  const body = parsed(answer);
  const data = rowsOf(body);
  return data.length > 1 ? json(answer, { ...body, data: [data[0], data[0]] }) : answer;
};

test("RS-22a does not take a list that repeats one record for the expected two", async () => {
  assert.equal(
    await verdict("RS-22a", { edit: (exchange, answer) => (isList(exchange) ? DUPLICATED(answer) : answer) }),
    "fail"
  );
});

test("a required instance selector is validated before looking up a missing key", async () => {
  const outcome = await verdict("RS-23a", (peer) => ({
    answer: ({ url }) =>
      url.pathname.endsWith(`/records/${peer.fixture.cast.records.absent}`) && !url.searchParams.has("instance_id")
        ? {
            status: 404,
            headers: { "content-type": "application/json", "pdpp-version": "0.1" },
            body: JSON.stringify({
              error: { code: "not_found", type: "not_found_error", message: "No record", request_id: "probe" },
            }),
          }
        : undefined,
  }));
  assert.equal(outcome, "fail");
});

test("the page-limit warning must include a message", async () => {
  const outcome = await verdict("8.L2218a", {
    edit: ({ url }, answer) =>
      url.searchParams.get("limit") === "500"
        ? json(answer, { ...parsed(answer), meta: { warnings: [{ code: "limit_clamped" }] } })
        : answer,
  });
  assert.equal(outcome, "fail");
});

test("HEAD of a known blob must not report a different size", async () => {
  const outcome = await verdict("RS-18a", {
    edit: ({ url, method }, answer) =>
      method === "HEAD" && BLOB.test(url.pathname) && answer.status === 200
        ? { ...answer, headers: { ...answer.headers, "content-length": "1" } }
        : answer,
  });
  assert.equal(outcome, "fail");
});

test("RS-31a does not take an error that names one ungranted field twice for the two it must name", async () => {
  const outcome = await verdict("RS-31a", {
    edit: (exchange, answer) => {
      const body = parsed(answer);
      const error = (body.error ?? {}) as Record<string, unknown>;
      return isList(exchange) && answer.status === 403
        ? json(answer, { ...body, error: { ...error, message: String(error.message).replace("created_at", "body") } })
        : answer;
    },
  });
  assert.equal(outcome, "fail");
});

test("RS-31a accepts the exact ungranted field names in a non-comma message", async () => {
  const outcome = await verdict("RS-31a", {
    edit: (exchange, answer) => {
      const body = parsed(answer);
      const error = (body.error ?? {}) as Record<string, unknown>;
      return isList(exchange) && answer.status === 403
        ? json(answer, { ...body, error: { ...error, message: "body and created_at are not granted" } })
        : answer;
    },
  });
  assert.equal(outcome, "pass");
});

// ---- RS-32a needs two refusals

test("a field refusal can explicitly include an empty data array", async () => {
  const edit = (exchange: Exchange, answer: Answer) =>
    isList(exchange) && answer.status === 403 ? json(answer, { ...parsed(answer), data: [] }) : answer;
  assert.equal(await verdict("RS-31a", { edit }), "pass");
  assert.equal(await verdict("RS-32a", { edit }), "pass");
});

test("different field-refusal wording is not a verdict on the same-request requirement", async () => {
  const outcome = await verdict("RS-32a", {
    edit: (exchange, answer) => {
      const field = exchange.url.searchParams.get("fields")?.split(",")[1];
      const body = parsed(answer);
      return isList(exchange) && answer.status === 403 && field
        ? json(answer, {
            ...body,
            error: {
              ...(body.error as object),
              message: field === "body" ? "Field body is outside scope." : "The request body cannot name zzzzzz.",
            },
          })
        : answer;
    },
  });
  assert.equal(outcome, "not-run");
});

test("comparing different denied names does not classify unrelated metadata differences", async () => {
  const outcome = await verdict("RS-32a", {
    edit: (exchange, answer) =>
      isList(exchange) && answer.status === 403
        ? json(answer, { ...parsed(answer), meta: { wordingVariant: exchange.url.searchParams.get("fields") } })
        : answer,
  });
  assert.equal(outcome, "not-run");
});

test("an observed field denial with a missing name, an extra name, or a record still fails", async () => {
  for (const alteration of ["missing", "extra", "record"]) {
    // biome-ignore lint/performance/noAwaitInLoops: each stand-in owns its own refusal controls.
    const outcome = await verdict("RS-32a", {
      edit: (exchange, answer) => {
        if (!isList(exchange) || answer.status !== 403 || exchange.url.searchParams.get("fields") !== "title,body") {
          return answer;
        }
        const body = parsed(answer);
        if (alteration === "record") {
          return json(answer, { ...body, meta: { returned: { object: "record", id: "fixture-row", data: {} } } });
        }
        const message =
          alteration === "missing" ? "This field is outside scope." : "Fields body and zzzzzz are denied.";
        return json(answer, { ...body, error: { ...(body.error as object), message } });
      },
    });
    assert.equal(outcome, "fail", alteration);
  }
});

test("RS-32a does not pass two identical lists that served the ungranted field and refused nothing", async () => {
  const outcome = await verdict("RS-32a", {
    answer: (exchange) =>
      isList(exchange) && exchange.url.searchParams.has("fields")
        ? {
            status: 200,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ data: [], has_more: false }),
          }
        : undefined,
  });
  assert.equal(outcome, "fail");
});

// ---- RS-33a needs a 200

test("RS-33a leaves a list answered 500 Not verified even with a correctly ordered body", async () => {
  const outcome = await verdict("RS-33a", {
    edit: (exchange, answer) => (isList(exchange) ? { ...answer, status: 500 } : answer),
  });
  assert.equal(outcome, "inconclusive");
});

for (const status of [429, 503]) {
  test(`RS-33a leaves a list answered ${status} not verified`, async () => {
    const outcome = await verdict("RS-33a", {
      edit: (exchange, answer) => (isList(exchange) ? { ...answer, status } : answer),
    });
    assert.equal(outcome, "inconclusive");
  });
}

// ---- RS-23a resumed sync status

test("RS-23a does not pass a resumed sync answered 500 whose body holds the right tombstone", async () => {
  const outcome = await verdict("RS-23a", {
    edit: (exchange, answer) => {
      const since = sinceOf(exchange);
      return isList(exchange) && since !== null && since !== "beginning" ? { ...answer, status: 500 } : answer;
    },
  });
  assert.equal(outcome, "fail");
});

// ---- blob fetch

test("RS-23e does not take a blanket 400 on every blob fetch for selector enforcement", async () => {
  const outcome = await verdict("RS-23e", {
    answer: (exchange) =>
      BLOB.test(exchange.url.pathname)
        ? {
            status: 400,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ error: { type: "invalid_request_error", code: "invalid_request", message: "no" } }),
          }
        : undefined,
  });
  assert.equal(outcome, "fail");
});

test("RS-23e does not pass a fetch_url bound to another instance", async () => {
  const outcome = await verdict("RS-23e", {
    edit: (_exchange, answer) =>
      answer.body.includes("fetch_url")
        ? { ...answer, body: answer.body.replace(INSTANCE_PARAM, "instance_id=someone-elses-handle") }
        : answer,
  });
  assert.equal(outcome, "fail");
});

test("RS-23e does not pass a record read answered 500 that carries a fetch_url", async () => {
  const outcome = await verdict("RS-23e", {
    edit: (_exchange, answer) => (answer.body.includes("fetch_url") ? { ...answer, status: 500 } : answer),
  });
  assert.equal(outcome, "fail");
});

test("RS-23e uses the record's named fixture blob when an instance holds multiple blobs", async () => {
  await behind({}, async (family) => {
    const [known] = family.fixture.blobs;
    assert.ok(known);
    const withAnotherBlob = {
      ...family,
      fixture: {
        ...family.fixture,
        blobs: [...family.fixture.blobs, { ...known, id: `${known.id}-also-in-instance` }],
      },
    };
    const result = await collapsedFamilyCase(byId("RS-23e"), { families: { resources: withAnotherBlob } });
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  });
});

test("RS-23e fails when the seeded record is served with another blob from its instance", async () => {
  const alternateId = "different-fixture-blob";
  const alternateBytes = Buffer.from("different bytes from the seeded blob");
  await behind(
    {
      // The alternate blob honours the instance selector, so only the blob identity can make this case fail.
      answer: (exchange) => {
        if (!exchange.url.pathname.endsWith(`/blobs/${alternateId}`)) {
          return;
        }
        return exchange.url.searchParams.has("instance_id")
          ? { status: 200, headers: { "content-type": "text/plain" }, body: alternateBytes.toString() }
          : {
              status: 400,
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ error: { code: "invalid_request", message: "instance_id is required" } }),
            };
      },
      edit: (exchange, answer) => {
        if (!(exchange.url.pathname.includes("/records/") && answer.body.includes("fetch_url"))) {
          return answer;
        }
        const body = JSON.parse(answer.body) as { data: { blob_ref: { blob_id: string; fetch_url: string } } };
        body.data.blob_ref.blob_id = alternateId;
        body.data.blob_ref.fetch_url = body.data.blob_ref.fetch_url.replace(BLOB_FETCH_PATH, `/blobs/${alternateId}`);
        return { ...answer, body: JSON.stringify(body) };
      },
    },
    async (family) => {
      const [known] = family.fixture.blobs;
      assert.ok(known);
      const withAnotherBlob = {
        ...family,
        fixture: {
          ...family.fixture,
          blobs: [...family.fixture.blobs, { ...known, id: alternateId, bytes: alternateBytes }],
        },
      };
      const result = await collapsedFamilyCase(byId("RS-23e"), { families: { resources: withAnotherBlob } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

test("the unedited stand-in passes the cases above", async () => {
  for (const id of ["RS-22a", "RS-31a", "RS-32a", "RS-33a", "RS-23a", "RS-23e"]) {
    // biome-ignore lint/performance/noAwaitInLoops: one stand-in at a time.
    assert.equal(await verdict(id, {}), "pass", id);
  }
});

test("the time filter excludes an invalid row from the ordinary list as well as the detail read", async () => {
  const answer = await verdict("RS-22c", (peer) => {
    const [entry] = peer.fixture.cast.time.constrained;
    const [excluded] = entry?.invalid ?? [];
    assert.ok(excluded);
    return {
      edit: (exchange, response) => {
        if (!isList(exchange) || sinceOf(exchange) !== null || response.status !== 200) {
          return response;
        }
        const body = parsed(response);
        return json(response, { ...body, data: [...rowsOf(body), { id: excluded.id }] });
      },
    };
  });
  assert.equal(answer, "fail");
});

// RS-26a reads one independently seeded record with a known nonempty title (2a9a044a8d). A granted field absent from the
// OTHER stored records is allowed; the known record losing its granted title is a defect.
const withoutData = (keep: (id: unknown) => boolean): Edit => ({
  edit: (exchange, response) => {
    if (!isList(exchange) || response.status !== 200) {
      return response;
    }
    const body = parsed(response);
    const data = rowsOf(body).map((row) => (keep(row.id) ? row : { ...row, data: { id: row.id } }));
    return json(response, { ...body, data });
  },
});

test("a client field permitted by the grant can be absent from a stored record", async () => {
  const outcome = await verdict("RS-26a", (peer) => {
    const known = peer.fixture.cast.records.shared;
    assert.ok(known);
    return withoutData((id) => id === known);
  });
  assert.equal(outcome, "pass");
});

test("the known record losing its granted title in the list fails RS-26a", async () => {
  assert.equal(await verdict("RS-26a", withoutData(() => false)), "fail");
});

test("a sparse read may not return a granted field the client did not request", async () => {
  const outcome = await verdict("RS-30c", {
    edit: (exchange, response) => {
      if (exchange.url.searchParams.get("fields") !== "title" || response.status !== 200) {
        return response;
      }
      const body = parsed(response);
      const data = rowsOf(body).map((row) => ({ ...row, data: { ...(row.data as object), body: "unrequested" } }));
      return json(response, { ...body, data });
    },
  });
  assert.equal(outcome, "fail");
});

test("order=desc is tested even if the resource server sorts the default request correctly", async () => {
  const outcome = await verdict("RS-33a", {
    edit: (exchange, response) => {
      if (exchange.url.searchParams.get("order") !== "desc" || response.status !== 200) {
        return response;
      }
      const body = parsed(response);
      return json(response, { ...body, data: rowsOf(body).toReversed() });
    },
  });
  assert.equal(outcome, "fail");
});

test("the blob selector must not be ignored when it names an uncovered instance", async () => {
  const outcome = await verdict("RS-23e", (peer) => ({
    answer: ({ url }) =>
      BLOB.test(url.pathname) && url.searchParams.get("instance_id") === peer.fixture.cast.instances.absent
        ? { status: 200, headers: { "content-type": "application/octet-stream" }, body: "unexpected bytes" }
        : undefined,
  }));
  assert.equal(outcome, "fail");
});

// 8.L2223c judges only whether the dotted name was read as a top-level name: a 400 invalid_request refusal shows it
// was not read as a path whatever its type member says, so the type defect is not filed under 8.L2223c.
test("a dotted field refused as invalid_request with the wrong type is not filed under 8.L2223c", async () => {
  const outcome = await verdict("8.L2223c", {
    edit: (exchange, response) => {
      if (exchange.url.searchParams.get("fields") !== "id,title.x" || response.status !== 400) {
        return response;
      }
      const body = parsed(response);
      return json(response, { ...body, error: { ...(body.error as object), type: "permission_error" } });
    },
  });
  assert.equal(outcome, "pass");
});

test("a blob refusal must not identify a known blob by changing the message", async () => {
  await behind(
    (peer) => ({
      edit: (exchange, answer) => {
        if (!exchange.url.pathname.endsWith(`/blobs/${peer.fixture.blobs[0]?.id}`) || answer.status !== 404) {
          return answer;
        }
        const body = parsed(answer);
        return json(answer, {
          ...body,
          error: { ...(body.error as object), message: "This blob exists but is withheld." },
        });
      },
    }),
    async (family) => {
      const results = await runLegacyFamilyAssertions(byId("RS-18a"), { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2364b"))?.outcome, "fail");
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2428a"))?.outcome, "pass");
    }
  );
});

test("an unconfirmed media type cannot verify IANA registration", async () => {
  await behind(
    {
      edit: (exchange, answer) =>
        exchange.method === "GET" && BLOB.test(exchange.url.pathname) && answer.status === 200
          ? {
              ...answer,
              headers: { ...answer.headers, "content-type": "application/conformance-unknown-registration" },
            }
          : answer,
    },
    async (family) => {
      const results = await runLegacyFamilyAssertions(byId("RS-18a"), { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2367a"))?.outcome, "not-verified");
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2369a"))?.outcome, "pass");
    }
  );
});

test("structured references to additional declared fields fail the exact error message duty", async () => {
  await behind(
    {
      edit: (exchange, answer) => {
        if (exchange.url.searchParams.get("fields") !== "title,body,created_at" || answer.status !== 403) {
          return answer;
        }
        const body = parsed(answer);
        const error = body.error as Record<string, unknown>;
        return json(answer, {
          ...body,
          error: { ...error, message: `${String(error.message)} and field "blob_ref".` },
        });
      },
    },
    async (family) => {
      const results = await runLegacyFamilyAssertions(byId("RS-31a"), { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@4.7-17b"))?.outcome, "fail");
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@4.7-17a"))?.outcome, "pass");
    }
  );
});

test("owner pagination must preserve identity when two instances hold the same key", async () => {
  await behind(
    (peer) => ({
      edit: ({ headers, url }, answer) => {
        if (
          headers.authorization !== `Bearer ${peer.ownerToken}` ||
          answer.status !== 200 ||
          !url.searchParams.has("cursor")
        ) {
          return answer;
        }
        const body = parsed(answer);
        const { cast } = peer.fixture;
        return json(answer, {
          ...body,
          data: rowsOf(body).map((row) =>
            row.id === cast.records.shared ? { ...row, instance_id: cast.instances.absent } : row
          ),
        });
      },
    }),
    async (family) => {
      const results = await runLegacyFamilyAssertions(byId("RS-23a"), { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@RS-23d"))?.outcome, "fail");
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2336a"))?.outcome, "pass");
    }
  );
});

test("a time-constrained grant cannot fetch a blob after its only referencing record's time becomes invalid", async () => {
  assert.equal(
    await verdict("RS-22c", {
      edit: (exchange, answer) =>
        exchange.method === "GET" && BLOB.test(exchange.url.pathname) && answer.status === 404
          ? { ...answer, status: 200, body: "the withheld representation" }
          : answer,
    }),
    "fail"
  );
});

test("a direct HEAD for a known blob must identify the representation's media type", async () => {
  await behind(
    {
      edit: ({ url, method }, answer) => {
        if (method !== "HEAD" || !BLOB.test(url.pathname) || answer.status !== 200) {
          return answer;
        }
        const { "content-type": _omitted, ...headers } = answer.headers;
        return { ...answer, headers };
      },
    },
    async (family) => {
      const results = await runLegacyFamilyAssertions(byId("RS-18a"), { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2380a"))?.outcome, "fail");
    }
  );
});
