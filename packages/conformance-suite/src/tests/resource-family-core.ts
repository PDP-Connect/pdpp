// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The duty sentences of Core Section 9 "Resource Server conformance" (2579-2612), split at
// sentence ends. A case record cites one sentence and its Core line. The record test
// checks every sentence against the locked text.

export interface CoreItem {
  readonly line: number;
  readonly sentences: readonly string[];
}

export const RS_ITEMS: Readonly<Record<number, CoreItem>> = {
  1: {
    line: 2579,
    sentences: [
      "Implements the query endpoints defined in Section 8: list streams, get stream metadata, list records, get a single record, get a blob, delete a record (owner-authenticated).",
    ],
  },
  2: {
    line: 2580,
    sentences: [
      "Enforces grant constraints on every client request: stream membership, explicit instance handles, frozen `time_constraint`, `fields` allowlist, `required_fields`, frozen `sort_field`, and `resources` filter.",
      "Authorizes each disclosure under one grant and never combines the constraints of different grants.",
      "Uses Section 4's canonical key representation, never percent-decodes JSON key values, and decodes an HTTP path key exactly once before comparison.",
    ],
  },
  3: {
    line: 2581,
    sentences: [
      "In a separated deployment, resolves access tokens through authenticated RFC 7662 introspection, enforces only from that response, and makes no second AS lookup while handling the request.",
      "A co-located deployment may use a local equivalent.",
      "Caches positive results for no more than 60 seconds and never past `exp` when present.",
    ],
  },
  4: {
    line: 2582,
    sentences: [
      "Distinguishes owner tokens from client tokens via `pdpp_token_kind`, and authorizes Core operations only for those two kinds, each under its own rules.",
    ],
  },
  5: {
    line: 2583,
    sentences: [
      "For owner tokens, computes the effective filter as the permitted owner request filter alone (there is no grant filter).",
      "For client tokens in v0.1, rejects request-time predicate filters and enforces the frozen grant constraints.",
    ],
  },
  6: {
    line: 2584,
    sentences: [
      "Returns structured errors as defined in Section 8 (unified error table).",
    ],
  },
  7: {
    line: 2585,
    sentences: [
      "Supports incremental sync via `changes_since` on every stream, starting from `beginning`, with tombstone entries and HTTP 410 with error code `cursor_expired` on cursor expiry.",
      "Returns every record not visible at h0 and visible at h1, and omits a record visible at both horizons whose projection did not change, unless the previous session withheld it, or redacted a reference in it, after a deletion.",
      "The projection is the grant-authorized projection for a client token, and the session's effective `fields` or resolved `view` projection for an owner token.",
    ],
  },
  8: {
    line: 2586,
    sentences: [
      "Returns `next_changes_since` on the terminal page of every `changes_since` response and on no other page.",
    ],
  },
  9: {
    line: 2587,
    sentences: [
      "Rejects client-token exact and range `filter[...]` parameters with 400 `invalid_request` before consulting current declaration metadata; owner-token current-capability reads MAY retain declared filter behavior.",
    ],
  },
  10: {
    line: 2589,
    sentences: [
      "Rejects unknown query parameters and unsupported query shapes with 400 instead of silently ignoring them.",
    ],
  },
  11: {
    line: 2590,
    sentences: [
      "Implements [API versioning](#api-versioning): supports the exact `0.1` contract, selects it for an absent header, rejects malformed or unsupported values without fallback, reports the selected contract in responses, and publishes the matching default in protected resource metadata.",
      "Binds cursors and synchronization tokens to the selected contract and preserves all grant and profile enforcement independently of it.",
    ],
  },
  12: {
    line: 2591,
    sentences: [
      "Scopes owner token access to a single subject's data store; derives `subject_id` from introspection response.",
      "Never discloses the introspection `subject_id` to a client.",
    ],
  },
  13: {
    line: 2592,
    sentences: [
      "SHOULD support owner-authenticated access to the `/v1/streams/{stream}/records` query endpoints without a client grant, allowing the data subject to export their own data directly (self-export).",
    ],
  },
  14: {
    line: 2593,
    sentences: [
      "For owner-token stream-metadata reads, returns the full current stream metadata within the owner's subject/source/connection scope, including current query, view, and relationship capabilities.",
    ],
  },
  15: {
    line: 2594,
    sentences: [
      "For client-token stream-metadata reads, returns only a projection derived from the resolved authorization context: the granted stream and its explicitly granted fields, and immutable/frozen grant facts.",
      "MUST NOT include current view, relationship, filter, expansion, or aggregation capability unless that capability is explicitly part of a future frozen grant vocabulary, and MUST NOT surface a source-declaration change made after grant issuance.",
    ],
  },
  16: {
    line: 2595,
    sentences: [
      "Publishes RFC 9728 protected resource metadata at the location RFC 9728 Section 3 derives from its resource identifier, carrying `resource`, the four required `pdpp_`-prefixed members defined in Section 8, and `authorization_servers` when its issuer set is enumerable.",
      "Also carries `pdpp_freshness_granularity_seconds` when it attaches `freshness` to client-token responses.",
      "Returns a `WWW-Authenticate: Bearer` challenge on 401 per RFC 6750 Section 3, carrying the RFC 9728 `resource_metadata` parameter.",
    ],
  },
  17: {
    line: 2596,
    sentences: [
      "Does not interpret an unrecognized stream semantic as `append_only` or `mutable_state`, or an unrecognized grant `source.kind` as a known provenance class.",
    ],
  },
  18: {
    line: 2597,
    sentences: [
      "Serves a blob only when a record the requesting token may currently read, including its field projection, references it.",
      "Otherwise returns 404 `blob_not_found`.",
      "Gives a redirect's signed URL an expiry no later than the positive-status cache expiry, or, when no result was cached, 60 seconds after the RS sent the introspection request that validated the token.",
      "The expiry is also no later than the token or grant expiration when present.",
      "A delayed response never restarts this deadline.",
    ],
  },
  19: {
    line: 2598,
    sentences: [
      "Returns 401 with `WWW-Authenticate: Bearer error=\"invalid_token\"` for every inactive access token.",
      "Uses the structured code `grant_expired` or `grant_revoked` only when authenticated context establishes that cause, otherwise `authentication_error`.",
    ],
  },
  20: {
    line: 2599,
    sentences: [
      "Emits a tombstone for each record visible at the previous horizon and not visible at the new one, and for no other record.",
      "Retains the state needed to determine visibility at every unexpired horizon, and otherwise fails the session with 410 `cursor_expired`.",
      "Uses the exact client tombstone shape for client tokens.",
      "For owner tokens, adds `removal`, and `deleted_at` and `emitted_at` only for a deletion.",
    ],
  },
  21: {
    line: 2600,
    sentences: [
      "Binds each page cursor and `changes_since` token to its grant, or owner subject and scope, and to its query context, and rejects a mismatch as `invalid_cursor`.",
      "Orders a `changes_since` session by `instance_id` and then canonical key string, does not serve a record deleted after the session's first page, and rejects `expand[]` and `expand_limit[...]` on `changes_since`.",
      "Issues tokens and page cursors that reveal no readable position, time, or field value, and whose equality or ordering signals no change outside the grant or owner scope.",
    ],
  },
  22: {
    line: 2601,
    sentences: [
      "Compares time values and bounds by the grant's frozen `time_constraint.type`, never a current declaration, as calendar dates or exact instants, without a host, viewer, or owner time zone.",
      "Validates values itself under RFC 3339, including its leap-second rule.",
      "Excludes a record whose value is absent, null, or invalid from every read surface.",
      "Applies the same rules to owner-token range filters on `date` and `date-time` fields, using the declared format.",
    ],
  },
  23: {
    line: 2602,
    sentences: [
      "Puts `instance_id` on every record and tombstone it serves: the grant's handle for a client token, and the owner's handle for an owner token.",
      "Serves each `resource_ref` in the resolved or redacted form according to the token-kind, source, and sync-horizon rules in Section 4.",
      "In the next session, returns each referring record that the previous session served with a reference redacted after a target deletion, as Section 4 requires.",
      "Identifies records within a stream by instance and canonical key in sync, removals, cursors, and single-record reads.",
      "Requires `instance_id` on a single-record read or record delete when the query context covers more than one instance of the stream, and on every blob fetch.",
      "Rejects a missing one with 400 `invalid_request`.",
    ],
  },
  24: {
    line: 2603,
    sentences: [
      "In a separated deployment, resolves every handle through `pdpp_instance_bindings`.",
      "Fails a client request with 403 `grant_invalid` when a handle the request needs has no binding or names no stored instance.",
      "Treats an owner instance without a binding as outside the owner scope.",
    ],
  },
  25: {
    line: 2604,
    sentences: [
      "When it attaches `freshness`, lists exactly one entry for each instance that the query context authorizes for the stream, whatever the page contains.",
      "Computes `last_success_at` over the full authorized scope of the query, counts only successful operations as Section 8 defines them, and reports null when it cannot establish relevance safely.",
      "In a client-token response, carries no failure time, truncates each value to its declared granularity of at least 3600 seconds, and reports no value before its interval ends.",
      "Takes a snapshot of the array on the first page of a `changes_since` session and repeats that exact snapshot on every later page.",
      "Reports no staleness verdict.",
    ],
  },
  26: {
    line: 2605,
    sentences: [
      "Builds disclosed `data` only from the top-level members the grant and the request-time field selection permit, with no nulls or fabricated values for withheld members.",
      "Refuses a read it cannot serve that way with 403 `disclosure_unavailable`.",
    ],
  },
  27: {
    line: 2606,
    sentences: [
      "Enforces the resolved grant independently of provider action permission, as [Existing permissions and action results](#existing-permissions) defines.",
      "Never treats a data grant as action permission or lets a broad read scope widen a grant, and discloses existing data in an action response only under the applicable data grant.",
    ],
  },
  28: {
    line: 2607,
    sentences: [
      "Delivers an `evidence` item only when it implements the item's type, the proof is valid over the served values and authenticates the attester, the item's record binding verifies for the caller, and the item does not widen the disclosure.",
      "Decides per record whether to deliver an item only when that decision is independent of hidden data.",
      "Adds no member to an item, delivers no item with an unresolved local reference, never passes an unchecked item through, and marks no item as verified or unverified.",
      "Sends no evidence on a tombstone, and does not return a record in a `changes_since` session only because its evidence changed.",
      "Delivers evidence on owner-token reads only for types whose profile supports them.",
    ],
  },
  29: {
    line: 2608,
    sentences: [
      "Never treats `processing_permissions` or a processing credential as read authority.",
      "Its operator does not use owner data it holds in the RS role for AI training, except under a training grant issued to it as a client.",
    ],
  },
  30: {
    line: 2609,
    sentences: [
      "Validates each StreamGrant's explicit `required_fields` and its containment in `fields` before disclosure.",
      "Rejects missing or malformed context with 403 `grant_invalid`.",
      "Applies the frozen floor to every client record-data projection and its evidence without declaration lookup.",
      "Preserves tombstone shape and existing sync eligibility rules.",
    ],
  },
  31: {
    line: 2610,
    sentences: [
      "For a client request whose explicit `fields` contains both granted and ungranted names, returns 403 `field_not_granted` and no records.",
      "The error names only the ungranted names.",
    ],
  },
  32: {
    line: 2611,
    sentences: [
      "Given the same request and grant, returns the same status, headers, and body, apart from `request_id`, `Request-Id`, and `Date`, when the same well-formed outside-grant name exists in the current schema and when it is invented.",
      "It performs no source-schema or record-data lookup before rejection.",
    ],
  },
  33: {
    line: 2612,
    sentences: [
      "For a client list read whose grant omits the declared date `cursor_field`, uses descending `(instance_id, canonical key)` order by default, even when date order differs.",
      "When the grant includes the field, it uses the frozen `sort_field`.",
    ],
  },
};
