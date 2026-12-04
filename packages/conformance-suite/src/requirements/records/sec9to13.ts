// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { RequirementRecord } from "../catalog.ts";
import { TOKEN_LIFECYCLE_CASES } from "../../tests/token-family.ts";

export const SEC9TO13_RECORDS: readonly RequirementRecord[] = [
  ...TOKEN_LIFECYCLE_CASES.map((item) => item.requirement),
  {
    id: "AS-1", coreLine: 2514, leadInLine: 2512, level: "section9-item",
    role: "authorization-server", evidenceMethod: "exchange", trigger: { kind: "unconditional" },
    text: 'Accepts selection requests using the RFC 9396 `authorization_details` envelope with `type: "https://pdpp.dev/data-access"`.',
  },
  {
    id: "CL-5a", coreLine: 2624, leadInLine: 2618, level: "section9-item",
    role: "client", evidenceMethod: "isolated-control", trigger: { kind: "core-condition", coreLine: 2624, condition: "The client receives a cursor_expired response." },
    text: "Respects HTTP 410 `cursor_expired` responses by starting again from `beginning`, rather than retrying with the expired token.",
  },
  {
    id: "CL-5b", coreLine: 2624, leadInLine: 2618, level: "section9-item",
    role: "client", evidenceMethod: "isolated-control", trigger: { kind: "core-condition", coreLine: 2624, condition: "The client completes a beginning session." },
    text: "After every completed `beginning` session, replaces its copy of the stream synchronized under that grant and query context with that session's result.",
  },
  {
    id: "CL-5c", coreLine: 2624, leadInLine: 2618, level: "section9-item",
    role: "client", evidenceMethod: "isolated-control", trigger: { kind: "core-condition", coreLine: 2624, condition: "The client applies a returned record." },
    text: "Applies each returned record as a replacement of its copy within the same projection, never as a partial update: omission of an optional field inside that projection removes it, and a present `null` is a stored null.",
  },
];
