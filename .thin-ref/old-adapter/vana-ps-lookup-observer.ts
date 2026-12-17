// The lookup trace is an operator observer (boot flag PDPP_LOOKUP_TRACE, off in every shipped deployment). The cases that
// decide Core 4.7-15 and 8.12-11 read it, so they can only run with it on. This module shows the trace changes nothing a
// client or owner sees: it sends the same refusals and controls those cases send and writes the replies that matter to a
// file. The kit is run once with the trace on and once with it off (PDPP_VANA_LOOKUP_TRACE=0 on the launcher), and
// scripts/compare-lookup-replies.mjs compares the two files. Request ids and times differ between runs, so they are not
// recorded: what is kept is the status, the error code, the top-level body keys and the keys of the first record.
// Active only when PDPP_LOOKUP_REPLIES_OUT names the file; otherwise the kit behaves as before.

import { writeFileSync } from "node:fs";
import { type LookupCaptureContext, plans, send } from "./vana-ps-lookup-capture.ts";

export interface RecordedReply {
  readonly label: string;
  readonly status: number;
  readonly code: string | null;
  readonly bodyKeys: readonly string[];
  readonly firstRecordKeys: readonly string[];
}

export interface RecordedReplies {
  /** "on" when the server answers the operator trace route, "off" when it does not; read from the server, not assumed. */
  readonly trace: "on" | "off";
  readonly replies: readonly RecordedReply[];
}

const keys = (value: unknown): string[] =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? Object.keys(value).sort() : [];

function summarize(label: string, exchange: Awaited<ReturnType<typeof send>> | null): RecordedReply {
  const data = exchange?.body.data;
  return {
    label,
    status: exchange?.status ?? 0,
    code: exchange?.code ?? null,
    bodyKeys: keys(exchange?.body),
    firstRecordKeys: Array.isArray(data) ? keys(data[0]) : [],
  };
}

export async function recordReplies(
  c: LookupCaptureContext & { readonly deniedField: string; readonly grantedField: string },
  file: string
): Promise<void> {
  const replies: RecordedReply[] = [];
  for (const plan of plans(c)) {
    replies.push(summarize(`${plan.category}:refusal`, await send(c, plan.token, plan.path, plan.refusal).catch(() => null)));
    replies.push(summarize(`${plan.category}:control`, await send(c, plan.token, plan.path, plan.control).catch(() => null)));
  }
  const list = `/v1/streams/${c.stream}/records`;
  replies.push(summarize("field-denial:refusal", await send(c, c.clientToken, list, { fields: c.deniedField }).catch(() => null)));
  replies.push(summarize("field-denial:control", await send(c, c.clientToken, list, { fields: c.grantedField }).catch(() => null)));
  const probe = await c.http(`${c.base}/pdpp/operator/lookup-trace`, { headers: { authorization: `Bearer ${c.operatorToken}` } }).catch(() => null);
  const record: RecordedReplies = { trace: probe?.status === 200 ? "on" : "off", replies };
  writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
}
