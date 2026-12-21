<!--
Copyright The PDP-Connect Contributors
SPDX-License-Identifier: Apache-2.0
-->

# Test your PDPP implementation

Use the suite against a test deployment of your server, client, or connector. The result covers the pinned Core text, the roles you declare, and the cases the suite can observe. It is not a certificate for the whole product.

1. **Know what a result says.** Pass means the tested examples passed. Fail means the suite observed a contradiction. Not run means a required input, fixture, or control was missing. Inconclusive means the case ran but its evidence did not decide the rule. Not applicable means evidence shows the Core condition does not apply. See the [verdict model](verdict-model.md).

2. **Write a kit.** A kit is a folder with a `declaration.json` saying what the product implements, parameters binding its addresses, routes, and fixtures, and a launcher that starts and stops the test instance. The suite owns the cases and decides the verdicts. Use disposable state and test credentials. Follow the [adapter contract](adapter-contract.md) for the file formats and launcher verbs.

3. **Copy the closest kit.** Keep the parts that match your role and replace the parts that describe the example product.

   - **Authorization and resource server:** The [server configuration template](../examples/adapter-3/server) shows both roles, listeners, routes, and fixture bindings. Supply an executable `./launch` (or change `launcher.command`) implementing the listed `prepare`, `up`, `down`, `release`, and `clock` verbs, boot your own server on the suite's HTTP listener, and provide the declared fixture credentials at runtime. Replace the example pin and tag anchor, routes, and capabilities with ones that match your product.
   - **Client:** Start with the [client example](../examples/adapter-3/client) and [client smoke steps](../README.md#3-client-kit-quickstart). The suite provides the peers and drives the client's sign-in, authorization, and read routes.
   - **Connector or declaration publisher:** The [runtime configuration template](../examples/adapter-3/runtime) needs an executable `./run-connector` implementing `prepare`, `collect`, and `release`, plus a `fixtures/notes-basic` fixture directory (or update `collect.runs[].inputs`). Bind the supplied upstream and resource-server peers, and replace the example declaration URL, digest and pins with your published declaration and product's pins. The [publisher template](../examples/adapter-3/publisher) shows declaration publishing; a declaration check does not execute a connector.

4. **Run your kit.** You need Git, Node 24.15 or later, and the pnpm version specified by the suite checkout. Replace the four example values below. `SUITE_SHA` must match the kit's `subject.pins.suite`; `PRODUCT_SHA` is the exact commit the launcher must build. Pick a new or empty output directory outside both checkouts.

   ```sh
   SUITE_SHA=pinned-suite-commit
   PRODUCT_SHA=product-commit
   KIT=/absolute/path/to/your/kit
   OUT=/absolute/path/to/new/result

   git clone https://github.com/PDP-Connect/pdpp.git
   cd pdpp
   git checkout --detach "$SUITE_SHA"
   pnpm install --frozen-lockfile
   cd packages/conformance-suite
   node --import tsx src/cli.ts run --product "$KIT" \
     --pin "product=$PRODUCT_SHA" --executor suite --out "$OUT"
   ```

   For the client route smoke test, use `--executor session` instead. Follow the [run command reference](run-command.md) for setup and exit codes: 1 means a measured failure, 2 means incomplete evidence, and a refusal or failed cleanup is not a verdict. Open `run.json` first to check status and cleanup, then `records.json` for the role, record ID, verdict, and reason. A suite-executor run can also write `executor/assessment.json` with the assessment; a joined suite run puts `assessment.json` in the joined output folder when available. A complete run does not mean every Core requirement was tested.

5. **Gate changes in CI.** Run the same pinned measurement on each change. Require complete receipts before publishing a new comparison. Commit a reviewed baseline from a trusted run and compare by role and record ID (also by connector for a collection of kits). Fail on a lost pass or a new fail; keep known failures and evidence gaps visible without calling them passes. Compare like suite pins and review a new baseline when the pin changes. See the [run and compare reference](run-command.md).

6. **Ask or report a suite bug.** Use the [PDPP issue tracker](https://github.com/PDP-Connect/pdpp/issues). Include the suite and product commits, role and record ID, the command with private values removed, and the expected and observed result. Use a public assessment or minimal redacted excerpt. Do not attach credentials, private evidence packs, or the full run folder.

## Sign your maker statements

An accountable person reviews and signs drafts for one finished run and its exact subject pins. Put one JSON file per draft in a directory for that subject: `{"_slot":{"status":"ready","coreLine":802,"coreText":"Exact requirement text","reviewState":"Evidence location reviewed"},"requirementIds":["5.3-10"],"statement":"What the maker can substantiate from the cited evidence."}`. Only a nonempty statement with status `ready` is offered; keep unresolved evidence in `not-ready` files. Use the suite checkout pinned by that run.

```sh
node --import tsx src/cli.ts sign-statements --run "$OUT" --slots "$SLOTS" \
  --party-id "$PARTY_ID" --party-name "$PARTY_NAME" --out "$SIGNED"
```

`--party-name` labels the signer’s organisation default; it does not replace the subject ID recorded by the run. Use `--dry-run` to preview with a discarded throwaway key and a dry-run bundle, or `--accept-all` to skip individual prompts while keeping the final confirmation. The key for real signing stays in the signer’s config directory (mode 0600); use `--config-dir` to choose a separate one. The command checks the bundle using the suite’s own screening. A verified maker statement is **Attested**, never **Pass**; it changes no measured result. Run again with `--statements-dir "$SIGNED"` using an executor that supports maker-statement screening.

### What holds a declaration-only result open

The suite reads the complete, digest-checked published declaration. It can check duplicate names inside a selection preset (including observing no presets) and identify a connector as outside the provider-native source check. A provider-native declaration cannot prove what resource identifier the authorization server separately accepted.

Platform timestamp availability, records whose contents extend beyond their consent time, consent UI wording, and derived names across two distinct requests require independent observations. An ordinary declaration or a count of collected records cannot supply those observations. The result names the missing input or control rather than reporting a pass.
