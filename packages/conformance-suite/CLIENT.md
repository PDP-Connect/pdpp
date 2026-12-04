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

The existing `clientUnderTest` getter wires `authorize(selection)` to `invoke("authorize", selection)`, and `readPage(stream, cursor)` to `invoke("read", { stream, cursor })`. The executable should return the real action result from the app, e.g. `{ "ok": true, "status": 200 }` if that is what happened; return an actual local refusal or HTTP outcome when it fails. Its stdout must be a single JSON result. The fixture independently observes `requestLog()` and its own issued authorizations. A successful action result by itself cannot prove the client sent or redeemed the correct selection. If the app can expose a held copy, that is separate evidence; do not substitute the fixture's stored records for the app's output.

Every factory instance must launch a fresh app process or use an isolated app namespace and credential/sync cache for `directory`. Teardown must close the app and peer and remove only that case's scratch state. Keep real provider sessions and credentials out of this setup. Leave sync hooks unavailable unless wired to the app's actual operations.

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

### Rehearse erasure of held copies

1. Seed a synthetic grant with a held copy and backup. Demonstrate that the client can use the copy and that a second, unrelated grant works.
2. Deliver the authenticated erasure instruction and bind the first receipt to the covered grant. Record any redelivery and receipt report separately (C4).
3. Observe when covered use stops and when each declared copy is erased. Check that the unrelated grant still works. Suspend and resume around the deadline, including a run where the deadline is uncertain (C5a).
4. Exercise each declared restore path, including backups and processor restarts when supported. Check whether restored copies become usable again (C8).

A receipt records delivery. Erasure needs observations of disposal, and any unobserved store or restore path remains incomplete. Save the build and fixture pins, exact command, fresh report, observed timestamps and sanitized artifacts for each path. Use the [independent review procedure](REVIEW.md) to verify the deployment and the completeness of the inventory.
