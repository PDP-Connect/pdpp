// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A held-data family whose client sends the suite's peer one authorization request, so a case's judgment of
// that request can be exercised on exactly the fields a test authors. The request log is the peer's: nothing
// else reaches the case.

import type { ClientRequest } from "../src/harness/client-adapter.ts";
import type { HeldDataFamily } from "../src/harness/families/held-data.ts";

export function peerFamilyReceiving(...requests: readonly Partial<ClientRequest>[]): HeldDataFamily {
  const received = requests.map((request) => ({ headers: {}, method: "GET", path: "/", query: {}, ...request }));
  return {
    kind: "heldData",
    limits: [],
    openClient: () => {
      let sent = false;
      return Promise.resolve({
        authorize: () => {
          sent = true;
          return Promise.resolve({ ok: true, status: 200 });
        },
        fixture: {
          close: () => Promise.resolve(),
          requestLog: () => (sent ? received : []),
        },
      });
    },
  } as unknown as HeldDataFamily;
}
