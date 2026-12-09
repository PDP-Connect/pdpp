# Synthetic evidence profile revision 1

This profile is for disposable conformance fixtures. The type URNs are
`urn:pdpp:conformance:evidence:v1:client` and
`urn:pdpp:conformance:evidence:v1:owner`. The first supports client reads.
The second supports client and owner reads. Neither supports external refs,
shared proof state, raw hidden inputs or rewritten reference fields. Use only
fixture keys and discard them after the run. Proofs have no independent clock
or expiry. Replace them when any covered value or caller binding changes.

Keys are Ed25519 public keys in base64url SPKI form. Signatures use base64url.
Encode each ordered tuple below as UTF-8 JSON with no whitespace. Sort object
keys recursively. This profile's fixtures use ASCII keys. Role and type strings
and every array position are significant.

The audience tuple is
`[issuer, kind, source, subject, client-or-null, instance, stream, record-key]`.
Use namespaces from the authorized read, with `kind` equal to `client` or
`owner`. The source attester uses the same record-key string in its own
namespace. The audience is supplied separately to the evidence receiver and
verifier. It is never emitted as part of an item.

A source or collector item has an envelope id, a type, an attester, and
top-level string field pointers. An item can also have local refs. Its proof
contains `record` (the attester's record identifier), `key` (the published key
reference), `edition` (the attestation revision for these visible values),
`values` and `claims` (signatures), and an optional `note`. A note is admissible
only if it equals a covered string value. The independently published key
reference is `attester`. Sign these tuples:

- `["values", audience, covered-values]`
- `["claims", audience, id, type, attester, covers, refs-or-empty, key, record, edition, note-or-null, covered-values]`

A resource-server item has the same type and covers as the source item it
maps to, an independently published mapping key, a local id of `map-<source-id>`,
and one local ref naming the
source item. The attester role is `resource_server` and the id is `mapper`.
Let `mapping` be `[id, type, attester, covers, refs]`. Its proof contains
`record` and two signatures over these tuples:

- `["reference", audience, mapping, entire-referenced-item]`
- `["identifier", audience, mapping, record]`

Check both signatures and the referenced claim. Verify that the mapping
identifies the source attester's record and ties it to the authorized record.
Do not emit evidence that refers to an absent item or depends on hidden
fields. Repeat evidence byte-for-byte while covered data, edition, and
audience stay the same. Evidence is separate from record write and sync
eligibility.
