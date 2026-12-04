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

| Control | Source | Status |
| --- | --- | --- |
| `client` | pre-registered `music_recommendations` + exact redirect | supplied |
| `metadataUrl` | `/.well-known/oauth-authorization-server/pdpp/v1` (RFC 8414) | supplied |
| `introspect` | `POST /pdpp/v1/introspect` with an owner bearer (co-located) | supplied |
| `read` | `GET /v1/streams/top_artists/records` with the token | supplied |
| `ordinaryDetail` | `data-access` detail over `top_artists` | supplied |
| `controls.endGrant` | none: the server has no owner-ending route a case can call | missing: "Synthetic owner revocation control" |
| `controls.advanceTo` | none: no injectable clock (`expiring_widget` expires in real seconds) | missing: "Controlled clock ..." |
| `controls.crash`, `restart`, `crashAfterNextRevocation` | none from the server itself | missing |
| PAR (`pushed_authorization_request_endpoint`) | not published; the journey is authorize, review, approve, PKCE | missing: named by the cases that reach it |

### `authorization`

| Control | Source | Status |
| --- | --- | --- |
| `client`, `metadataUrl`, `introspect`, `request` | as above; `request` is plain `fetch` | supplied |
| `declarations.admit` | `POST /pdpp/declarations` with the operator credential | supplied; the boot trusts connector `conformance:source:admission`, the source the admission cases offer |
| `declarations.read`, `declarations.fetch` | none: the server retains a snapshot and publishes no route returning the accepted document | missing: "Exact retained declaration read-back" |
| `review`, `narrowing`, `representativeSessions` | entered through PAR + `GET` authorize in the family; the server's journey is a JSON session | missing: "Authenticated owner review control" |
| `controls.*` (eligibility, identity names, clock, state loader, ...) | synthetic-fixture controls | missing |
| `hostedClients`, `otherClient`, `privacyReport`, `entryPoints` | none | missing |

### `resources`

Not supplied. The cases name the stand-in's fixed identities: streams `notes`,
`folders`, `tags`, `moments`, `days`; instance handles `inst-a` and `inst-b`;
records `n1` to `n6`. This server derives one instance handle per source
(`<connector>:<owner>`; `singleInstanceInventory` in
`packages/server/src/pdpp/deployment.ts`), so `inst-a`, `inst-b` and a second
instance cannot exist, and a grant over those names would read as a product
Fail that is the fixture's. Every resource case therefore reads Not verified:
"Family adapter: resources". The server's own routes for it exist
(`POST /v1/streams/:stream/records/ingest`, `/v1/blobs/ingest`, owner
`DELETE`), so the input the suite needs is a family that takes the store's
identities from the adapter's fixture instead of fixing them in the cases.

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
