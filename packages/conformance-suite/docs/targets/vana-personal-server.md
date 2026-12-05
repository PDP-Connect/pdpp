# Vana Personal Server: what the case families can observe

Product: the Vana Personal Server, `vana-com/personal-server-ts`, pinned at
`9b19e89c348bc152927034217d26c89c975f10c2` (the integration owner's composed
tree; the pin lives in `scripts/vana-target.sh`). Its hooks come from PR #369
(`volod/conformance-vana-hooks`), folded in unchanged except for a compile
repair.

## Roles claimed

Resource server and authorization server, co-located on one origin. The server
runs its own AS (`/pdpp/v1/*`) and RS (`/v1/*`), so both are assessed.
Client-role records are out of scope: a Personal Server is not a Core client, so
the held-data family (`heldData`) is not supplied.

The operator's declaration file is also supplied as the `source-declaration`
artifact, so that actor's records are assessed against the document the server
was booted with. That is a statement about the declaration, not about server
behaviour.

## Boot needs no secret and no hosted service

`scripts/vana-target.sh up` checks the pinned commit out into a private detached
worktree, installs, builds, boots on `127.0.0.1`, and seeds. The master-key
signature and operator token are fixed throwaway values for that process; the
owner token is minted per boot. Nothing is read from outside the checkout.

## Per family: what the server supplies

Plan for #369's hooks against each family control, before any adapter code.

### `tokens` (RFC 7662/7009 lifecycle)

| Control                                                 | Source                                                                | Status                                        |
| ------------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------- |
| `client`                                                | pre-registered `music_recommendations` + exact redirect               | supplied                                      |
| `metadataUrl`                                           | `/.well-known/oauth-authorization-server/pdpp/v1` (RFC 8414)          | supplied                                      |
| `introspect`                                            | `POST /pdpp/v1/introspect` with an owner bearer (co-located)          | supplied                                      |
| `read`                                                  | `GET /v1/streams/top_artists/records` with the token                  | supplied                                      |
| `ordinaryDetail`                                        | `data-access` detail over `top_artists`                               | supplied                                      |
| `controls.endGrant`                                     | none: the server has no owner-ending route a case can call            | missing: "Synthetic owner revocation control" |
| `controls.advanceTo`                                    | none: no injectable clock (`expiring_widget` expires in real seconds) | missing: "Controlled clock ..."               |
| `controls.crash`, `restart`, `crashAfterNextRevocation` | none from the server itself                                           | missing                                       |
| PAR (`pushed_authorization_request_endpoint`)           | not published; the journey is authorize, review, approve, PKCE        | missing: named by the cases that reach it     |

### `authorization`

| Control                                                              | Source                                                                                      | Status                                                                                                   |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `client`, `metadataUrl`, `introspect`, `request`                     | as above; `request` is plain `fetch`                                                        | supplied                                                                                                 |
| `declarations.admit`                                                 | `POST /pdpp/declarations` with the operator credential                                      | supplied; the boot trusts connector `conformance:source:admission`, the source the admission cases offer |
| `declarations.read`, `declarations.fetch`                            | none: the server retains a snapshot and publishes no route returning the accepted document  | missing: "Exact retained declaration read-back"                                                          |
| `review`, `narrowing`, `representativeSessions`                      | entered through PAR + `GET` authorize in the family; the server's journey is a JSON session | missing: "Authenticated owner review control"                                                            |
| `controls.*` (eligibility, identity names, clock, state loader, ...) | synthetic-fixture controls                                                                  | missing                                                                                                  |
| `hostedClients`, `otherClient`, `privacyReport`, `entryPoints`       | none                                                                                        | missing                                                                                                  |

### `resources`

Supplied (`src/targets/vana-ps-resources.ts`). The cases read every stream,
instance, record and expected order from `family.fixture.cast`, so the family
seeds the stand-in's cast (`notes`, `folders`, `tags`, `moments`, `days`;
records `n1` to `n7`) through the server's own routes and reads it back through
ordinary client grants.

| Control                                                         | Source                                                                                                                                                                                               | Status                                                                                                              |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Source declaration                                              | `scripts/vana-target.sh` writes `conformance-notes.json` from `vanaResourcesDeclaration()` beside the Spotify one and holds one scope row per stream; the server's own `parseDeclaration` accepts it | supplied (boot input, not a server hook)                                                                            |
| `fixture.cast.instances.first`                                  | the one handle the server's grant review publishes for the source (`<connector>:<owner>`, read from a real review)                                                                                   | supplied                                                                                                            |
| records                                                         | `POST /v1/streams/:stream/records/ingest` with the owner bearer                                                                                                                                      | supplied                                                                                                            |
| `fixture.blobs`, the blobbed record's `blob_ref`                | `POST /v1/blobs/ingest`; the server mints the blob id, which the seeded record then carries                                                                                                          | supplied                                                                                                            |
| `grant(selections)`                                             | authorize, review, approve and PKCE exchange as the pre-registered client, with `instance_ids`, `resources` and `time_range` as requested                                                            | supplied; a selection the server refuses reads Not verified ("A client grant the server issues for this selection") |
| `controls.write`                                                | `upsert` and `patch` through ingest (a patch reads the record with the owner bearer, without `instance_id`, and re-ingests the merge); `remove` through ingest `op: "delete"`                        | supplied                                                                                                            |
| `ownerToken`                                                    | `POST /pdpp/v1/owner/token`                                                                                                                                                                          | supplied                                                                                                            |
| `queryBase`, `resource`, `protectedUrl`                         | the server origin, `/v1`, `/v1/streams`                                                                                                                                                              | supplied                                                                                                            |
| `fixture.cast.instances.second` and the records held only there | none: this server derives one instance handle per source (`singleInstanceInventory` in `packages/server/src/pdpp/deployment.ts`) and its owner read covers that one handle                           | missing                                                                                                             |

The family restores the seeded store before every grant (it re-ingests the
fixture and deletes the record a case added), because the cases run one after
another against one store and several of them delete or add records.

What the missing second instance does to the cases: a selection that names the
second instance is refused by the server's own eligibility check, so the cases
that grant it read Not verified with the grant input named. The family declares
`fixture.storedInstances` as the one handle. Two things follow. The owner
self-export case (RS-13) looks for the second instance's records only when the
store holds one, so a one-instance server can Pass it. A case that is not about
`instance_id` leaves the parameter out of a single-record read or delete, which
Core 2336 makes OPTIONAL when the query context covers one instance; this
server's record read refuses the parameter (`KNOWN_QUERY_PARAMS.getRecord` is
`["fields"]`), and the cases that test the parameter itself still send it.

### `sourceArtifacts`

Supplied: the declaration file the server loaded. Limit: it is the operator's
file, not a server read-back.

### `heldData`

Not supplied (client role).

## Core records out of scope for this role

Records whose role is `client` (277), `profile-publisher`,
`conformance-report-publisher`, `collection-runtime`, `registry-maintainer` and
`specification-publisher` are out of scope: the server claims neither the
client role nor those actors.

## Honest reading

Most in-scope records are Not verified, for two causes the report separates:
`suite` (no case yet asserts the record) and `target` (an input the server or
the family fixture lacks, named per record). A Fail in this report is the
server's answer to a case whose arrangement the server could run.
