# Conformance scoreboard

`scripts/scoreboard.ts` reads one finished run folder and prints a summary. It does not change the run.

Run it from `packages/conformance-suite`:

```sh
node --import tsx scripts/scoreboard.ts <results-dir>                      # text summary
node --import tsx scripts/scoreboard.ts <results-dir> --json               # same content as JSON
node --import tsx scripts/scoreboard.ts <results-dir> --lanes open.json    # open tests, grouped by reason
node --import tsx scripts/scoreboard.ts <results-dir> --expected expected.json        # check; exit 1 on any flag
node --import tsx scripts/scoreboard.ts <results-dir> --write-expected expected.json  # write a fresh list
node --import tsx scripts/scoreboard.ts <results-dir> --promotions other.json         # other promotion record
```

The folder must hold `assessment.json`, `evidence/manifest.json` and `evidence/private/results.json`.

## Words

- **Test**: one result in the run. Its id is `legacy:<case>` or `family:<case>`. The 0.2.0 runs checked here have 727 tests: 432 legacy and 295 family.
- **Finished**: outcome `pass`, `fail`, `warning` or `not-applicable`.
- **Open**: outcome `not-run`, `inconclusive` or `error`.
- **Selected requirement**: a requirement in the assessment with state `selected`. **Uncovered**: the assessment's `uncovered` state. It is shown apart from N2.

## The three numbers

- **N1, promoted tests**: finished tests that the promotion record lists, out of all tests. The record is `promotion/promoted.json` by default. It is a list of `{test, reviewer, coreLines, commit, note}`, plus `partial` and `unchecked` on a partial entry. Put the full test id in `test`, as the scoreboard prints it.
- **N2, requirements**: `mapped` is selected requirements that name at least one test, or whose evidence method is `signed-statement` and a signed statement names them (a requirement counts even if the run lacks the test). Then two counts of requirements checked by a promoted finished test, never added together. **Fully checked**: at least one mapped test is finished, listed in the promotion record and not partial, or a signed statement names the requirement (evidence method `signed-statement`). **Partly checked**: every mapped, finished, promoted test is partial. A promotion entry is partial when it has `"partial": true` and an `"unchecked"` phrase saying what the test leaves unchecked. Uncovered requirements print on their own line and are not in the ratio. The report lists each partial test with its core lines and unchecked phrase (`uncheckedParts` in `--json`).
- **N3, reviewed failures**: fail or warning tests whose entry in the `--expected` file has a non-empty `second-review`, out of all fail and warning tests. Without `--expected`, N3 is 0.

If the manifest's `commandMode` is not `full-suite`, or the run has other than one run, the scoreboard prints `PARTIAL RUN: no scoreboard numbers` in place of the three numbers. The other sections still print.

## Other sections

- **Tests by style and outcome**: a count table for legacy, family and all tests.
- **Open tests by reason**: open tests grouped by reason code, biggest group first. Each group shows a count, the first 120 characters of one reason text, and the test ids. `--lanes` writes the same groups as JSON: `[{reason, tests, example}]`.
- **Legacy tests with no requirement**: legacy tests that no selected requirement names. Each line shows the outcome.
- **Selected requirements with no test**: selected requirements with an empty `caseIds` list.

## Expected-results file

A JSON array. The shape follows the OpenID conformance suite's expected-failures files:

```json
[
  {
    "test": "legacy:RS-30/sparse-fieldset-preserves-frozen-required-data",
    "expected-result": "not-run",
    "comment": "Needs a seeded sparse projection fixture.",
    "second-review": "Reviewed by a second person on the same result."
  }
]
```

`--expected FILE` flags two kinds of problem. Only `test` and `expected-result` are compared.

- `missing`: a fail, warning, not-run, inconclusive or error test has no entry.
- `differs`: an entry names a result that is not the test's outcome in this run. A test that is not in the run has the outcome `absent`.

Exit codes: `0` when there are no flags, `1` when there are flags, `2` for a bad argument or an unreadable file.

`--write-expected FILE` writes one entry for each test that is neither pass nor not-applicable, sorted by test id. The comment is the reason text on one line, cut to 160 characters. An existing comment and `second-review` carry over only while the result is unchanged.

## Known limits

- A signed statement counts for a requirement only when it names that requirement in `recordId`, `requirementId` or `record.id`. The two full runs checked had no signed statements, so this path has no real-data test yet.
- A test with no reason code is grouped as `(no reason)`.
