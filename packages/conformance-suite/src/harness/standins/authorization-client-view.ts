// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import {
  createFixtureResources,
  rejectBearer,
  resourceError,
  resourceJson,
  resourcePath,
  selectResourceVersion,
} from "../client-resources.ts";
import type { ClientFixtureSource, FixtureGrant } from "../client-selection.ts";
import { DATA_ACCESS, object } from "../client-selection.ts";
import { closeLoopback, listenLoopback } from "../loopback.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../selection-fixture.ts";

const BEARER = /^Bearer (?<token>\S+)$/iu;

function clientGrant(answer: unknown): FixtureGrant | undefined {
  const decoded = object(answer);
  if (
    decoded?.active !== true ||
    decoded.pdpp_token_kind !== "client" ||
    !Array.isArray(decoded.authorization_details)
  ) {
    return undefined;
  }
  const detail = decoded.authorization_details.map(object).find((entry) => entry?.type === DATA_ACCESS);
  return detail?.grant as FixtureGrant | undefined;
}

export async function startClientViewResource(
  source: ClientFixtureSource,
  introspect: (token: string) => Promise<unknown> | undefined,
  instanceHandle: (instance: string) => string,
  acceptsClientView: () => boolean
) {
  const stream = source.streams.find(({ name }) => name === FIXTURE.stream);
  const [view] = Object.keys(stream?.views ?? {});
  if (!(stream && view)) {
    throw new Error("The companion fixture needs a published stream view.");
  }
  const [instance] = stream.instanceIds;
  if (!instance) {
    throw new Error("The companion fixture needs a stored instance.");
  }
  const ownerToken = randomUUID();
  const base = "/v1";
  const fixture = createFixtureResources(
    base,
    [source],
    [
      {
        sourceId: source.id,
        stream: stream.name,
        instance_id: instanceHandle(instance),
        id: "view-witness",
        data: { [FIXTURE.floor]: "view-witness", [FIXTURE.minimum]: "Readable fixture title" },
      },
    ]
  );
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", `http://${request.headers.host}`);
    const path = resourcePath(base, url.pathname);
    const bearer = BEARER.exec(request.headers.authorization ?? "")?.groups?.token;
    response.setHeader("Request-Id", randomUUID());
    if (!selectResourceVersion(request.headers["pdpp-version"]?.toString(), response)) {
      return;
    }
    if (request.method !== "GET" || !path) {
      resourceError(response, 404, "not_found");
      return;
    }
    if (bearer === ownerToken && path.kind === "stream" && path.name === stream.name) {
      resourceJson(response, 200, {
        object: "stream_metadata",
        name: stream.name,
        views: Object.entries(stream.views ?? {}).map(([id, fields]) => ({ id, fields })),
      });
      return;
    }
    const grant = clientGrant(bearer ? await introspect(bearer) : undefined);
    if (!grant) {
      rejectBearer(bearer, url.origin, response);
      return;
    }
    if (acceptsClientView() && path.kind === "records") {
      url.searchParams.delete("view");
    }
    fixture.serve(url, path, grant, response);
  });
  const { port } = await listenLoopback(server);
  return { queryBase: `http://127.0.0.1:${port}${base}`, ownerToken, view, close: () => closeLoopback(server) };
}
