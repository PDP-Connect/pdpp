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

The fixture runs the bundled Python reader. If its observed cases pass and others lack evidence, it exits 2. The first real case below observes the source your app names in the authorization request and requires the peer to observe a completed code redemption.

## 2. Bind the client you built

<!-- conformance-setup:client -->

Copy the adapter beside the example to preserve its relative imports.

```sh
cp packages/conformance-suite/examples/accessor.mjs packages/conformance-suite/examples/my-client-adapter.mjs
```

Set `targetId` to the app and `targetVersion` to its deployed revision. Keep `roles: ["client"]`. Remove the example's provenance-policy declaration unless your app has that policy. For an unsupported action, use the example's `unavailable` function, which throws `PreconditionFailed`.

Keep `startClientFixture`, the per-case directory and teardown. In `setup()`, register your public client ID and exact HTTP loopback redirect URI with `startClientFixture(undefined, { clientId, redirectUri })`. Use the same values in the app. The local peer supports a public client, one fixed export selection, authorization code flow and S256. Configure the app to discover the peer from `fixture.url` and deliver the callback through its usual handler. Do not inject a token into the selection case. If the app needs a different mechanism, report that prerequisite as unavailable rather than pretending this peer exercises it.

Replace the example's `invoke` function with a small binding. In this example, `PDPP_APP_ACTION_DRIVER` names an executable you supply. Its positional arguments are the peer URL, per-case state directory, action name and JSON payload. Connect the actions to the same authorization and read entry points the deployed app uses.

```js
const invoke = async (action, input) => {
  const driver = process.env.PDPP_APP_ACTION_DRIVER;
  if (!driver || (action === "authorize" && process.env.PDPP_DISABLE_AUTHORIZATION === "1")) {
    throw new PreconditionFailed("The disposable client authorization binding is unavailable.");
  }
  const { stdout } = await run(driver, [fixture.url, directory, action, JSON.stringify(input)]);
  return JSON.parse(stdout);
};
```

The existing `clientUnderTest` getter wires `authorize(selection)` to `invoke("authorize", selection)`, and `readPage(stream, cursor)` to `invoke("read", { stream, cursor })`. The executable should return the real action result from the app, e.g. `{ "ok": true, "status": 200 }` if that is what happened; return an actual local refusal or HTTP outcome when it fails. For either action, return a JSON object with a boolean `ok` and numeric `status`. You can include the observed `errorCode` and `errorType`, or `sourceKindRead` when the app reports that value. Write only this JSON object to stdout. Use stderr for diagnostics and exit nonzero if the driver itself could not run the action. A completed action with an HTTP error still returns its result as JSON. The fixture independently observes `requestLog()` and its own issued authorizations. A successful action result by itself cannot prove the client sent or redeemed the correct selection. If the app can expose a held copy, that is separate evidence; do not substitute the fixture's stored records for the app's output.

Every factory instance must launch a fresh app process or use an isolated app namespace and credential/sync cache for `directory`. Teardown must close the app and peer and remove only that case's scratch state. Keep real provider sessions and credentials out of this setup. Leave sync hooks unavailable unless wired to the app's actual operations.

<!-- /conformance-setup:client -->

## 3. Run, diagnose, and hand off

If your driver is a script, give it a shebang that selects its interpreter. Set the absolute app-driver path and make the file executable. Use new output paths for each run.

```sh
export PDPP_APP_ACTION_DRIVER='/absolute/path/to/your/action-driver'
chmod +x "$PDPP_APP_ACTION_DRIVER"
CASE_ID='CL-1/authorization-request-names-only-the-accepted-source'
TARGET=packages/conformance-suite/examples/my-client-adapter.mjs
node --import tsx packages/conformance-suite/src/cli.ts --target "$TARGET" --check-target client
node --import tsx packages/conformance-suite/src/cli.ts --target "$TARGET" \
  --case "$CASE_ID" --json client-case.json --private-diagnostics client-case.private.json
PDPP_DISABLE_AUTHORIZATION=1 node --import tsx packages/conformance-suite/src/cli.ts \
  --target "$TARGET" --case "$CASE_ID" --json client-incomplete.json
node --import tsx packages/conformance-suite/src/cli.ts --target "$TARGET" \
  --json client-role.json --requirements-json client-requirements.json
```

The middle command is a missing-prerequisite control: the adapter should not claim a successful observation when no actual authorization action was available. For an exact rerun of the first command, use the same target build, suite revision and lockfile, adapter revision, fresh seed/state recipe, and options, writing new report and private diagnostic paths. Compare the selected case's verdict, not just the exit code: a passing single case still leaves the role run incomplete (exit 2), and exit 1 without a report can be setup failure. The last command omits `--case` so that the full role plan is attempted; missing hooks and review procedures stay open.

For handoff, share the `--json` report after reviewing it, with the checkout and suite digest, actual app/deployment revision, adapter and fixture pins, sanitized setup recipe, exact command, options, and observed gaps. For review identity use the deployment and adapter-fixture digests described in the [suite README](README.md). Do not share private diagnostics, tokens, actual record bodies, callback logs or raw captured requests. A case proves only its observation. A full-role report still does not certify opt-in profiles, Collection or Source, or register admission.
