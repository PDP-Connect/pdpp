// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { Evidence } from "../report/result.ts";

// The recorder owns the exchange. The HTTP helper associates its projection with the same
// capture by the identity of the Response it decoded.
const captures = new WeakMap<Response | Evidence, Evidence>();

export function associateResponseCapture(response: Response, capture: Evidence): void {
  captures.set(response, capture);
}

export function inheritResponseCapture(response: Response, projection: Evidence): void {
  const capture = captures.get(response);
  if (capture) {
    captures.set(projection, capture);
  }
}

export function responseCaptureOf(response: Response | Evidence): Evidence | undefined {
  return captures.get(response);
}
