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
| `authorize(selection)`                                                                                 | Yes, through the suite's Account-shaped peer | `POST /connect/sessions` pushes PAR to the Account origin UU API was started with; the peer (`src/targets/uu-account-peer.ts`) answers it, relays the owner's decision from the AS stand-in and signs the handoff UU API verifies (`handoff.ts`). See "Account-shaped peer" below. Selections UU API's session route cannot carry (a view, processing permissions, a preset, a source outside its catalog) are Not verified naming the member. |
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

## Evidence needed before enabling additional client assessment coverage

A successful seeded read is not proof of the ordinary approval, discovery, or stored-copy lifecycle. Keep
these cases unverified until a separately authorized isolated deployment records the deciding observations.
Do not substitute a synthesized success or rely on the existence of a client hook alone.

| Case families | Missing evidence to ask the target owner for |
| --- | --- |
| CL-1, CL-12, CL-18, CL-27 and authorization-dependent CL-32 discovery | An ordinary completed approval observed end to end, plus the discovery and authorization decisions that preceded it. A seeded grant does not demonstrate these. |
| CL-28 issuer-bound lifecycle | Correlated ordinary lifecycle observations attributable to the issuing peers, with restart evidence only where the client claims that behavior. |
| CL-3 to CL-5 and CL-10 stored-copy and synchronization variants | Actual client-owned sync or read-back observations for the claimed capability. An SDK embedded by a separate app is a different target. |
| Held-data copy, use, disposal, and time-dependent rows | Authorized deployment declaration and independently observed lifecycle state where relevant. A payload not returned from this API is not proof it was never retained; keep applicability tied to the actual Core condition. |

Use named observations with the route shape and status, not capture bodies or credentials. Bind results to
the deployed product and suite revisions. Missing prerequisites remain setup errors; do not read or log a
secret to fill an evidence gap.

## Boot

Local only. UU API needs Postgres (provided by `test-sandbox --pg 18`), `AUTH_MODE=fake` with
`AUTH_FAKE_SECRET`, `APP_KEY_ENCRYPTION_KEY`, `PDPP_ALLOW_LOCAL=true`, and empty platform keys. Stripe, Privy,
Neon, Doppler and Amplitude are not needed for a record read: the earlier restart journey booted that way.
Billing: a test-mode key reads free.

## Out of scope / not supplied

Account, Personal Server, Hydra, billing and paid reads (x402). Production and real users.

## Account-shaped peer

UU API's authorization has three parts, and the peer serves exactly those with a P-256 key made per run in memory (never written
anywhere, never committed): `POST /api/pdpp/par` (JSON in, `201 {request_uri, expires_in}` out), `GET /pdpp/authorize` (the owner
step: the peer asks the suite's AS stand-in for the code, then redirects to UU API's callback with `state`, `iss`, `resource`, `code`
and a signed `handoff`), and `GET /.well-known/pdpp-handoff-jwks.json`. The handoff is an ES256 JWS, header `typ: pdpp-handoff+jwt`,
claims `iss` (the peer origin), `aud` (the client id), `sub` (the pushed `request_uri`), `state`, `pdpp_iss`, `pdpp_resource`, `iat`, `exp`.
The owner's approval or denial is the stand-in's own owner choice (`configureOwner`), relayed unchanged.

How UU API is pointed at it, for this run only: `scripts/uu-api-target.sh` picks a free loopback port and starts UU API with
`VANA_MOKSHA_ACCOUNT_ORIGIN=http://127.0.0.1:<port>` and `VANA_MOKSHA_PDPP_CLIENT_ID=fixture-client` in that one command's environment
(a test key reads the `moksha` network); the suite process gets `UU_ACCOUNT_PEER_PORT=<port>` and `uu-api-target.ts` starts the peer there.
UU API's policy for an Account origin of its own choosing is only what its code already needs: the origin is read per network from
`VANA_<NETWORK>_ACCOUNT_ORIGIN`, plain `http` to a loopback host needs `PDPP_ALLOW_LOCAL=true` (the script already sets it), and without
the pinned client id UU API sends its own CIMD URL as `client_id`, which the stand-in does not register.

UU API names only sources of its own catalog and refuses a grant for any other, so the adapter lists `GET /app/api/v1/sources`, opens
one session on the first collectable source UU API accepts, declares that source in the stand-in AS and hands the cases that selection
(`ClientUnderTest.selection`). What UU API pushed reaches the stand-in unchanged, so a member UU API adds or a different source stays
visible to the cases. Test mode allows 25 connect sessions a day per account; the adapter refuses to use more than 20.

The stand-in registers the OAuth client UU API pushed, read from that first session's pushed request: its `client_id` and its
`redirect_uri`, whose host is whatever name UU API's own request URL reports (`localhost` under `next dev`, not the `127.0.0.1` the suite
reached it at). A stand-in that assumed `127.0.0.1` refused UU API's redirect URI, and the peer then sent UU API `error=server_error`.

The CLI asks the target for a fresh target for each client case (`createClientTarget`). `uu-api-target.ts` gives each its own seeded app
(its own account, so its own 25-session allowance) and its own stand-in and client, while the whole run shares one peer and one catalog
choice, because UU API was started with one Account origin and one client id. When `UU_DIAGNOSTICS` names a private directory the peer
and authorizer write shape-only notes (statuses, error codes, whether a value was present, a host) to `suite-account-peer.log` there;
nothing in it reaches a report.

| Record | Case | What decides it |
| --- | --- | --- |
| CL-1 (Core line 2620) | `CL-1/authorization-request-names-only-the-accepted-source` | The stand-in's copy of the pushed detail, and the completed redemption. |
| 5.4-5 (line 819) | `5.4-5/client-does-not-override-display-descriptions` | The same detail carries no `display` or `description`. |
| CL-27 (line 2646) | `CL-27/custom-purpose-request-includes-owner-description` | The detail for a purpose outside Appendix A carries a nonempty `purpose_description`. |
| S12-extensions-3 (line 2896) | `12.4-3/authorization-server-metadata-unknown-capability-is-ignored` | UU API fetches metadata with an extra capability and still completes. |
| CL-12 (line 2631) | `CL-12/requests-detail-type-only-after-metadata-establishes-support` | Not verified. UU API pushes the detail to Account before it can know the AS; a ruling is needed on whether that push is the request CL-12 gates. |
| CL-18 (line 2637), 6.8-4 | `CL-18/unadvertised-permission-not-requested` | The case asks UU API's session route for a processing permission. The route refuses the member (400 `invalid_request` naming `processing_permissions`), nothing reaches the stand-in AS, and an ordinary control then redeems. A UU API that forwards the member to Account fails: the stand-in's copy of the pushed detail carries it. |
| CL-8 (6.7-4) | `CL-8/unrecognized-source-kind-is-not-normalised` | The stand-in AS issues every grant with a `source.kind` no version of Core defines. UU API either refuses the grant or shows the kind as stated on the connection (`GET /connections/:id`, `grants[].source_kind`); a known kind in its place fails. |

Handoff judgements have no Core record, so no suite case carries them. `probeHandoffTrust` (`uu-api-handoff-probe.ts`) runs each one
against a live UU API (valid handoff trusted; omitted, forged, wrong audience, subject, state, issuer or type, expired, stale and
tampered `iss` or `resource` refused with nothing redeemed and no unvouched server called; a replayed callback redeems once). Each
has a peer fault switch (`HANDOFF_FAULTS`), and `test/uu-account-peer.test.ts` calibrates them against a stand-in UU API: the correct
stand-in passes every probe and one that trusts any handoff fails every refusal it can be seen to accept.

## Run path and what the client cases judge

- The adapter loads through the suite's CLI: `--target src/targets/uu-api-target.ts` (environment `UU_BASE_URL`,
  `UU_COMMIT`, `UU_ENC_KEY`, `PG*`). `scripts/uu-api-target.sh` boots the product and runs exactly that command; there is no
  separate assessment script.
- UU API answers its callers with its own envelope, so its adapter declares a status mapping (`surfacesPeerOutcome`), not
  `true`. The mapping follows `src/server/connect/read-failure.ts` (`pdppReadError`): a peer 400, 403, 404, 410 or 429 keeps
  its status and a known or unfamiliar code. A peer 401 is settled through the grant lifecycle first, and a 5xx maps differently
  by UU API version (409 at the pinned commit; the status itself on the read-fidelity branch), so no status is claimed for
  either and a duty that needs one reads Not verified, naming "the client's surfaced handling of ...". CL-2, CL-7 and CL-32
  judge what UU API sends the peer (the peer's request log) and, for the mapped statuses, what it answers its application.
  A response whose `PDPP-Version` UU API cannot confirm is `502 vana_rejected` with no records, which is the data-used
  observation for `CL-32/refuses-data-from-unconfirmed-http-version`: UU API keeps no copy, so what its application is
  handed is what it used.
- The seeded grant carries a token and grant the peer issued through its own authorization endpoint, so the peer's lifecycle
  endpoint answers about them. The first live run seeded the peer's plain read token, which that endpoint did not know.

The cases added for records 8.L2402a, 8.16-3, 8.17-3 and 8.17-6 need nothing UU API does not already do, except where named here. The suite itself serves a redirect, a `Retry-After`, and an error with no code, type or body, so `CL-7/redirect-status-and-location-stay-authoritative` and `CL-7/retry-after-stays-authoritative` judge what UU API sends the peer next and when. `CL-7/opaque-identifiers-do-not-override-a-final-status` names UU API's surfaced outcome (its own envelope), and `CL-7/opaque-identifiers-keep-the-bearer-challenge` needs an isolated reader that takes fixture token responses. `CL-32/pins-http-version-on-every-core-read-operation` needs an app-facing operation for each of: the stream list, one stream's metadata, one record by identifier, a blob, and a blob size check. UU API's application routes offer the first four (`GET /connections/:id/streams`, `.../streams/:stream`, `.../records/:stream/:recordId`, `.../blobs/:blobId`), and the adapter drives them. UU API has no blob size route (a size is learned only by reading the bytes), which the adapter declares (`coreOperations.unoffered.readBlobSize`), so the case judges the operations UU API has and names the one it does not.

### What the suite judges for UU API on its own

| Case | Fault the model seeds (in `test/fixtures/uu-route-model.ts`) | Judgement |
| --- | --- | --- |
| `3.0-2/token-is-not-given-to-the-application` | the product returns the held token in a response | every response UU API gave the application is scanned for the token the peer saw |
| `3.0-2/ungranted-caller-cannot-exercise-the-token` | a connection is served to another application's key | a second application of the product, with its own key, reads the first one's connection |
| `CL-3/forwards-cursors-as-opaque-values` | the cursor is re-encoded before it reaches the peer | the peer's request log |
| `8.L2232-1/client-branches-on-warning-code-not-message-text` | the product reads again when a warning's message mentions clamping | one warning code under two wordings: same requests, same outcome |
| `CL-7/...` (unknown code, status-incompatible code, unknown identifiers) | status rewritten, code acted on, parse breaks | the peer's log and the mapped status |
| `CL-32/rejects-unconfirmed-http-version-on-record-read`, `CL-32/refuses-data-from-unconfirmed-http-version` | an unconfirmed version is used | the application's response carries no record from it |
| `CL-32/pins-http-version-on-every-core-read-operation` | the product sends no version on the stream, record and blob routes | each Core operation UU API offers |
| `CL-21/observed-client-names-grants-as-lifecycle-requires`, `CL-21/observed-client-revocation-conveys-the-owner-choice` | a lifecycle request names the grant twice; the revocation drops `pdpp_disposition` | a lifecycle trace built from the peer's own request log (`suite-peer-observed`; it can judge only what a client sent) |

A baseline outcome in `test/uu-api-cases-1207.test.ts` is what the product code predicts, not an observation of the running service.

## Isolated readers and the test catalog source

The reader cases (`openRecordReader`, `openDiscoveredReader`) hand UU API a grant for the suite's fixture source
(`https://fixture.invalid/source`, streams `fixture_stream` (`id`, `title`, `target`), `other_stream` (`id`, `title`) and `media` (`id`)).
The three streams let the cases that need a grant covering two streams, a reference in place, or a required-field decision observe
UU API on its own routes. The reader asks for every stream the catalog names. UU API accepts a grant only for a source its
catalog names, so the UU API build under test must name that source through its test catalog:

```
UU_PDPP_TEST_CATALOG_SOURCE='{"name":"Fixture","source":"fixture","sourceUri":"https://fixture.invalid/source","streams":[{"fields":["id","title","target"],"name":"fixture_stream"},{"fields":["id","title"],"name":"other_stream"},{"fields":["id"],"name":"media"}]}'
```

The variable is a local and e2e switch of the UU API build (it needs `PDPP_ALLOW_LOCAL=true`, and the build refuses it when
`VERCEL_ENV=production`); the source is not listed in `GET /sources`. `scripts/uu-api-target.sh` sets it for both UU API and the suite.
The suite reads the same value (`parseTestCatalog`) and offers the reader hooks only when the value names the fixture source: a
value that does not is refused by name, and an unset variable leaves the hooks absent, so the reader cases name the missing input.
With it set, `openRecordReader` and `openDiscoveredReader` take the case's fixture as the owner's authorization server (the peer's
handoff names it), authorize through UU API's own connect session, let UU API redeem the case's controlled token response at the
fixture's token endpoint, and read through UU API's record route for the connection that authorization opened. A grant UU API refuses
is what the first `readPage` answers. Each reader spends one connect session of its case's own app allowance (20 of the hosted 25).

When the target also offers `makeTokenDue`, the reader gains `refresh`: the target makes that connection's stored credential due in
UU API's own database (one `UPDATE` on the connection the authorization opened, no read of any secret), and the next read is the
ordinary credential refresh the cases judge. The reader also reports `observedRequiredFields` from UU API's connection detail route,
so the required-field decision is judged on what UU API stored.

## Run from a fresh clone

On macOS, or without systemd, bubblewrap and PostgreSQL 18, use [Run in a container](#run-in-a-container-macos-or-any-host-with-docker) instead.

Use a Linux host with Bash 5, Git, curl, the PostgreSQL 18 `psql` client,
and the prerequisites in [the vendored sandbox's README](../../../../scripts/test-sandbox/README.md).
PDPP pins Node 24.19.0 in `.nvmrc` and pnpm 12.6.0 in `package.json`.
The reference UU API run used Node 24.22.1. If keeping separate Node versions,
set `UU_NODE_BIN` to the absolute Node 24.22.1 **bin directory** for the command
below. Run `node --version`, `pnpm --version`, and `psql --version` before starting.

Prepare the dependencies **before** the offline run. Use an authorized, clean
`vana-com/uu-api` checkout; use its lockfile and its declared pnpm version if
different from the suite's.

```sh
PDPP=/absolute/path/to/pdpp
UU=/absolute/path/to/uu-api
OUT=/absolute/path/outside/both/checkouts/uu-conformance

(cd "$PDPP" && pnpm install --frozen-lockfile)
(cd "$UU" && pnpm install --frozen-lockfile)
mkdir -p "$OUT" # This directory must be empty.
export PATH="$PDPP/scripts/test-sandbox:$PATH"
command -v test-sandbox
(cd "$PDPP" && pnpm --filter @pdpp/conformance-suite assess:uu-api --uu-checkout "$UU" --out "$OUT")
```

Use absolute paths; keep `OUT` outside both checkouts so neither is dirtied.
The vendored sandbox provides PostgreSQL 18 and blocks network access during
assessment. The script generates the inert fake-auth secret, encryption key,
app credential and disposable database settings; do not export real credentials
or point it at an existing database.

This assesses the **client** role only. Without `--allow-unpinned` the product
must match the documented reference commit. Add that flag for another clean
revision. The final provenance records both commits, the reference flag and
the assessment exit code.

A complete pass exits 0, an observed required failure exits 1, and incomplete
evidence exits 2. Invalid setup exits 64; inability to produce both reports
and the provenance marker exits 70. A failed run can leave private diagnostics,
not a handoff set. No exit code constitutes permission to publish.

**Handoff to the release owner**: `[release owner and approved handoff channel to fill]`.
Confirm all three files are nonempty: `uu-api.report.json`, `uu-api.report.md` and
`uu-api.provenance.json`. Open them, verify the expected suite and target pins and
the recorded exit code, and scan for credentials, local paths and unintended
private evidence before sharing. Keep `migrate.log`, `uu-api.log` and
`sandbox-receipt.json` private. The release owner and designated reviewer check
unverified duties and the audience before approving a public report.

## Run in a container (macOS, or any host with Docker)

The bare-host path above needs Linux with systemd, bubblewrap and PostgreSQL 18.
On macOS, or on Linux without those, run the same assessment in a container.
You need Git and Docker Desktop, OrbStack or Docker Engine, running. The image
is `linux/amd64` and `linux/arm64`; Apple Silicon builds and runs the `arm64`
image natively.

```sh
git clone --branch lane/uu-final-1208 https://github.com/PDP-Connect/pdpp.git pdpp
pdpp/packages/conformance-suite/scripts/uu-api-container.sh \
  --uu-checkout /absolute/path/to/uu-api --out /absolute/path/to/empty/out
```

The checkout must be clean and `--out` must be empty, as on a bare host. The
exit code is the assessment's (0, 1, 2, 64 or 70). `pnpm` is not involved, so
exit 2 stays 2. The wrapper builds the image from `git archive HEAD` of the
suite checkout (committed files only; the first build takes a few minutes),
clones your commit into a temporary folder, and runs two containers. The
assessment, its reports and its provenance file are the same as on a bare
host, and the provenance file is written by the same script.

| Step | Network | What runs |
|---|---|---|
| prepare | on | copies your clone into a Docker volume and runs `pnpm install --frozen-lockfile` with the pnpm version your `package.json` declares |
| assess | off | `scripts/uu-api-target.sh run` in container mode: throwaway PostgreSQL 18, UU API under `next dev`, the suite, the reports |

How each protection `test-sandbox` gives a bare-host run is met:

| On a bare host | In the container |
|---|---|
| No network (`bwrap --unshare-net`) | `docker run --network none`. `scripts/uu-api-container-confine.sh` also refuses to start when any interface other than loopback exists or an outbound connection succeeds, so the image cannot be started by hand with a network and still assess. |
| CPU, memory and process limits (`systemd-run` cgroup scope: 400% CPU, 16 GB, 4096 tasks) | `--cpus 4 --memory 16g --memory-swap 16g --pids-limit 4096` (`--cpus` is the Docker VM's CPU count when that is below 4). A Docker VM with less memory caps the run lower; give it at least 6 GB (the run peaked near 3.7 GB). |
| Cleanup of every descendant (cgroup scope) | `--rm --init`: the container's processes end with it. |
| Timeout 1500 s | `timeout` in the confine script (`--timeout` on the wrapper changes it); 124 becomes exit 70, never a report. |
| Private `/tmp`, scratch (`bwrap --tmpfs /tmp`) | `--read-only` root filesystem and a `--tmpfs /tmp` that dies with the container. |
| Throwaway PostgreSQL 18 (`--pg 18`) | The confine script starts one in the container's `/tmp`, on loopback, the same settings. |
| Scrubbed environment (`env -i`) | A container sees none of your environment. Only `UU_ACCOUNT_DATA_ACCESS_CHECK` and the timeout are passed. |
| Your checkout is not modified | Stronger: the checkout is never mounted. A clone of your commit is mounted read-only into the prepare step, and `next dev` writes only inside the Docker volume. |
| Host-wide run slot (`flock`) | None. It limits how many sandboxed runs a shared host starts at once; one container is one run. |
| (not on a bare host) | `--cap-drop ALL --security-opt no-new-privileges`, and a non-root user. |

Not replaced: the bare-host sandbox writes a JSON receipt of its limits; the
container path does not. `docker inspect` of a run shows the limits while it runs.

`--platform linux/arm64` (or `linux/amd64`) builds and runs the other
architecture under emulation if your Docker supports it; emulated runs are slow.
The provenance file records the suite and UU API commits, not the architecture.
