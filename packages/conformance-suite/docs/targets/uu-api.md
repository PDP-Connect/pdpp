# UU API as a PDPP client: assessment plan

Target: UU API (`vana-com/uu-api`), role `client` only. Pinned product commit for the live run:
`c421ab74354f40440320d55b89600fffb7873679` (tip of `dev` when the earlier internal assessment ran).
The suite plays the AS and RS peers (`startClientFixture`, `src/harness/client-adapter.ts`).
AS and RS duties are out of scope for this role.

## What UU API is, from its code

- A hosted pass-through. `src/server/connect/reads.ts` says it: "UU API is a stateless pass-through: no
  record payload is stored." It keeps connections, sessions and one `pdpp_grants` row per approved source
  (grant artifact, issuer, `core_query_base_url`, encrypted access and refresh tokens, status,
  disposition, erasure deadlines).
- Client wire code is `src/server/pdpp/wire-client.ts` (PKCE, PAR, discovery, token interpretation, list
  and get reads, lifecycle query and report, revocation). Reads go through `src/server/pdpp/access.ts`;
  lifecycle through `lifecycle.ts`; consent through `consent.ts`.
- The app-facing surface is not PDPP. An app calls `POST /app/api/v1/connect/sessions`,
  `GET /app/api/v1/connections/:id/records/:stream`, `.../lifecycle`, `.../disconnect`, `.../erasure-receipt`
  with an app key. UU API answers in its own envelope (`records`, `has_more`, `next_cursor`,
  `next_changes_since`) and its own error codes (`consent_revoked`, `grant_invalid`, ...).
- Stream Sync (a `beginning` session, a stored copy, tombstone application) is not in UU API. The held-data
  manager that does it is in `@opendatalabs/vana-sdk` (`PdppHeldDataManager`), which an app embeds. It is a
  separate product, not this target.

## How the earlier internal assessment (build c421ab74) drove it

`public/pdpp-uat/client-reproduction.tar.gz`, `client/client-target-portable.mjs`: it imported
`src/server/pdpp/wire-client.ts` directly and called `listRecords` against the suite peer. It supplied
`readPage` only. `authorize`, `syncOnce`, `syncAgain` and `storedCopy` threw `PreconditionFailed`
("binds the client's record APIs only"). Its report left CL-1 to CL-33 not tested and 130 clauses
incomplete. "Eight checks passed" is that narrow slice. This lane drives the running service instead.

## Settled in step 1: read-back of what the client holds

The likeliest-wrong assumption was that UU API exposes read-back. It does not, and has nothing to read back:
no record is stored. Product inputs named below.

| Control the held-data cases use                                                                        | UU API supplies it? | How or named missing input                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------ | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `readPage(stream, cursor)`                                                                             | Yes                 | `GET /app/api/v1/connections/:id/records/:stream?cursor=`, with a connection and `pdpp_grants` row seeded by the adapter so the grant's `core_query_base_url` is the suite RS peer. Result `status` and `errorCode` are UU API's, not the peer's.                                                                                                                                                                                                                                     |
| `syncOnce`, `syncAgain`                                                                                | No                  | UU API has no sync session. It forwards `changes_since` and `cursor` verbatim and stores no copy. Input: a Stream Sync client (the SDK, separate target).                                                                                                                                                                                                                                                                                                                             |
| `storedCopy`, `ordinaryCopy`, `ordinaryRead`                                                           | No                  | No copy exists. Input: an endpoint or test hook returning what the client holds per stream.                                                                                                                                                                                                                                                                                                                                                                                           |
| `authorize(selection)`                                                                                 | No                  | `POST /connect/sessions` pushes PAR to a Vana Account origin and trusts the callback only through Account's signed handoff (`handoff.ts`). The suite peer is a PDPP AS, not an Account (`/api/pdpp/par`, `/.well-known/pdpp-handoff-jwks.json`). Input: an Account-shaped peer in the suite, or a UU API test hook that takes the AS directly. `VANA_MOKSHA_ACCOUNT_ORIGIN` already points UU API at another origin.                                                                  |
| `openDiscoveredReader`                                                                                 | No                  | RS and AS discovery runs only during callback redemption (`consent.ts`), behind the Account handoff. Same input as `authorize`.                                                                                                                                                                                                                                                                                                                                                       |
| `openIssuerBoundClient` (refresh, lifecycle query and report to the delivering issuer)                 | Partly              | Lifecycle query and report run from the grant row's stored `issuer` and `lifecycle_endpoint` and are reachable by the lifecycle routes. Cases that first need a grant delivered through `authorize` stay Not verified.                                                                                                                                                                                                                                                                |
| `openRecordReader`                                                                                     | Yes                 | Same route as `readPage`, with a seeded grant.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `heldDataDeployment` (arrange held data, observe stored copies, uses, disposals, relays, sinks, clock) | No                  | UU API keeps no record payload, so there is no copy, use or disposal to arrange or observe. It keeps lifecycle state (`disposition`, `erasure_deadline_at`, `erasure_completed_at`). Input: a deployment hook for clock control and a read of those rows. The cause is UU API's; it also may mean these duties do not bind it (Core line 2618, "A conformant client:"); that is a Not applicable only if its Core condition and evidence are stated, which this lane does not assert. |
| `families.heldData.controls` (`advanceTo`, `crash`, `restart`)                                         | No                  | UU API reads the system clock; no clock hook. A restart is possible from the boot script, not from the family.                                                                                                                                                                                                                                                                                                                                                                        |
| `lifecycleWireTrace`                                                                                   | Via peer            | The peer logs what UU API sends.                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## Per family

- heldData, client rows (CL-1 to CL-33, 4.7-9/10/12, 4.11-3, 5.4-5, 6.15-15, 8.5-6, 12.4-3): the rows that
  need only a record read through a seeded grant can run: 3a, 3b, 7a, 7b, 7d, 8, 9, 10b, 11, 14, 15, 16, 32,
  and the CL-2 revocation row. Rows needing sync, stored copy, authorize, discovery or deployment hooks
  report Not verified with the input named above.
- authorization, resources, tokens, sourceArtifacts: AS and RS duties. Out of scope for the client role; this
  adapter supplies none of them. Any client-role row in them waits on `authorize`.

## Boot

Local only. UU API needs Postgres (provided by `test-sandbox --pg 18`), `AUTH_MODE=fake` with
`AUTH_FAKE_SECRET`, `APP_KEY_ENCRYPTION_KEY`, `PDPP_ALLOW_LOCAL=true`, and empty platform keys. Stripe, Privy,
Neon, Doppler and Amplitude are not needed for a record read: the earlier restart journey booted that way.
Billing: a test-mode key reads free.

## Out of scope / not supplied

Account, Personal Server, Hydra, billing and paid reads (x402). Production and real users.

## Run path and what the client cases judge

- The adapter loads through the suite's CLI: `--target src/targets/uu-api-target.ts` (environment `UU_BASE_URL`,
  `UU_COMMIT`, `UU_ENC_KEY`, `PG*`). `scripts/uu-api-target.sh` boots the product and runs exactly that command; there is no
  separate assessment script.
- UU API answers its callers with its own envelope, so its adapter declares `surfacesPeerOutcome: false`. CL-2, CL-7 and CL-32
  then judge what UU API sends the peer (the peer's request log): the bearer, one request after an error, the `PDPP-Version`
  header. A duty about what UU API surfaces (an unknown error code kept as the actual status, a rejected unconfirmed
  `PDPP-Version`) reads Not verified, naming "the client's surfaced handling of ...".
- The seeded grant carries a token and grant the peer issued through its own authorization endpoint, so the peer's lifecycle
  endpoint answers about them. The first live run seeded the peer's plain read token, which that endpoint did not know.

## Run from a fresh clone

Install the locked dependencies in this PDPP checkout and a second, **clean**
`vana-com/uu-api` checkout. On PATH provide Git, curl, Node.js 24, Python 3, readlink, and a host that can run the vendored sandbox with user
namespaces, its required cgroup controls, and PostgreSQL 18 server tools.
The run does not use a host `psql` or `pnpm`; install dependencies using each
checkout's declared package manager before starting the network-blocked run. Set `UU_NODE_BIN` to a Node **bin directory** only if
overriding PATH. No production database or third-party credentials belong here.

From this repository's root:

```sh
bash packages/conformance-suite/scripts/uu-api-target.sh run --uu-checkout /path/to/uu-api --out /path/to/empty-output
```

This assesses the **client** role only. Without `--allow-unpinned`, the product
must match the documented reference commit. Add that flag for another clean
revision. `uu-api.provenance.json` records both commits and marks that run as
not the reference when the product commit differs.

A complete pass exits 0, an observed required failure exits 1, and incomplete
evidence exits 2. Invalid setup exits 64; inability to produce an assessment
is an infrastructure failure (70), not a conformance verdict. The internal
entrypoint refuses to start unless the sandbox has changed the network
namespace from the outer process. Use only the public run command. None of the
codes constitutes acceptance or permission to publish.

For handoff, review and share `uu-api.report.json`, `uu-api.report.md` and
`uu-api.provenance.json` with the assessment owner, along with the exact
target, suite/adapter and fixture revisions. Keep `migrate.log`, `uu-api.log`
and `sandbox-receipt.json` private; do not include credentials or local paths
in publication. The assessment owner and designated reviewer check the run,
unverified clauses and audience before approving a public report. Opening a
viewer is not review or publication.
