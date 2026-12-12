// The suite sends a request only on the entry points the metadata allows (RFC 9126 Section 5). A server that sets
// require_pushed_authorization_requests gets the request pushed and its request URI followed, never a direct request;
// a server that allows direct requests still gets one (RFC 6749 Section 3.1). A refused push is the answer itself.
// `directRaw` keeps a raw direct send for cases whose subject is the direct entry.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { oauth, selection } from "../src/tests/authorization-family-support.ts";

type Sent = { readonly method: string; readonly path: string; readonly requestUri: boolean };

function target(requirePar: boolean, refusePush = false) {
  const base = createAuthorizationStandIn();
  const sent: Sent[] = [];
  const family: AuthorizationFamily = {
    ...base,
    request: async (request) => {
      const url = new URL(request.url);
      if (url.href !== base.metadataUrl) {
        sent.push({ method: request.method, path: url.pathname, requestUri: url.searchParams.has("request_uri") });
      }
      if (refusePush && request.method === "POST" && url.pathname.endsWith("/par")) {
        return Response.json({ error: "invalid_request", error_description: "refused" }, { status: 400 });
      }
      const response = await base.request(request);
      if (requirePar && url.href === base.metadataUrl) {
        return Response.json({
          ...((await response.json()) as Record<string, unknown>),
          require_pushed_authorization_requests: true,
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
  const { family, sent } = target(true, true);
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
