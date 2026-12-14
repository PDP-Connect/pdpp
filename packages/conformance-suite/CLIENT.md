<!-- Copyright The PDP-Connect Contributors. SPDX-License-Identifier: Apache-2.0 -->

# Test a real PDPP Core client

Use a disposable instance of your app, synthetic data, a checkout pinned to the suite revision, Node 24, and the pnpm version from the root package manifest. The loopback peer needs no live service or production credentials. The bundled fixture also needs Python 3. Run commands from the repository root.

## 1. Pick a case and run the fixture

```sh
pnpm install --frozen-lockfile
node --import tsx packages/conformance-suite/src/cli.ts --plan client
node --import tsx packages/conformance-suite/src/cli.ts \
  --target packages/conformance-suite/examples/accessor.mjs --json client-fixture.json
```

This run exercises the bundled Python reader. If its observed cases pass and others lack evidence, it exits 2. The first case against your app observes the source it names in the authorization request and requires the peer to observe a completed code redemption.

## 2. Bind the client you built

<!-- conformance-setup:client -->

Copy the adapter beside the example to preserve its relative imports.

```sh
cp packages/conformance-suite/examples/accessor.mjs packages/conformance-suite/examples/my-client-adapter.mjs
```

Set `targetId` to the app and `targetVersion` to its deployed revision. Keep `roles: ["client"]`. Remove the example's provenance-policy declaration unless your app has that policy. For an unsupported action, use the example's `unavailable` function, which throws `stop.control`.

Keep `startClientFixture`, the per-case directory and teardown. In `setup()`, register your public client ID and exact HTTP loopback redirect URI with `startClientFixture(undefined, { clientId, redirectUri })`. Use the same values in the app. Point the app at `fixture.url` for discovery, then deliver the callback through the app's usual handler. The peer supports authorization code with S256, including form-encoded pushed authorization requests. Start the app through this flow for cases that observe approval or redemption.

Replace the example's `invoke` function with a small binding. Import `stop` from the suite (`../src/harness/case-stop.ts` beside the example) to say what the app lacks. In this example, `PDPP_APP_ACTION_DRIVER` names an executable you supply. Its positional arguments are the peer URL, per-case state directory, action name and JSON payload. Connect the actions to the same authorization and read entry points the deployed app uses.

```js
const invoke = async (action, input) => {
  const driver = process.env.PDPP_APP_ACTION_DRIVER;
  if (!driver || (action === "authorize" && process.env.PDPP_DISABLE_AUTHORIZATION === "1")) {
    throw stop.control("client.authorize", "The disposable client authorization binding is unavailable.");
  }
  const { stdout } = await run(driver, [fixture.url, directory, action, JSON.stringify(input)]);
  return JSON.parse(stdout);
};
```

The existing `clientUnderTest` getter wires `authorize(selection)` to `invoke("authorize", selection)`, and `readPage(stream, cursor)` to `invoke("read", { stream, cursor })`. The executable should return the real action result from the app, e.g. `{ "ok": true, "status": 200 }` if that is what happened; return an actual local refusal or HTTP outcome when it fails. Its stdout must be a single JSON result. The fixture independently observes `requestLog()` and its own issued authorizations. A successful action result by itself cannot prove the client sent or redeemed the correct selection. If the app can expose a held copy, that is separate evidence; do not substitute the fixture's stored records for the app's output.

An app that can also read a stream list, one stream's metadata, one record by identifier, a blob, or a blob's size with its client token offers each as `coreOperations.listStreams`, `readStreamMetadata`, `readRecord`, `readBlob` and `readBlobSize`. `CL-32/pins-http-version-on-every-core-read-operation` asks for each and judges the `PDPP-Version` field lines the fixture counts on it; an operation the client does not offer leaves the case, and so records 8.17-3 and 8.17-6, Not verified, naming it. A redirect, a `Retry-After` and an error with no code, type or body are served by the fixture itself, so a client needs nothing extra for `CL-7/redirect-status-and-location-stay-authoritative`, `CL-7/retry-after-stays-authoritative` and `CL-7/opaque-identifiers-do-not-override-a-final-status`; the last also needs `surfacesPeerOutcome`, because it judges the status the client reports.

Every factory instance must launch a fresh app process or use an isolated app namespace and credential/sync cache for `directory`. Teardown must close the app and peer and remove only that case's scratch state. Keep real provider sessions and credentials out of this setup. Leave sync hooks unavailable unless wired to the app's actual operations.

<!-- /conformance-setup:client -->

## 3. Run, diagnose, and hand off

Set the absolute app-driver path. Use new output paths for each run.

```sh
export PDPP_APP_ACTION_DRIVER='/absolute/path/to/your/action-driver'
CASE_ID='CL-1/authorization-request-names-only-the-accepted-source'
TARGET=packages/conformance-suite/examples/my-client-adapter.mjs
# Check the adapter configuration. Expect casesRun: 0. This does not arrange the fixture.
node --import tsx packages/conformance-suite/src/cli.ts --target "$TARGET" --check-target client
# Run the first case against your app.
node --import tsx packages/conformance-suite/src/cli.ts --target "$TARGET" \
  --case "$CASE_ID" --json client-case.json --private-diagnostics client-case.private.json
PDPP_DISABLE_AUTHORIZATION=1 node --import tsx packages/conformance-suite/src/cli.ts \
  --target "$TARGET" --case "$CASE_ID" --json client-incomplete.json
node --import tsx packages/conformance-suite/src/cli.ts --target "$TARGET" \
  --json client-role.json --requirements-json client-requirements.json
```

The command with `PDPP_DISABLE_AUTHORIZATION=1` checks that missing authorization stays unobserved. To reproduce the first case, use the same target build, suite revision and lockfile, adapter revision, fresh seed and options. Write to new report and diagnostic files. A passing single case leaves the role run incomplete (exit 2). Exit 1 without a report can be a setup failure. The last command runs the full role plan.

For handoff, share the `--json` report after reviewing it, with the checkout and suite digest, actual app/deployment revision, adapter and fixture pins, sanitized setup recipe, exact command, options, and observed gaps. For review identity use the deployment and adapter-fixture digests described in the [suite README](README.md). Do not share private diagnostics, tokens, actual record bodies, callback logs or raw captured requests. A case proves only its observation. A full-role report still does not certify opt-in profiles, Collection or Source, or register admission.

### Drive a complete client journey

Use fresh instances of the peer and app for each case. The default peer has one source (`https://fixture.invalid/source`), one stream (`fixture_stream`), one instance (`instance-a`), a synthetic record (`row-a`), and one text blob. Request `fields: ["*"]` on that stream to exercise the blob. For other data, pass `{ sources, records, blobs, clock }` as the fifth argument to `startClientFixture`. The sources define the declarations, presets, views, and eligible instances the peer resolves.

1. Read the protected resource and authorization server metadata. Send a form-encoded PAR, follow the authorization redirect, and redeem the code with the verifier. Read the complete issued grant from the token response. The peer approves by default. Use `configureOwner` before authorization to decline or narrow a stream, deny the request, or set a grant expiry.
2. Read the stream inventory, stream metadata, and records at the discovered query base. Follow the record's `blob_ref.fetch_url` with the same bearer and `PDPP-Version` to fetch its bytes. The peer serves blob GET and HEAD. Use `replaceRecords` to change the synthetic store between incremental syncs.
3. Call `endGrant(grantId, "keep")` or `endGrant(grantId, "delete")` to simulate owner withdrawal in the peer. To exercise application-initiated disconnect, let the app call the advertised revocation endpoint with its refresh token and the owner's disposition.
4. Have the app query the advertised lifecycle endpoint. After the refresh family is revoked, it can still query with an old token. It can request lifecycle-only recovery through the same authorization flow to authenticate erasure reports. Check the peer's `lifecycleReports()` and the app's own held copy independently.

Use `configureFault` to override selected exchanges before the peer applies the request. For example, return HTTP 503 and a `Retry-After` header on a lifecycle query to exercise the app's retry. `requestLog()` captures the exchange, and `issuedAuthorizations()` pairs each unchanged request detail with its exact issued grant. Tokens, code values and cursors are opaque. Inject a clock when the case needs fixed times or expiry without waiting.

The peer is in-memory and uses one registered client per instance. Register a confidential client by also supplying `clientSecret` and use `client_secret_basic` for PAR, token, revocation, and lifecycle requests. Confidential clients can query several grants in one request and authenticate lifecycle writes with their client credentials. When a request resolves to several grants with the same stream name, stream and record routes use the first active grant for that name. The peer never combines their field or instance permissions. To exercise each source independently on those routes, arrange distinct stream names or separate authorizations.

### Rehearse erasure of held copies

1. Seed a synthetic grant with a held copy and backup. Demonstrate that the client can use the copy and that a second, unrelated grant works.
2. Deliver the authenticated erasure instruction and bind the first receipt to the covered grant. Record any redelivery and receipt report separately (C4).
3. Observe when covered use stops and when each declared copy is erased. Check that the unrelated grant still works. Suspend and resume around the deadline, including a run where the deadline is uncertain (C5a).
4. Exercise each declared restore path, including backups and processor restarts when supported. Check whether restored copies become usable again (C8).

A receipt records delivery. Erasure needs observations of disposal, and any unobserved store or restore path remains incomplete. Save the build and fixture pins, exact command, fresh report, observed timestamps and sanitized artifacts for each path. Use the [independent review procedure](REVIEW.md) to verify the deployment and the completeness of the inventory.
