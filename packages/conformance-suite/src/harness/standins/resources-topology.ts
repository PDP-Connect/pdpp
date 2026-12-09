// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ResourcesFamily } from "../families/resources.ts";
import type { Exchange, Reply } from "./resources-faults.ts";

const SECOND_SOURCE_PATH = "/secondary-source";
const METADATA_PATH = "/.well-known/oauth-protected-resource";

export function secondResource(front: string, second: ResourcesFamily): ResourcesFamily {
  const resource = `${front}${SECOND_SOURCE_PATH}`;
  return {
    ...second,
    resource,
    queryBase: second.queryBase.replace(second.resource, resource),
    protectedUrl: second.protectedUrl.replace(second.resource, resource),
  };
}

/** True for the metadata URL of the front's own resource and for the second source's. */
export const isMetadataPath = (path: string): boolean =>
  path === METADATA_PATH || path === `${METADATA_PATH}${SECOND_SOURCE_PATH}`;

/**
 * Seeded fault for Core 2038: every metadata URL serves one document that keeps its own correct `resource`
 * member and also lists the identifier of every source, instead of one document per resource identifier.
 */
export function listEverySource(front: string, second: ResourcesFamily, own: Reply): Reply {
  if (own.status !== 200) {
    return own;
  }
  let document: unknown;
  try {
    document = JSON.parse(own.body?.toString("utf8") ?? "");
  } catch {
    return own;
  }
  const { "content-length": _length, ...headers } = own.headers;
  const body = { ...(document as Record<string, unknown>), resources: [front, secondResource(front, second).resource] };
  return { ...own, headers, body: Buffer.from(JSON.stringify(body)) };
}

/** Both protected sources are routed by one listener and select separate real stores and grants. */
export async function forwardSecondResource(
  front: string,
  second: ResourcesFamily | undefined,
  exchange: Exchange,
  collapseMetadata: boolean
): Promise<Reply | undefined> {
  if (!second) {
    return undefined;
  }
  const metadata = exchange.path === `${METADATA_PATH}${SECOND_SOURCE_PATH}`;
  if (!(metadata || exchange.path.startsWith(`${SECOND_SOURCE_PATH}/`))) {
    return undefined;
  }
  const upstream = metadata ? METADATA_PATH : exchange.path.slice(SECOND_SOURCE_PATH.length);
  const url = new URL(upstream, collapseMetadata && metadata ? front : second.resource);
  url.search = exchange.query.toString();
  const { authorization, "pdpp-version": version } = exchange.headers;
  const response = await fetch(url, {
    method: exchange.method,
    headers: { ...(authorization && { authorization }), ...(version && { "pdpp-version": version }) },
    redirect: "manual",
  });
  const { resource } = secondResource(front, second);
  const translate = (value: string) =>
    value
      .replaceAll(`${second.resource}${METADATA_PATH}`, `${front}${METADATA_PATH}${SECOND_SOURCE_PATH}`)
      .replaceAll(second.resource, resource);
  const headers = Object.fromEntries(
    [...response.headers].flatMap(([name, value]) =>
      ["content-length", "content-encoding", "transfer-encoding"].includes(name) ? [] : [[name, translate(value)]]
    )
  );
  return { status: response.status, headers, body: Buffer.from(translate(await response.text())) };
}
