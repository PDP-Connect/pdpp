// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The places a client can read the state of its own pending authorization request (Core privacy of owner decisions), as
// the kit declares them with routes (`privacyStatusChannels.channels[].poll`). The suite reads each one before the
// owner's review, while it is pending and after the decision, as the client would: with the request URI and nothing of
// the owner's. A sample is the reply's status and body without its per-request reference members.

import type { KitRun } from "../kit/kit-config.ts";
import { baseValues, routeContext } from "../kit/kit-config.ts";
import { callRoute } from "../kit/route-template.ts";
import type { AuthorizationPrivacyStatusCapture, AuthorizationPrivacyStatusRead } from "./authorization.ts";

type Channel = NonNullable<KitRun["parameters"]["privacyStatusChannels"]>["channels"][number];

/** Members that name the single reply, so two replies that say the same thing compare equal. */
const PER_REPLY = new Set(["request_id", "trace_id"]);

function comparable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(comparable);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).filter(([name]) => !PER_REPLY.has(name)).map(([name, member]) => [name, comparable(member)]));
}

/** The request URI an address names, also when a sign-in page carries the review's address in `return_to`. */
function requestUriIn(address: string | null | undefined): string | undefined {
  const query = address ? URL.parse(address, "http://relative.invalid")?.searchParams : undefined;
  if (!query) return undefined;
  return query.get("request_uri") ?? requestUriIn(query.get("return_to"));
}

async function requestUriOf(read: AuthorizationPrivacyStatusRead): Promise<string | undefined> {
  const pushed: unknown = await read.receipt?.clone().json().catch(() => undefined);
  const uri = typeof pushed === "object" && pushed !== null ? (pushed as { request_uri?: unknown }).request_uri : undefined;
  return typeof uri === "string" ? uri : requestUriIn(read.pending.headers.get("location"));
}

export function statusChannelsFromKit(run: KitRun) {
  const channels = run.parameters.privacyStatusChannels?.channels.filter((channel) => channel.poll) ?? [];
  if (channels.length === 0) return undefined;
  /** What each channel's one registration returned for a request, and when it was last read. */
  const registered = new Map<string, Promise<Readonly<Record<string, unknown>> | null>>();
  const readAt = new Map<string, number>();
  const whilePending = new Map<string, readonly unknown[]>();

  const read = async (channel: Channel, requestUri: string): Promise<readonly unknown[] | null> => {
    const key = `${channel.name}\n${requestUri}`;
    const values = { ...baseValues(run), requestUri, requestHandle: requestUri.slice(requestUri.lastIndexOf(":") + 1) };
    let registration = registered.get(key);
    if (!registration) {
      registration = channel.register
        ? callRoute(channel.register, values, routeContext(run)).then(({ reply, returned }) => (reply.status >= 200 && reply.status < 300 ? returned : null))
        : Promise.resolve({});
      registered.set(key, registration);
    }
    const returned = await registration;
    if (!(returned && channel.poll)) return null;
    // A channel that limits how often it is read answers a quick second read with that limit, not with the state.
    const wait = (readAt.get(key) ?? 0) + (channel.minimumIntervalMs ?? 0) - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    const { reply } = await callRoute(channel.poll, { ...values, ...returned }, routeContext(run));
    readAt.set(key, Date.now());
    return [{ status: reply.status, body: comparable(reply.json ?? reply.text) }];
  };

  return {
    /** Read every channel while the review opened for this entry awaits the owner. */
    async readWhilePending(entry: string): Promise<void> {
      const requestUri = requestUriIn(entry);
      if (requestUri === undefined) return;
      for (const channel of channels) {
        // biome-ignore lint/performance/noAwaitInLoops: one channel at a time, so each keeps its own read interval.
        const samples = await read(channel, requestUri).catch(() => null);
        if (samples) whilePending.set(`${channel.name}\n${requestUri}`, samples);
      }
    },
    async observe(name: string, status: AuthorizationPrivacyStatusRead): Promise<AuthorizationPrivacyStatusCapture | null> {
      const channel = channels.find((entry) => entry.name === name);
      if (!channel) return null;
      const requestUri = await requestUriOf(status);
      if (requestUri === undefined) {
        // A request sent straight to the authorization endpoint (nothing pushed, a plain redirect back) gives the
        // client no handle to ask with, so this channel says the same nothing in every phase.
        if (status.receipt || status.pending.status < 300 || status.pending.status >= 400) return null;
        const nothing = [{ handle: "none" }];
        return { samples: nothing, ...(status.phase === "after-review" && { whileReviewPending: { phase: "review-pending" as const, samples: nothing } }) };
      }
      const samples = await read(channel, requestUri);
      if (!samples) return null;
      const during = status.phase === "after-review" ? whilePending.get(`${name}\n${requestUri}`) : undefined;
      return { samples, ...(during && { whileReviewPending: { phase: "review-pending" as const, samples: during } }) };
    },
  };
}
