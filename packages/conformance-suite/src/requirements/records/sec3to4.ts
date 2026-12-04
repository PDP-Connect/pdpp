import type { RequirementRecord } from "../catalog.ts";

// Core lines 147–604 (Sections 3 and 4). `text` is the verbatim Core sentence or list item;
// a sentence with several duties gives one record per duty (suffixes a, b, c).
export const SEC3TO4_RECORDS: readonly RequirementRecord[] = [
  {
    "coreLine": 227,
    "evidenceMethod": "exchange",
    "id": "3.0-3",
    "level": "may",
    "role": "resource-server",
    "text": "A personal server MAY disclose owner-held data under the fresh downstream grant; it does not pass the platform grant or a downstream PDPP token to the other relationship.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 227,
      "condition": "under the fresh downstream grant"
    }
  },
  {
    "coreLine": 231,
    "evidenceMethod": "exchange",
    "id": "3.0-1",
    "level": "must",
    "role": "resource-server",
    "text": "Only live passthrough is bounded by the upstream grant: when the personal server does not hold a copy and reads from the platform to fulfill a downstream request, it MUST stay within the upstream grant.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 231,
      "condition": "when the personal server does not hold a copy and reads from the platform to fulfill a downstream request"
    }
  },
  {
    "coreLine": 233,
    "evidenceMethod": "exchange",
    "id": "3.0-2a",
    "level": "must-not",
    "role": "client",
    "text": "Token transfer is prohibited. A recipient MUST NOT transfer its token or let an ungranted party exercise it.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 233,
    "evidenceMethod": "exchange",
    "id": "3.0-2b",
    "level": "must-not",
    "role": "client",
    "text": "Token transfer is prohibited. A recipient MUST NOT transfer its token or let an ungranted party exercise it.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 274,
    "evidenceMethod": "isolated-control",
    "id": "4.2-1a",
    "level": "must",
    "role": "resource-server",
    "text": "The resource server MUST leave the stored record, including its `emitted_at`, unchanged, and MUST NOT create a version or a change-history event.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 274,
      "condition": "a record with the same canonical key is already stored"
    }
  },
  {
    "coreLine": 274,
    "evidenceMethod": "isolated-control",
    "id": "4.2-1b",
    "level": "must-not",
    "role": "resource-server",
    "text": "The resource server MUST leave the stored record, including its `emitted_at`, unchanged, and MUST NOT create a version or a change-history event.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 274,
      "condition": "a record with the same canonical key is already stored"
    }
  },
  {
    "coreLine": 274,
    "evidenceMethod": "isolated-control",
    "id": "4.2-2a",
    "level": "must",
    "role": "resource-server",
    "text": "Differing `data` is a conflict: a profile-defined ingest or write interface that receives one MUST report the conflict to the producer and SHOULD make it visible to the owner.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 274,
      "condition": "Differing `data`"
    }
  },
  {
    "coreLine": 274,
    "evidenceMethod": "isolated-control",
    "id": "4.2-2b",
    "level": "should",
    "role": "resource-server",
    "text": "Differing `data` is a conflict: a profile-defined ingest or write interface that receives one MUST report the conflict to the producer and SHOULD make it visible to the owner.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 274,
      "condition": "Differing `data`"
    }
  },
  {
    "coreLine": 278,
    "evidenceMethod": "exchange",
    "id": "4.2-3",
    "level": "must",
    "role": "authorization-server",
    "text": "An authorization server MUST reject a declaration containing an unrecognized `streams[].semantics` value.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 278,
      "condition": "a declaration containing an unrecognized `streams[].semantics` value"
    }
  },
  {
    "coreLine": 278,
    "evidenceMethod": "exchange",
    "id": "4.2-4",
    "level": "must-not",
    "role": "resource-server",
    "text": "A resource server MUST NOT interpret an unrecognized stream semantic as `append_only` or `mutable_state`.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 278,
      "condition": "an unrecognized stream semantic"
    }
  },
  {
    "coreLine": 282,
    "evidenceMethod": "exchange",
    "id": "4.3-1",
    "level": "must",
    "role": "resource-server",
    "text": "For a client-token read, the RS MUST include those fields whenever it returns that record's `data` and the stored record version has a value for them.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 282,
      "condition": "For a client-token read"
    }
  },
  {
    "coreLine": 284,
    "evidenceMethod": "exchange",
    "id": "4.3-2",
    "level": "must",
    "role": "resource-server",
    "text": "The RS MUST construct disclosed `data` from only the top-level members permitted by the grant and the request-time field selection.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 284,
    "evidenceMethod": "exchange",
    "id": "4.3-3",
    "level": "must-not",
    "role": "resource-server",
    "text": "The RS MUST NOT insert nulls or fabricated values for withheld members.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 284,
    "evidenceMethod": "exchange",
    "id": "4.3-4",
    "level": "must-not",
    "role": "client",
    "text": "A client MUST NOT validate a projected `data` object as though it were the full stream record.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 286,
    "evidenceMethod": "exchange",
    "id": "4.3-5",
    "level": "must",
    "role": "authorization-server",
    "text": "The AS MUST disclose this fact during owner review.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 286,
      "condition": "during owner review"
    }
  },
  {
    "coreLine": 286,
    "evidenceMethod": "exchange",
    "id": "4.3-6a",
    "level": "must",
    "role": "authorization-server",
    "text": "If envelope disclosure is unacceptable, the AS MUST omit an optional stream or refuse issuance for a required stream.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 286,
      "condition": "If envelope disclosure is unacceptable"
    }
  },
  {
    "coreLine": 286,
    "evidenceMethod": "exchange",
    "id": "4.3-6b",
    "level": "must",
    "role": "authorization-server",
    "text": "If envelope disclosure is unacceptable, the AS MUST omit an optional stream or refuse issuance for a required stream.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 286,
      "condition": "If envelope disclosure is unacceptable"
    }
  },
  {
    "coreLine": 288,
    "evidenceMethod": "exchange",
    "id": "4.3-7",
    "level": "must",
    "role": "resource-server",
    "text": "An RS unable to serve a requested projection without changing the meaning of the disclosed data MUST refuse that read with HTTP 403 `disclosure_unavailable`.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 288,
      "condition": "unable to serve a requested projection without changing the meaning of the disclosed data"
    }
  },
  {
    "coreLine": 288,
    "evidenceMethod": "exchange",
    "id": "4.3-8",
    "level": "must-not",
    "role": "resource-server",
    "text": "It MUST NOT repair the projection by disclosing unauthorized fields.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 288,
      "condition": "unable to serve a requested projection without changing the meaning of the disclosed data"
    }
  },
  {
    "coreLine": 294,
    "evidenceMethod": "exchange",
    "id": "4.4-1",
    "level": "must-not",
    "role": "resource-server",
    "text": "A `next_changes_since` token MUST NOT reveal a readable position or time.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 294,
    "evidenceMethod": "exchange",
    "id": "4.4-2",
    "level": "must-not",
    "role": "resource-server",
    "text": "Token equality or ordering MUST NOT signal a change that is not visible to the grant, or to the owner session's effective scope, including after a session that returns nothing.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 294,
    "evidenceMethod": "exchange",
    "id": "4.4-3",
    "level": "must-not",
    "role": "resource-server",
    "text": "A page cursor MUST NOT reveal a readable position, time, or field value either.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 313,
    "evidenceMethod": "exchange",
    "id": "4.4-4",
    "level": "must",
    "role": "resource-server",
    "text": "The resource server MUST emit a tombstone for each record visible at h0 and not visible at h1.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 313,
      "condition": "visible at h0 and not visible at h1"
    }
  },
  {
    "coreLine": 313,
    "evidenceMethod": "exchange",
    "id": "4.4-5",
    "level": "must-not",
    "role": "resource-server",
    "text": "It MUST NOT emit a tombstone for any other record.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 315,
    "evidenceMethod": "isolated-control",
    "id": "4.4-6",
    "level": "must",
    "role": "resource-server",
    "text": "The resource server MUST retain the state needed to determine visibility at every unexpired horizon.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 315,
    "evidenceMethod": "isolated-control",
    "id": "4.4-7",
    "level": "must",
    "role": "resource-server",
    "text": "If it cannot determine that state, it MUST fail the session with 410 `cursor_expired`.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 315,
      "condition": "If it cannot determine that state"
    }
  },
  {
    "coreLine": 317,
    "evidenceMethod": "exchange",
    "id": "4.4-8",
    "level": "must",
    "role": "client",
    "text": "A client MUST treat a tombstone for a record it does not hold as a no-op.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 317,
      "condition": "a record it does not hold"
    }
  },
  {
    "coreLine": 319,
    "evidenceMethod": "exchange",
    "id": "4.4-9",
    "level": "must",
    "role": "client",
    "text": "After a completed `changes_since=beginning` session, the client MUST replace its copy of the stream synchronized under that grant and query context with that session's result.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 319,
      "condition": "After a completed `changes_since=beginning` session"
    }
  },
  {
    "coreLine": 321,
    "evidenceMethod": "exchange",
    "id": "4.4-10",
    "level": "may",
    "role": "resource-server",
    "text": "Resource servers MAY expire historical change data after a retention period.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 321,
    "evidenceMethod": "exchange",
    "id": "4.4-11",
    "level": "must",
    "role": "resource-server",
    "text": "If a client's token has expired, the resource server MUST return HTTP 410 Gone with error code `cursor_expired`.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 321,
      "condition": "If a client's token has expired"
    }
  },
  {
    "coreLine": 321,
    "evidenceMethod": "exchange",
    "id": "4.4-12",
    "level": "must",
    "role": "client",
    "text": "The client MUST start again from `beginning`.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 321,
      "condition": "If a client's token has expired"
    }
  },
  {
    "coreLine": 323,
    "evidenceMethod": "exchange",
    "id": "4.4-13",
    "level": "must-not",
    "role": "client",
    "text": "A client MUST NOT use a `next_cursor` value as a `changes_since` parameter; they are different token spaces and will produce a protocol error if confused.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 323,
    "evidenceMethod": "exchange",
    "id": "4.4-14",
    "level": "must",
    "role": "resource-server",
    "text": "The terminal page of a `changes_since` result MUST include a `next_changes_since` field.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 323,
      "condition": "The terminal page of a `changes_since` result"
    }
  },
  {
    "coreLine": 323,
    "evidenceMethod": "exchange",
    "id": "4.4-15",
    "level": "must-not",
    "role": "resource-server",
    "text": "A non-terminal page MUST NOT include it, because the resource server never issues a token for pages it has not delivered.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 323,
      "condition": "A non-terminal page"
    }
  },
  {
    "coreLine": 398,
    "evidenceMethod": "passive",
    "id": "4.6-1a",
    "level": "must",
    "role": "collection-runtime",
    "text": "For `op: delete`, `data` MUST contain every primary-key field, matching `key`; other schema-required fields MAY be absent.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 398,
      "condition": "For `op: delete`"
    }
  },
  {
    "coreLine": 398,
    "evidenceMethod": "passive",
    "id": "4.6-1b",
    "level": "may",
    "role": "collection-runtime",
    "text": "For `op: delete`, `data` MUST contain every primary-key field, matching `key`; other schema-required fields MAY be absent.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 398,
      "condition": "For `op: delete`"
    }
  },
  {
    "coreLine": 402,
    "evidenceMethod": "passive",
    "id": "4.6-2",
    "level": "must",
    "role": "collection-runtime",
    "text": "Each primary-key component MUST be serialized as a string in the canonical encoding.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 402,
    "evidenceMethod": "passive",
    "id": "4.6-3",
    "level": "must",
    "role": "source-declaration",
    "text": "Each primary-key field's schema type MUST be exactly `string`: not a type array such as `[\"string\",\"null\"]`, and not any other type.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 402,
    "evidenceMethod": "passive",
    "id": "4.6-4",
    "level": "must",
    "role": "source-declaration",
    "text": "The stream schema MUST list the field in `required`.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 402,
    "evidenceMethod": "passive",
    "id": "4.6-5a",
    "level": "must",
    "role": "collection-runtime",
    "text": "Its value MUST be a non-empty string, used exactly as stored, with no Unicode or case normalization.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 402,
    "evidenceMethod": "isolated-control",
    "id": "4.6-5b",
    "level": "must",
    "role": "resource-server",
    "text": "Its value MUST be a non-empty string, used exactly as stored, with no Unicode or case normalization.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 402,
    "evidenceMethod": "isolated-control",
    "id": "4.6-6",
    "level": "must",
    "role": "resource-server",
    "text": "A resource server or profile-defined write interface MUST reject a record whose primary-key field value is not a non-empty string.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 402,
      "condition": "a record whose primary-key field value is not a non-empty string"
    }
  },
  {
    "coreLine": 402,
    "evidenceMethod": "isolated-control",
    "id": "4.6-7a",
    "level": "must-not",
    "role": "authorization-server",
    "text": "Within JSON, `resources[]` entries and response record `id` values carry the canonical key string without percent-encoding, and the AS and RS MUST NOT percent-decode them.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 402,
    "evidenceMethod": "isolated-control",
    "id": "4.6-7b",
    "level": "must-not",
    "role": "resource-server",
    "text": "Within JSON, `resources[]` entries and response record `id` values carry the canonical key string without percent-encoding, and the AS and RS MUST NOT percent-decode them.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 402,
    "evidenceMethod": "isolated-control",
    "id": "4.6-8",
    "level": "must",
    "role": "authorization-server",
    "text": "The AS MUST reject a `resources[]` entry that is not in canonical form.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 402,
      "condition": "a `resources[]` entry that is not in canonical form"
    }
  },
  {
    "coreLine": 404,
    "evidenceMethod": "passive",
    "id": "4.6-9a",
    "level": "must",
    "role": "collection-runtime",
    "text": "Record identity: For any record, the values of the `data` fields named by the stream's `primary_key` MUST equal the values in the `key` envelope field, as strings and in order.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 404,
    "evidenceMethod": "isolated-control",
    "id": "4.6-9b",
    "level": "must",
    "role": "resource-server",
    "text": "A resource server or profile-defined write interface MUST reject a record before storage when they differ.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 404,
      "condition": "when they differ"
    }
  },
  {
    "coreLine": 408,
    "evidenceMethod": "exchange",
    "id": "4.6-10",
    "level": "must-not",
    "role": "resource-server",
    "text": "A client-token response MUST NOT include `emitted_at`; an owner-token response includes it.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 408,
      "condition": "A client-token response"
    }
  },
  {
    "coreLine": 408,
    "evidenceMethod": "exchange",
    "id": "4.6-11",
    "level": "must",
    "role": "client",
    "text": "A client MUST identify a record within a stream by its `instance_id` and `id` together.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 412,
    "evidenceMethod": "passive",
    "id": "4.6-14",
    "level": "may",
    "role": "profile-publisher",
    "text": "For `mutable_state` streams, a profile MAY define partial-update instructions, distinct from RECORD snapshots, that name the fields they set or remove and leave all other stored fields unchanged.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 412,
      "condition": "For `mutable_state` streams"
    }
  },
  {
    "coreLine": 412,
    "evidenceMethod": "isolated-control",
    "id": "4.6-12",
    "level": "must",
    "role": "resource-server",
    "text": "Applying an instruction MUST atomically produce a record that satisfies the stream schema and the record identity rule above.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 412,
      "condition": "Applying an instruction"
    }
  },
  {
    "coreLine": 412,
    "evidenceMethod": "passive",
    "id": "4.6-13",
    "level": "must-not",
    "role": "profile-publisher",
    "text": "A profile MUST NOT use a partial-update instruction to modify an existing `append_only` record.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 416,
    "evidenceMethod": "exchange",
    "id": "4.7-1",
    "level": "may",
    "role": "resource-server",
    "text": "A record that the resource server serves (Section 8) MAY carry an `evidence` member.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 423,
    "evidenceMethod": "exchange",
    "id": "4.7-2",
    "level": "must-not",
    "role": "resource-server",
    "text": "MUST NOT be an absolute URI.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 424,
    "evidenceMethod": "exchange",
    "id": "4.7-3",
    "level": "must",
    "role": "resource-server",
    "text": "The proof MUST cover `refs`.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 427,
    "evidenceMethod": "exchange",
    "id": "4.7-4",
    "level": "must-not",
    "role": "resource-server",
    "text": "A resource server MUST NOT add a member to an item.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 437,
    "evidenceMethod": "passive",
    "id": "4.7-5",
    "level": "must",
    "role": "profile-publisher",
    "text": "Record binding. The verification procedure that a profile defines MUST bind the claim to the record context as served to this caller.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 441,
    "evidenceMethod": "passive",
    "id": "4.7-6",
    "level": "must",
    "role": "profile-publisher",
    "text": "The verification procedure MUST distinguish owner-token and client-token contexts.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 441,
    "evidenceMethod": "passive",
    "id": "4.7-7",
    "level": "must",
    "role": "profile-publisher",
    "text": "It MUST authenticate each identifier together with its namespace.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 443,
    "evidenceMethod": "passive",
    "id": "4.7-32",
    "level": "may",
    "role": "profile-publisher",
    "text": "A binding MAY be composed.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 443,
    "evidenceMethod": "isolated-control",
    "id": "4.7-8a",
    "level": "must",
    "role": "resource-server",
    "text": "The mapping item's `refs` MUST name the attester's item, and its proof MUST authenticate the complete referenced item and the attester's record identifier.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 443,
    "evidenceMethod": "isolated-control",
    "id": "4.7-8b",
    "level": "must",
    "role": "resource-server",
    "text": "The mapping item's `refs` MUST name the attester's item, and its proof MUST authenticate the complete referenced item and the attester's record identifier.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 443,
    "evidenceMethod": "isolated-control",
    "id": "4.7-9",
    "level": "must-not",
    "role": "client",
    "text": "If a client cannot verify a binding, directly or through a composed chain, the item attests only detached field values, and the client MUST NOT infer from it where the record came from.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 443,
      "condition": "If a client cannot verify a binding"
    }
  },
  {
    "coreLine": 445,
    "evidenceMethod": "exchange",
    "id": "4.7-10",
    "level": "must-not",
    "role": "client",
    "text": "Core defines no member that states that an item is verified, and a client MUST NOT treat delivery as verification.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 445,
    "evidenceMethod": "exchange",
    "id": "4.7-33",
    "level": "may",
    "role": "client",
    "text": "A client's own policy MAY reject or quarantine a record when evidence it requires is absent or invalid.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 445,
      "condition": "when evidence it requires is absent or invalid"
    }
  },
  {
    "coreLine": 447,
    "evidenceMethod": "exchange",
    "id": "4.7-11",
    "level": "must-not",
    "role": "resource-server",
    "text": "References. A resource server MUST NOT deliver an item whose local `refs` entries do not all name items delivered in the same array.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 447,
    "evidenceMethod": "exchange",
    "id": "4.7-12",
    "level": "must-not",
    "role": "client",
    "text": "A client MUST NOT retrieve the URI unless the profile defines retrieval, access control, and integrity binding for it.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 447,
      "condition": "unless the profile defines retrieval, access control, and integrity binding for it"
    }
  },
  {
    "coreLine": 449,
    "evidenceMethod": "exchange",
    "id": "4.7-13",
    "level": "must",
    "role": "resource-server",
    "text": "The RS MUST include R in every client record projection.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 449,
      "condition": "For a client token"
    }
  },
  {
    "coreLine": 449,
    "evidenceMethod": "exchange",
    "id": "4.7-14a",
    "level": "must",
    "role": "resource-server",
    "text": "For an explicit request field set Q, the RS MUST validate request syntax, resolve the active grant, and authorize the stream before comparing Q with G.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 449,
      "condition": "For an explicit request field set Q"
    }
  },
  {
    "coreLine": 449,
    "evidenceMethod": "exchange",
    "id": "4.7-14b",
    "level": "must",
    "role": "resource-server",
    "text": "For an explicit request field set Q, the RS MUST validate request syntax, resolve the active grant, and authorize the stream before comparing Q with G.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 449,
      "condition": "For an explicit request field set Q"
    }
  },
  {
    "coreLine": 449,
    "evidenceMethod": "exchange",
    "id": "4.7-14c",
    "level": "must",
    "role": "resource-server",
    "text": "For an explicit request field set Q, the RS MUST validate request syntax, resolve the active grant, and authorize the stream before comparing Q with G.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 449,
      "condition": "For an explicit request field set Q"
    }
  },
  {
    "coreLine": 449,
    "evidenceMethod": "exchange",
    "id": "4.7-15",
    "level": "must",
    "role": "resource-server",
    "text": "If Q is not a subset of G, the RS MUST reject the whole read with HTTP 403 `field_not_granted` before any source-schema or record-data lookup.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 449,
      "condition": "If Q is not a subset of G"
    }
  },
  {
    "coreLine": 449,
    "evidenceMethod": "exchange",
    "id": "4.7-16",
    "level": "must",
    "role": "resource-server",
    "text": "It MUST return no records.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 449,
      "condition": "If Q is not a subset of G"
    }
  },
  {
    "coreLine": 449,
    "evidenceMethod": "exchange",
    "id": "4.7-17a",
    "level": "must",
    "role": "resource-server",
    "text": "The error's `param` MUST be `fields`, and its message MUST name exactly the field names in Q that are absent from G.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 449,
      "condition": "If Q is not a subset of G"
    }
  },
  {
    "coreLine": 449,
    "evidenceMethod": "exchange",
    "id": "4.7-17b",
    "level": "must",
    "role": "resource-server",
    "text": "The error's `param` MUST be `fields`, and its message MUST name exactly the field names in Q that are absent from G.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 449,
      "condition": "If Q is not a subset of G"
    }
  },
  {
    "coreLine": 449,
    "evidenceMethod": "exchange",
    "id": "4.7-18",
    "level": "must",
    "role": "resource-server",
    "text": "For the same well-formed request and grant, the response MUST be identical whether one of those names exists in the current source schema or not.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 449,
      "condition": "For the same well-formed request and grant"
    }
  },
  {
    "coreLine": 449,
    "evidenceMethod": "exchange",
    "id": "4.7-19",
    "level": "must",
    "role": "resource-server",
    "text": "The RS MUST apply this projection to record `data` and evidence.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 451,
    "evidenceMethod": "exchange",
    "id": "4.7-20",
    "level": "must-not",
    "role": "resource-server",
    "text": "For a client-token read, the RS MUST NOT add a field outside the granted field set.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 451,
      "condition": "For a client-token read"
    }
  },
  {
    "coreLine": 451,
    "evidenceMethod": "exchange",
    "id": "4.7-21",
    "level": "must-not",
    "role": "resource-server",
    "text": "The RS MUST NOT fabricate its value.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 451,
      "condition": "A required field that has no value in the stored record version"
    }
  },
  {
    "coreLine": 453,
    "evidenceMethod": "exchange",
    "id": "4.7-22",
    "level": "must",
    "role": "resource-server",
    "text": "The RS MUST continue to determine client-token eligibility using the grant-authorized projection defined in [Incremental sync](#incremental-sync).",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 453,
    "evidenceMethod": "exchange",
    "id": "4.7-23",
    "level": "must",
    "role": "resource-server",
    "text": "The RS MUST preserve the grant and request-field bindings of page cursors and sync tokens.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 455,
    "evidenceMethod": "isolated-control",
    "id": "4.7-24",
    "level": "must-not",
    "role": "resource-server",
    "text": "No widening. Evidence MUST NOT reveal anything outside the effective projection.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 455,
    "evidenceMethod": "isolated-control",
    "id": "4.7-25",
    "level": "must-not",
    "role": "resource-server",
    "text": "It MUST NOT reveal a value, field name, or subject identifier other than one already disclosed to this caller.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 455,
    "evidenceMethod": "isolated-control",
    "id": "4.7-26",
    "level": "must-not",
    "role": "resource-server",
    "text": "It MUST NOT reveal any fact about hidden data, such as whether a hidden value changed or how many hidden fields or records exist.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 457,
    "evidenceMethod": "exchange",
    "id": "4.7-27",
    "level": "may",
    "role": "resource-server",
    "text": "A resource server MAY decide per record whether to deliver an item only when that decision is independent of hidden data.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 457,
      "condition": "only when that decision is independent of hidden data"
    }
  },
  {
    "coreLine": 459,
    "evidenceMethod": "exchange",
    "id": "4.7-28",
    "level": "must-not",
    "role": "resource-server",
    "text": "Delivery. A resource server MUST NOT deliver an evidence item unless all of these conditions are true:",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 461,
    "evidenceMethod": "isolated-control",
    "id": "4.7-28.1",
    "leadInLine": 459,
    "level": "must-not",
    "role": "resource-server",
    "text": "The resource server implements the item's type, including the verification and disclosure rules of its profile.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 462,
    "evidenceMethod": "passive",
    "id": "4.7-34",
    "level": "must",
    "role": "profile-publisher",
    "text": "A profile's verification procedure MUST authenticate all of these, and clients MUST check them.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 462,
    "evidenceMethod": "isolated-control",
    "id": "4.7-35",
    "level": "must",
    "role": "client",
    "text": "A profile's verification procedure MUST authenticate all of these, and clients MUST check them.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 462,
    "evidenceMethod": "isolated-control",
    "id": "4.7-28.2a",
    "leadInLine": 459,
    "level": "must-not",
    "role": "resource-server",
    "text": "The resource server has checked that the proof is valid over the served values of the covered fields, in the canonical form that the profile defines.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 462,
    "evidenceMethod": "isolated-control",
    "id": "4.7-28.2b",
    "leadInLine": 459,
    "level": "must-not",
    "role": "resource-server",
    "text": "It has also checked that the proof authenticates the item's `type`, the `attester` identity and role, and each `covers` pointer together with the served value it names.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 463,
    "evidenceMethod": "isolated-control",
    "id": "4.7-28.3",
    "leadInLine": 459,
    "level": "must-not",
    "role": "resource-server",
    "text": "The item's record binding verifies for this caller, directly or through a composed chain.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 464,
    "evidenceMethod": "isolated-control",
    "id": "4.7-28.4",
    "leadInLine": 459,
    "level": "must-not",
    "role": "resource-server",
    "text": "The resource server has checked that the item satisfies the no-widening rule for this response.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 466,
    "evidenceMethod": "isolated-control",
    "id": "4.7-29a",
    "level": "must-not",
    "role": "resource-server",
    "text": "A resource server MUST NOT pass through an item that it cannot check, and MUST NOT mark an item as verified or unverified.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 466,
      "condition": "an item that it cannot check"
    }
  },
  {
    "coreLine": 466,
    "evidenceMethod": "isolated-control",
    "id": "4.7-29b",
    "level": "must-not",
    "role": "resource-server",
    "text": "A resource server MUST NOT pass through an item that it cannot check, and MUST NOT mark an item as verified or unverified.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 472,
    "evidenceMethod": "passive",
    "id": "4.7-30a",
    "leadInLine": 470,
    "level": "must",
    "role": "profile-publisher",
    "text": "the canonical form that its proof covers;",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 473,
    "evidenceMethod": "passive",
    "id": "4.7-30b",
    "leadInLine": 470,
    "level": "must",
    "role": "profile-publisher",
    "text": "how it meets the no-widening rule across reads, for example by reusing an item while the canonical covered values and the binding context are unchanged, and by replacing or omitting the item when validity, expiry, or revocation requires it;",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 474,
    "evidenceMethod": "passive",
    "id": "4.7-30c",
    "leadInLine": 470,
    "level": "must",
    "role": "profile-publisher",
    "text": "any structure shared across records, such as a signed tree head, and how that structure meets the no-widening rule;",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 475,
    "evidenceMethod": "passive",
    "id": "4.7-30d",
    "leadInLine": 470,
    "level": "must",
    "role": "profile-publisher",
    "text": "how it prevents clients from linking the same subject or record beyond what the served data already reveals;",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 476,
    "evidenceMethod": "passive",
    "id": "4.7-30e",
    "leadInLine": 470,
    "level": "must",
    "role": "profile-publisher",
    "text": "whether and how an item discloses raw inputs of a derived field without widening the disclosure;",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 477,
    "evidenceMethod": "passive",
    "id": "4.7-30f",
    "leadInLine": 470,
    "level": "must",
    "role": "profile-publisher",
    "text": "whether it can cover a `blob_ref` or `resource_ref` field, which the resource server rewrites at read time;",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 478,
    "evidenceMethod": "passive",
    "id": "4.7-30g",
    "leadInLine": 470,
    "level": "must",
    "role": "profile-publisher",
    "text": "its holder binding and validity semantics, such as expiry and revocation;",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 479,
    "evidenceMethod": "passive",
    "id": "4.7-30h",
    "leadInLine": 470,
    "level": "must",
    "role": "profile-publisher",
    "text": "whether it supports owner reads.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 481,
    "evidenceMethod": "exchange",
    "id": "4.7-31",
    "level": "must",
    "role": "client",
    "text": "Unknown types and roles. A client MUST ignore an item whose `type` it does not implement or whose `attester.role` it does not recognize.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 481,
      "condition": "whose `type` it does not implement or whose `attester.role` it does not recognize"
    }
  },
  {
    "coreLine": 513,
    "evidenceMethod": "passive",
    "id": "4.8-1",
    "level": "should",
    "role": "source-declaration",
    "text": "Connector authors SHOULD use these names when the platform provides them, rather than inventing platform-specific names.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 513,
      "condition": "when the platform provides them"
    }
  },
  {
    "coreLine": 566,
    "evidenceMethod": "exchange",
    "id": "4.10-1",
    "level": "must",
    "role": "resource-server",
    "text": "`mime_type` MUST be a valid IANA media type (see [IANA Media Types](https://www.iana.org/assignments/media-types/)).",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 589,
    "evidenceMethod": "exchange",
    "id": "4.11-1",
    "level": "must",
    "role": "resource-server",
    "text": "For a client token, the target MUST pass every constraint of the same grant for the target stream: instance, `resources`, time constraint, and field access to the target's key.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 589,
      "condition": "For a client token"
    }
  },
  {
    "coreLine": 589,
    "evidenceMethod": "exchange",
    "id": "4.11-2",
    "level": "must",
    "role": "resource-server",
    "text": "For an owner token, the target MUST fall within its subject, source, connection, and operation scope; no client grant is required or synthesized.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 589,
      "condition": "For an owner token"
    }
  },
  {
    "coreLine": 599,
    "evidenceMethod": "exchange",
    "id": "4.11-3a",
    "level": "must",
    "role": "client",
    "text": "A client MUST accept a redacted form wherever a `resource_ref` can appear, and MUST treat it as a reference that it cannot follow.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 599,
    "evidenceMethod": "exchange",
    "id": "4.11-3b",
    "level": "must",
    "role": "client",
    "text": "A client MUST accept a redacted form wherever a `resource_ref` can appear, and MUST treat it as a reference that it cannot follow.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 601,
    "evidenceMethod": "isolated-control",
    "id": "4.11-4",
    "level": "must",
    "role": "resource-server",
    "text": "The RS MUST evaluate each reference and its target at each horizon where the referring record is visible.",
    "trigger": {
      "kind": "unconditional"
    }
  },
  {
    "coreLine": 601,
    "evidenceMethod": "isolated-control",
    "id": "4.11-5",
    "level": "must",
    "role": "resource-server",
    "text": "It MUST return the referring record when this projection changes, even if the referring record's stored fields do not.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 601,
      "condition": "when this projection changes"
    }
  },
  {
    "coreLine": 601,
    "evidenceMethod": "isolated-control",
    "id": "4.11-6",
    "level": "must",
    "role": "resource-server",
    "text": "If a target is deleted after the first page, later pages MUST redact references to it.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 601,
      "condition": "If a target is deleted after the first page"
    }
  },
  {
    "coreLine": 601,
    "evidenceMethod": "isolated-control",
    "id": "4.11-7",
    "level": "must",
    "role": "resource-server",
    "text": "The RS MUST record each referring record that the session serves with a reference redacted for this reason.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 601,
      "condition": "with a reference redacted for this reason"
    }
  },
  {
    "coreLine": 601,
    "evidenceMethod": "isolated-control",
    "id": "4.11-8",
    "level": "must",
    "role": "resource-server",
    "text": "The next session under the same grant and query context MUST return each such record that is visible at its horizon, projected as of that horizon, even if its projection is the same at both horizons.",
    "trigger": {
      "kind": "core-condition",
      "coreLine": 601,
      "condition": "each such record that is visible at its horizon"
    }
  },
  {
    "coreLine": 601,
    "evidenceMethod": "isolated-control",
    "id": "4.11-9",
    "level": "must",
    "role": "resource-server",
    "text": "The RS MUST retain the target, dependency, and redaction history needed for this evaluation, or return 410 `cursor_expired`.",
    "trigger": {
      "kind": "unconditional"
    }
  }
];
