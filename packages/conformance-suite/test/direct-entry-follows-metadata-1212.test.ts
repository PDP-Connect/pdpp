// The suite sends a request only on the entry points the metadata allows (RFC 9126 Section 5). A server that sets
// require_pushed_authorization_requests gets the request pushed and its request URI followed, never a direct request;
// a server that allows direct requests still gets one (RFC 6749 Section 3.1). A refused push is the answer itself.
// `directRaw` keeps a raw direct send for cases whose subject is the direct entry.
import assert from "node:assert/strict";
import { test } from "node:test";
import { stopOutcomeOf } from "../src/harness/case-stop.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { entryArms, oauth, selection } from "../src/tests/authorization-family-support.ts";

interface Sent {
  readonly method: string;
  readonly path: string;
  readonly requestUri: boolean;
}

type Push = "accept" | "refuse" | "malformed 201" | "absent";

function target(requirePar: boolean, mode: Push = "accept") {
  const base = createAuthorizationStandIn();
  const sent: Sent[] = [];
  const family: AuthorizationFamily = {
    ...base,
    request: async (request) => {
      const url = new URL(request.url);
      if (url.href !== base.metadataUrl) {
        sent.push({ method: request.method, path: url.pathname, requestUri: url.searchParams.has("request_uri") });
      }
      if (request.method === "POST" && url.pathname.endsWith("/par")) {
        if (mode === "refuse") {
          return Response.json({ error: "invalid_request", error_description: "refused" }, { status: 400 });
        }
        if (mode === "malformed 201") {
          return new Response("not json", { status: 201 });
        }
      }
      const response = await base.request(request);
      if (url.href === base.metadataUrl) {
        const { pushed_authorization_request_endpoint: par, ...metadata } = (await response.json()) as Record<
          string,
          unknown
        >;
        return Response.json({
          ...metadata,
          ...(mode === "absent" ? {} : { pushed_authorization_request_endpoint: par }),
          ...(requirePar ? { require_pushed_authorization_requests: true } : {}),
        });
      }
      return response;
    },
  };
  return { family, sent };
}

const pushes = (sent: readonly Sent[]) => sent.filter(({ method }) => method === "POST");
const directGets = (sent: readonly Sent[]) => sent.filter(({ method, requestUri }) => method === "GET" && !requestUri);

test("a server that allows direct requests gets the request on its authorization endpoint", async () => {
  const { family, sent } = target(false);
  const client = await oauth(family);
  assert.equal(client.directRequests, true);
  const response = await client.direct([selection()]);
  assert.equal(pushes(sent).length, 0);
  assert.equal(directGets(sent).length, 1);
  assert.ok(response.headers.get("location"), "the direct request opens the owner interaction");
});

test("a server that requires PAR gets the request pushed and its request URI followed, never a direct request", async () => {
  const { family, sent } = target(true);
  const client = await oauth(family);
  assert.equal(client.directRequests, false);
  const response = await client.direct([selection()]);
  assert.equal(pushes(sent).length, 1);
  assert.equal(directGets(sent).length, 0);
  assert.equal(sent.filter(({ requestUri }) => requestUri).length, 1);
  assert.ok(response.headers.get("location"), "the followed request URI opens the owner interaction");
});

test("a refused push is the answer: the suite neither follows nor falls back to a direct request", async () => {
  const { family, sent } = target(true, "refuse");
  const client = await oauth(family);
  const response = await client.direct([selection()]);
  assert.equal(response.status, 400);
  assert.equal(((await response.json()) as { error: string }).error, "invalid_request");
  assert.equal(pushes(sent).length, 1);
  assert.equal(sent.filter(({ method }) => method === "GET").length, 0);
});

test("directRaw sends on the direct entry even when the metadata requires PAR", async () => {
  const { family, sent } = target(true);
  const client = await oauth(family);
  await client.directRaw([selection()]);
  assert.equal(pushes(sent).length, 0);
  assert.equal(directGets(sent).length, 1);
});

test("a 201 push answer without a readable request URI is returned as the answer, not thrown", async () => {
  const { family, sent } = target(true, "malformed 201");
  const client = await oauth(family);
  const response = await client.direct([selection()]);
  assert.equal(response.status, 201);
  assert.equal(sent.filter(({ method }) => method === "GET").length, 0);
});

test("a default stage on metadata that requires PAR but offers no PAR endpoint stops on that input", async () => {
  const { family, sent } = target(true, "absent");
  const client = await oauth(family);
  await assert.rejects(client.stage([selection()]), (error: unknown) => stopOutcomeOf(error) !== undefined);
  assert.equal(sent.length, 0, "no request is sent on an entry the metadata forbids");
});

test("an explicitly chosen direct stage sends a true direct request, so the entry label stays true", async () => {
  const { family, sent } = target(false);
  const client = await oauth(family);
  await client.stage([selection()], {}, false);
  assert.equal(pushes(sent).length, 0);
  assert.equal(directGets(sent).length, 1);
});

test("comparison arms name only the entries the metadata offers", async () => {
  assert.deepEqual(entryArms(await oauth(target(false).family)), ["direct", "pushed"]);
  assert.deepEqual(entryArms(await oauth(target(true).family)), ["pushed"]);
});
