// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The server's outbound connections (launcher fault `outbound-since`) as a co-location measurement reads them. A product that
// holds a client by the address of its metadata document fetches that document, and the fetch is a connection to the host the
// suite published the document on. It is no question to an authorization server, so it does not count against the
// measurement: the connections to the document host's own addresses (resolved by the suite, never named by the kit) are set
// aside and logged; any other connection, DNS excepted by the case, still counts.

import { lookup } from "node:dns/promises";
import { currentDocumentOrigin, documentHostStateFile } from "../../run/flip-hosted-document-host.ts";

export interface Connect {
  readonly family: string;
  readonly address: string;
  readonly port: number;
}

const HTTPS_PORT = 443;

/** The connections not made to one of `documentHostAddresses`. */
export function withoutDocumentHost(connects: readonly Connect[], documentHostAddresses: ReadonlySet<string>): readonly Connect[] {
  // Published documents are fetched over HTTPS; a connection to another port of a shared address still counts.
  return connects.filter(({ address, port }) => !(documentHostAddresses.has(address) && port === HTTPS_PORT));
}

/** The addresses of the host the run publishes client documents on; empty when the run has none. */
export async function documentHostAddresses(env: NodeJS.ProcessEnv = process.env): Promise<ReadonlySet<string>> {
  const stateFile = documentHostStateFile(env);
  const origin = stateFile === undefined ? undefined : currentDocumentOrigin(stateFile);
  const host = origin === undefined ? undefined : URL.parse(origin)?.hostname;
  if (host === undefined) return new Set();
  try {
    return new Set((await lookup(host, { all: true })).map(({ address }) => address));
  } catch {
    return new Set();
  }
}
