# Version 3 kit: what is written but not yet in effect

`declaration.json`, `parameters.base.json` and `parts/*.json` are written for the suite's `adapter-declaration-3` and
`adapter-parameters-3` schemas. The suite assembles `parameters.base.json` and `parts/*.json` into one parameters
document at the start of a run (`README.md` in this folder). The kit-form check (`validateKit`) was last recorded as
passing at suite commit 375d7d2a98; `suite.env` now pins the suite at 5d18a6bd4d, and that check has not been recorded
again here. They are the target of the kit-thinning plan (`~/.local/state/pdpp-conformance/after-vana/GREEDY-PLAN-1215.md`).
The items below are written as the contract says but do not work yet. Each names what closes it.

1. **Crash.** The suite crashes an instance by killing the launcher's process group. `vana-target.sh` starts the
   server in its own session (`spawn_detached`), so the server outlives that kill. Closes when the server is started
   in `up`'s process group (plan row 44).
2. **Lifetimes.** `launch up` exits 3 for `lifetimes`: the boot applies token and grant lifetimes only on its
   clock-process path. `configurations.builds` does not declare `lifetimes` for that reason. Closes when the main boot
   reads them (plan row 42); then declare it again. Until then the expiry cases are `not-run`. `clock` is not bound for
   the same reason.
3. **Owner credential on owner routes.** `identities.owner` is the boot's owner credential. The server issues
   record-write tokens per source (`POST /pdpp/v1/owner/token`), so `ingest`, `ingestDelete` and `ownerGrants` may be
   refused with it. Closes with the trunk's source-scoped owner token; `ownerTokenMint` is already bound for it.
4. **Two copies of four routes.** `declarationSubmit`, `ingest`, `ingestDelete` and `ownerTokenMint` are written in
   both `parameters.base.json` and `parts/res.json` with different bodies (the part's `ingest` sends
   `method={sourceMethod}` and `{instanceId}`, the base's `method={sourceAlias}` and `{instance}`). Which copy the
   suite's assembly keeps is the suite's rule and is not written in this repository. Closes when that rule is checked
   (the suite's `assemble v3` prints the assembled document) and the copy it drops is deleted.
5. **Owner token on Account's consent routes.** The page tasks sign in with `parts/pages.json`'s page session
   (`ACCOUNT_SESSION`) and signer key (`OWNER_SIGNER_KEY`), which `launch up` writes. Account's JSON consent routes
   (`reviewRead`, `reviewDecision` in `parts/auth.json`) also need the owner token header the page gets from a wallet
   signature, and an identity has one presentation (`hooks/pages/NEEDS.md`). Closes with a second presentation for the
   owner.
6. **Client redirect.** `music_recommendations` and `music_recommendations_other` are registered at boot with the
   kit's fixed redirect URI. The contract puts redirect URIs on the suite's client peer (`PDPP_PEER_CLIENT_URL`).
   Closes when the boot registers the peer's redirect URI.
7. **The `narrow` page task** clicks `input[type=checkbox][value='{decision.dropStream}']` after the customize
   button. The selector has not been checked against the Account page.
8. **Account checkout.** `launch up` takes the installed Account checkout from `VANA_ACCOUNT_CHECKOUT` (passed by
   the caller with `--pass-env`) or the cache `vana-account.sh fetch` fills. Closes when `prepare` fetches and installs Account at `ACCOUNT_COMMIT`.
9. **Not written yet:** `contractDocument` (the server's contract document path), subject `anchors` (no release tag;
   results print C2), and configuration `introspectionPeer` (the server is co-located).

10. **Passive records (part `parts/passive.json`).** The suite now sends the setup requests of the expansion, owner-delete
    and withheld-record cases itself. `parts/passive.json` adds `passive.instanceIdPrefix`; the `instanceRegister` route it
    relies on (PUT of a `conn_`-shaped handle, which the server requires) is in `parts/res.json`. It relies on
    `ownerTokenMint` and `ingest` above, so items 3 and 4 close it too: the owner credential must be accepted on the
    connection route, and the source names sent must be the ones the server wants.
