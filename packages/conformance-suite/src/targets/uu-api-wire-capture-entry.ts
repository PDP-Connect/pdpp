// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { captureUuFetch } from "./uu-api-wire-trace.ts";

const path = process.env.UU_WIRE_CAPTURE;
if (path) {
  captureUuFetch(path);
}
