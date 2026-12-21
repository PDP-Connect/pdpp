<!--
Copyright The PDP-Connect Contributors
SPDX-License-Identifier: Apache-2.0
-->

# Test your PDPP implementation

Use the suite against a test deployment of your server, client, or connector. The result covers the pinned Core text, the roles you declare, and the cases the suite can observe. It is not a certificate for the whole product.

1. **Know what a result says.** Pass means the tested examples passed. Fail means the suite observed a contradiction. Not run means a required input, fixture, or control was missing. Inconclusive means the case ran but its evidence did not decide the rule. Not applicable means evidence shows the Core condition does not apply. See the [verdict model](verdict-model.md).

2. **Write a kit.** A kit is a folder with a `declaration.json` saying what the product implements, parameters binding its addresses, routes, and fixtures, and a launcher that starts and stops the test instance. The suite owns the cases and decides the verdicts. Use disposable state and test credentials. Follow the [adapter contract](adapter-contract.md) for the file formats and launcher verbs.

3. **Copy the closest kit.** Keep the parts that match your role and replace the parts that describe the example product.

   - **Authorization and resource server:** [PDP-Connect/data-connect](https://github.com/PDP-Connect/data-connect/blob/d4f7f1defe47254e454ae9166f3df5b332ad0a9c/conformance/v3/README.md) starts a throwaway server for both roles. Its kit assembles `parameters.base.json` and `parts/*.json`.
   - **Client:** Start with the [client example](../examples/adapter-3/client) and [client smoke steps](../README.md#3-client-kit-quickstart). The suite provides the peers and drives the client's sign-in, authorization, and read routes.
   - **Connector or declaration publisher:** [PDP-Connect/data-connectors](https://github.com/PDP-Connect/data-connectors/blob/dbba468a3feb921f7cc05ddefec72a3dbdb3b4e6/conformance/v3/README.md) generates one kit per published connector. A declaration check does not execute a connector. Use its iCal fixture as a collection example if you also want to test collection behavior.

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

5. **Gate changes in CI.** Run the same pinned measurement on each change. Require complete receipts before publishing a new comparison. Commit a reviewed baseline from a trusted run and compare by role and record ID (also by connector for a collection of kits). Fail on a lost pass or a new fail; keep known failures and evidence gaps visible without calling them passes. Compare like suite pins and review a new baseline when the pin changes. See the [server workflow](https://github.com/PDP-Connect/data-connect/blob/d4f7f1defe47254e454ae9166f3df5b332ad0a9c/.github/workflows/data-connect-conformance.yml) and the [connector baseline instructions](https://github.com/PDP-Connect/data-connectors/blob/dbba468a3feb921f7cc05ddefec72a3dbdb3b4e6/conformance/HOW-TO-RUN.md).

6. **Ask or report a suite bug.** Use the [PDPP issue tracker](https://github.com/PDP-Connect/pdpp/issues). Include the suite and product commits, role and record ID, the command with private values removed, and the expected and observed result. Use a public assessment or minimal redacted excerpt. Do not attach credentials, private evidence packs, or the full run folder.
