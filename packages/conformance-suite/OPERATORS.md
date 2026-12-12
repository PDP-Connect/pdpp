# Test an authorization or resource server

Use a disposable deployment with synthetic owners and records. Some suite cases issue and revoke grants, exercise lifecycle operations, or delete records. Keep the deployment revision, enabled capabilities, test seed and adapter revision with the run. Follow [Review evidence](REVIEW.md#pin-the-deployment-and-fixture) when preparing an assessment.

Use the pinned PDPP checkout from the conformance page, Node 24.15 or later and the workspace's pnpm version. Run every command from the repository root.

## Resume after an unconfirmed kit cleanup

`pdpp-conformance run` uses `--lock FILE` if supplied, then `PDPP_MEASURE_LOCK`, then `$XDG_STATE_HOME/pdpp-conformance/measure.lock`. If `XDG_STATE_HOME` is unset, it uses `$HOME/.local/state`. Sharded runs append `.slot-0`, `.slot-1`, and so on to the base lock path. Each lock path protects its own runs. A different lock name or shard has its own cleanup marker, even for the same target. Changing only `--out` keeps the same lock.

When a run reports pending cleanup, use the state and receipt paths in the message to identify the earlier run. Verify that its process groups are empty and its launcher has torn down the deployment. Then acknowledge that run with `pdpp-conformance run --acknowledge-cleanup /path/to/provenance.json --lock /path/to/measure.lock`. Use the exact receipt path from the message even if the file could not be written. For a shard, pass the lock path with its `.slot-N` suffix.

## Authorization server

Take the route that can exercise your deployment's normal approval and token endpoints.

- For your own deployment, create `as-target.ts` as a module that default-exports a factory returning a [TargetAdapter](src/harness/adapter.ts). Declare `roles: ["authorization-server"]`. Bind the approval, token and fixture actions to your implementation.
- For a product whose target already lives in its own repository, use that repository's launcher. It runs a pinned commit of this suite against the product ([docs/targets/README.md](docs/targets/README.md)).

For a first case with your own adapter, seed one declared stream for the synthetic owner. Return its fields in `setup`. Use `stageApproval` to open the normal owner review for the requested stream. Capture the actual issued result through `approve`. Preserve the original OAuth redemption inputs within the adapter and implement `replayLastCode` to observe the target's second token-endpoint response in that same disposable transaction. The case expects the first approval and redemption to work and the second redemption to be refused. Return observed responses without filling in missing fields. Implement `teardown` so it is safe to call before setup and cleans up any resources the factory allocated.

```sh
# Check the configuration. Expect casesRun: 0. This does not stage or approve a request.
node --import tsx packages/conformance-suite/src/cli.ts --target ./as-target.ts --check-target authorization-server
# Run the first case, then the full role.
node --import tsx packages/conformance-suite/src/cli.ts --target ./as-target.ts \
  --case AS-19/authorization-code-redemption-is-not-replayable --json as-case.json
node --import tsx packages/conformance-suite/src/cli.ts --target ./as-target.ts --json as-report.json
```

For the separate owner choice procedure, stage a normal request and observe the rendered review against the known fixture, record the decision, then read the grant issued for that same request. Capture the refusal on a fresh request. The code-redemption case above exercises issuance and token behavior. The consent screen and the owner's choices need their own observations.

### Replay one case against the same deployment

To check a repair, or to show another reviewer the same observation, rerun one case with `--case` and pass the first run's report with `--match-report`. The suite refuses to run when the target or its fixture differs from the one that report names. Keep the original report outside the new run's output directory, and boot the deployment on the same loopback ports as the first run: the report's identity covers them. A product launcher passes both options through to the CLI.

## Resource server

Use a disposable target that confirms Core HTTP 0.1 at its advertised query base.

Copy [the HTTP example](targets/http-target.example.json) to `rs-target.json`, or provide a module adapter if the fixture requires other setup. Remove sample streams and capabilities you did not provision. Configure the deployed base URL, target ID, version and query base. Use `${VARIABLE}` placeholders for credentials supplied through the environment.

For the first projection case, seed one stream with an independently known record and at least one field outside its primary key and first declared field. Describe its full field list in `streams`. Request the primary-key fields plus the first field from your normal grant authority. Verify that the actual issued grant leaves a field out. Supply the grant and its raw issued artifact in `grants.preprovisioned`, or use the adapter to arrange it. See [the one-stream configuration shape](examples/projection-target.json). Its token and data belong to the exercise. Replace them with your own disposable grant.

```sh
# Check the configuration. Expect casesRun: 0. This does not check the seeded record or grant.
node --import tsx packages/conformance-suite/src/cli.ts --target ./rs-target.json --check-target resource-server
# Run the first case, then the full role.
node --import tsx packages/conformance-suite/src/cli.ts --target ./rs-target.json \
  --case RS-2/field-projection-not-exceeded --json rs-case.json
node --import tsx packages/conformance-suite/src/cli.ts --target ./rs-target.json --json rs-report.json
```

A configuration without issuance or revocation arrangements can still run checks that fit an existing grant. Record the arrangements you left out and any missing positive controls; the cases that need them report Not run. Where a case requires independent record inventory, supply it from the fixture seed and approved grant.

## Read and reproduce a result

- `--check-target` validates the declared role, identity fields and adapter shape. JSON configuration resolves credential placeholders and makes no request to the deployment. A module's factory and teardown may start and stop resources. Conformance cases exercise the fixture and record the deployment's behavior.
- `--case` runs one case. A passing case can exit 2 because it leaves the role incomplete. A Not run case needs something first, and its reason says what; an Inconclusive case ran and did not decide, so run it again; an Error means the suite or the adapter broke. A configuration or execution error can exit 1 without a report.
- After repairing a failure, keep the original report and write the case rerun and full run to separate files. The full run exercises every role declared by that target.
- To reproduce a saved Core report on the same build, add `--match-report ./original.json` to either command. The runner checks the suite, Core revision, role set, target and reported deployment and fixture pins before cases run. Setup may start the disposable fixture first. The runner states the matched fields on stderr. Reports without deployment and fixture pins can only establish a match on the recorded target identity and run scope. A client-only rerun does not verify the peer endpoint. For a repaired build, use the same case ID with the new target and save a new report.
- Share the `--json` report with the fixture recipe, deployment and adapter revision, enabled capabilities and exact invocation. Remove credentials and private target paths from the shared recipe. Keep files from `--private-diagnostics` private.
