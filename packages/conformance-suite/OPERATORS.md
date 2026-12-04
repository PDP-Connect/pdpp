# Test an authorization or resource server

Use a disposable deployment with synthetic owners and records. Some suite cases issue and revoke grants, exercise lifecycle operations, or delete records. Keep the deployment revision, enabled capabilities, test seed and adapter revision with the run. Follow [Review evidence](REVIEW.md#pin-the-deployment-and-fixture) when preparing an assessment.

Use the pinned PDPP checkout from the conformance page, Node 24.15 or later and the workspace's pnpm version. Run every command from the repository root.

## Authorization server

<!-- conformance-setup:authorization-server -->

Take the route that can exercise your deployment's normal approval and token endpoints.

- For your own deployment, create `as-target.ts` as a module that default-exports a factory returning a [TargetAdapter](src/harness/adapter.ts). Declare `roles: ["authorization-server"]`. Bind the approval, token and fixture actions to your implementation.
- For the pinned DataConnect reference, use the [reference target and boot instructions](targets/reference-implementation.json). Its automated owner approval and client registration use reference-specific routes. A run against it measures DataConnect.

For a first case with your own adapter, seed one declared stream for the synthetic owner. Return its fields in `setup`. Use `stageApproval` to open the normal owner review for the requested stream. Capture the actual issued result through `approve`. Preserve the original OAuth redemption inputs within the adapter and implement `replayLastCode` to observe the target's second token-endpoint response in that same disposable transaction. The case expects the first approval and redemption to work and the second redemption to be refused. Return observed responses without filling in missing fields. Implement `teardown` so it is safe to call before setup and cleans up any resources the factory allocated.

<!-- /conformance-setup:authorization-server -->

```sh
# Check the configuration. Expect casesRun: 0. This does not stage or approve a request.
node --import tsx packages/conformance-suite/src/cli.ts --target ./as-target.ts --check-target authorization-server
# Run the first case, then the full role.
node --import tsx packages/conformance-suite/src/cli.ts --target ./as-target.ts \
  --case AS-19/authorization-code-redemption-is-not-replayable --json as-case.json
node --import tsx packages/conformance-suite/src/cli.ts --target ./as-target.ts --json as-report.json
```

For the separate owner choice procedure, stage a normal request and observe the rendered review against the known fixture, record the decision, then read the grant issued for that same request. Capture the refusal on a fresh request. The code-redemption case above exercises issuance and token behavior. The consent screen and the owner's choices need their own observations.

### Reproduce the reference AS case

Use a clean public DataConnect checkout at the reference launcher's default pin
(`59a3fb480e7f3e2d68d46b1e4ee2cb23d505d113` for this guide). Install this repository's
workspace dependencies with its pinned pnpm. On Linux, the launcher needs
Bash, Git, Node, npm, pnpm, Python 3, curl, GNU realpath and flock. The first
install and build can need network access. If `test-sandbox` is on your PATH,
the launcher uses it to isolate the run from the network. Otherwise it runs
the loopback fixture directly. Run from the PDPP repository root:

```sh
export PDPP_DC_REF=/absolute/path/to/clean/pinned/data-connect
export PDPP_REF_AS_PORT=4401 PDPP_REF_RS_PORT=4402
LAUNCHER=packages/conformance-suite/scripts/reference-target.sh
bash "$LAUNCHER" run --out ./reference-as-original \
  --case AS-19/authorization-code-redemption-is-not-replayable
bash "$LAUNCHER" run --out ./reference-as-replay \
  --case AS-19/authorization-code-redemption-is-not-replayable \
  --match-report ./reference-as-original/report.json
bash "$LAUNCHER" run --out ./reference-full
```

The exact case can exit 2 because it leaves the rest of the role unassessed.
The last command runs the full pinned reference suite. It can exit 1 because
the [reviewed baseline](targets/reference-implementation.expected.json) includes
failures in the reference implementation. Open `report.md` to see the findings.
Keep the original report
outside the replay output directory. The launcher refuses an input that aliases
an output. Choose two free loopback ports for the first run and use the same
pair for the replay. If the first run chose ports automatically, its local
`target.json` records the pair in `asUrl` and `rsUrl`. Share the port numbers
with the report and keep the full configuration local. Each run boots, seeds and stops its
own disposable reference target and records machine reports in its output directory.

## Resource server

<!-- conformance-setup:resource-server -->

Use a disposable target that confirms Core HTTP 0.1 at its advertised query base. The pinned DataConnect example is useful for the AS exercise. Its RS uses an older HTTP contract, so the baseline fails RS-11 and leaves ordinary checks such as RS-1 and RS-2 unobserved.

Copy [the HTTP example](targets/http-target.example.json) to `rs-target.json`, or provide a module adapter if the fixture requires other setup. Remove sample streams and capabilities you did not provision. Configure the deployed base URL, target ID, version and query base. Use `${VARIABLE}` placeholders for credentials supplied through the environment.

For the first projection case, seed one stream with an independently known record and at least one field outside its primary key and first declared field. Describe its full field list in `streams`. Request the primary-key fields plus the first field from your normal grant authority. Verify that the actual issued grant leaves a field out. Supply the grant and its raw issued artifact in `grants.preprovisioned`, or use the adapter to arrange it. See [the one-stream configuration shape](examples/projection-target.json). Its token and data belong to the exercise. Replace them with your own disposable grant.

<!-- /conformance-setup:resource-server -->

```sh
# Check the configuration. Expect casesRun: 0. This does not check the seeded record or grant.
node --import tsx packages/conformance-suite/src/cli.ts --target ./rs-target.json --check-target resource-server
# Run the first case, then the full role.
node --import tsx packages/conformance-suite/src/cli.ts --target ./rs-target.json \
  --case RS-2/field-projection-not-exceeded --json rs-case.json
node --import tsx packages/conformance-suite/src/cli.ts --target ./rs-target.json --json rs-report.json
```

A configuration without issuance or revocation arrangements can still run checks that fit an existing grant. Record the skipped arrangements and any missing positive controls. Where a case requires independent record inventory, supply it from the fixture seed and approved grant.

## Read and reproduce a result

- `--check-target` validates the declared role, identity fields and adapter shape. JSON configuration resolves credential placeholders and makes no request to the deployment. A module's factory and teardown may start and stop resources. Conformance cases exercise the fixture and record the deployment's behavior.
- `--case` runs one case. A passing case can exit 2 because it leaves the role incomplete. A skipped case means the required observation was unavailable. A configuration or execution error can exit 1 without a report.
- After repairing a failure, keep the original report and write the case rerun and full run to separate files. The full run exercises every role declared by that target.
- To reproduce a saved Core report on the same build, add `--match-report ./original.json` to either command. The runner checks the suite, Core revision, role set, target and reported deployment and fixture pins before cases run. Setup may start the disposable fixture first. The runner states the matched fields on stderr. Reports without deployment and fixture pins can only establish a match on the recorded target identity and run scope. A client-only rerun does not verify the peer endpoint. For a repaired build, use the same case ID with the new target and save a new report.
- Share the `--json` report with the fixture recipe, deployment and adapter revision, enabled capabilities and exact invocation. Remove credentials and private target paths from the shared recipe. Keep files from `--private-diagnostics` private.
