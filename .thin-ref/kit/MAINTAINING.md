# Keeping the published conformance result true

> The kit now runs through `v3/` and the suite's `run` command (README). The published-result check
> (`scripts/published-result.mjs` and its workflow), the page data (`page-data.sh`), the parallel run (`measure-par.sh`) and
> the statements screening (the suite's `run` with statements) were part of the earlier kit and are gone until the suite offers them;
> the steps below that name them describe the earlier kit.

The published result for the Personal Server is a measurement of one build, through one Account build, against one release
of the PDPP suite, on one date. It stays true only while those four things stay the same. This page says when it must be
redone, how to redo it, who may sign it, and how a rule moves between the four ways the report can treat it.

## When the result must be redone

A change to anything the result names voids it. It is not "a little out of date": until it is measured again, the page may
not say the new release conforms.

| Change | Why it voids the result | What shows it |
|---|---|---|
| A Personal Server release, or any change under `packages/`, `package.json`, `package-lock.json` or `tsconfig*.json` | The signed statements and the measurement describe one tree. The kit's signature covers exactly these paths (`PRODUCT_PATHS` in `scripts/subject-pins.mjs`). | `node conformance/scripts/published-result.mjs` lists the files that changed since the published commit |
| A Vana Account release (the consent screen in front of the Personal Server) | The run measures the Personal Server through Account; a new Account build is a different subject. | The published `provenance.json` names the Account commit; compare it with the one in the release |
| A new PDPP suite release, or a new Core version | New or changed tests can fail what passed before. The result names the suite commit in `suite.env`. | `published-result.mjs` reports "pins moved" when `suite.env` and the published result disagree |
| The signed statements are older than their validity period | A statement is a person's word at a point in time. | `published-result.mjs` reports "expired" and gives the date |

The validity period is 90 days. That is the default of `sign-statements.sh --days` (the longest it allows is 365). Prior art
sets no common number: OpenID Connect and FIDO certify one exact deployment and have no expiry, so a change voids the
certificate rather than a date; Kubernetes conformance is per release and renewed yearly; the CNCF programme is per product
version. The rule copied here is theirs: the result names the exact version and date, and a change to the tested
implementation voids it. The 90 days is only a backstop for a result nobody has touched, and it is not part of the claim.

Two things are checked for you, and only warn:

- Pull requests that touch `conformance/` or `packages/` run the kit's own tests (`.github/workflows/conformance-kit.yml`).
- Pull requests into `main` and release tags run `published-result.mjs` (`.github/workflows/conformance-published-result.yml`).
  On a pull request it warns. On a release tag it fails when the verdict is anything but "the published result describes this
  code". It reads repository files only, so it needs no secret.

Release tags that `semantic-release` pushes with `GITHUB_TOKEN` do not start tag workflows. To block a release, add
`node conformance/scripts/published-result.mjs --strict --annotate` to the release job before `npx semantic-release`.
That change is not made here: the release workflow is the maintainers' to edit.

## Re-measuring

1. Pin what you will measure. Set the three commits in `conformance/suite.env` (suite, Personal Server, Account). The Account
   repository is private (`vana-com/unity-surfaces`), so this step needs someone with read access to it.
2. Run the suite's `run --product conformance/v3` (README). It builds the Personal Server and Account at those commits, runs the suite and writes
   `report.json`, `assessment.json`, `provenance.json` and `subject-pins.json`. A full run takes hours; the one-command form is
   unsharded. `conformance/measure-par.sh` runs it in parallel groups on one machine.
   `.github/workflows/conformance-full-run.yml` runs the same command on a hosted runner, by hand or weekly. It does not sign.
   It needs one repository secret, `UNITY_SURFACES_READ_TOKEN`, a read-only token for the Account repository, and it states
   plainly that it did not run when the secret is missing.
3. Read the differences against the last published result before anything else. A rule that passed and now fails is a product
   finding: fix the product or report it. It is never closed by a statement (see below).
4. Sign what only a person can state: `conformance/sign-statements.sh --run RUNDIR`. See
   [Who signs](#who-signs). Then run the suite's `run` again, or the assessment step alone, so the
   report lists the verified statements as attested.
5. Count and write the page data. The join of the shard packs and the count (`headline.json`: required rules, proven,
   not proven and the cause of each) are still made by the maintainer's own tooling outside this repository. They are the
   two inputs to the next command and are not in the kit.

   ```sh
   conformance/page-data.sh --run NAME --page page.json --headline headline.json \
     --shards-glob DIR/NAME --out OUTDIR [--signed SIGNEDDIR] [--admit-out FILE]
   ```

   It writes `assessment.json`, `provenance.json` and `suite.env` into `OUTDIR` and stops, writing nothing the page can read,
   if the shards disagree about the commits, a measured tree was dirty, no Account decision was recorded, or the count differs
   from the records. For the run `final-12142151` its output is byte-identical to the data the page was published from.
6. Publish. Copy `assessment.json` and `provenance.json` from `OUTDIR` into `conformance/reports/` and commit them with the
   `suite.env` of step 1, so the repository states which result is current. `published-result.mjs` reads exactly these three
   files (`conformance/reports/assessment.json`, `conformance/reports/provenance.json`, `conformance/suite.env`).
   Then in the `vana-website` checkout run the command `page-data.sh` prints:

   ```sh
   pnpm pdpp:refresh --report-dir OUTDIR --version <release tag> --product-commit <Personal Server commit>
   ```

   The website step refuses a report whose suite revision is not the one in `suite.env`, or whose assessed commit is not the
   `--product-commit` given.

`conformance/reports/` today holds an older unsigned run at other pins, so `published-result.mjs` answers "unsigned" until
step 6 is done with a signed run.

## Who signs

A statement is signed by an accountable person at Vana, for the pins of that run, using a key that stays on that person's
machine under `~/.config/pdpp-conformance`. The signing command shows each statement and its evidence and asks that person to
accept or skip it. No automated process signs, and the key never goes into a repository, a workflow or a secret. A workflow in
this repository may measure; it never signs.

A signature is for exact pins. A different Personal Server or Account build voids it, and the command offers the same review
again. Items whose shown text and evidence are byte-identical can be re-signed after one confirmation; changed and new items
are reviewed one at a time.

## How a rule moves between treatments

The report treats each required rule in one of four ways. The suite decides which, from what the run recorded and what is
signed. Nobody sets it by hand.

| Treatment | Meaning | How a rule gets here |
|---|---|---|
| Measured | A test ran against the product and passed or failed. | The default for every rule the PICS answers select. |
| Attested | The test cannot decide it; a named person states it. Listed as attested, never as a pass. | A signed statement for this run's pins (including a signed reading of the product's own words, bound to their digest). |
| Declared not offered | The product does not offer the optional feature, so the tests tied to it do not apply. | A "not offered" PICS answer in `vana-personal-server.target.json` and a signed declaration item (`statements/declarations/`), for tests the suite ties to that feature. |
| Not applicable | The rule is for the other role, or the PICS answers make it not apply. | The suite, from the PICS answers and the role under test. |

Rules for moves:

- A measured failure is never overridden by a statement or a declaration. The signing command refuses a declaration item that
  lists a test with a recorded pass or fail, and refuses one that lists a test the suite does not tie to the feature.
- A statement closes a record only as attested and changes no measured result.
- A judged reading closes the record only for the exact words it was signed over. If the product serves other words, the
  digest differs and the statement closes nothing.
- A declaration that expired, was edited, or was signed for other pins closes nothing; the tests are not-run again and count
  against the result.

## Adding a feature the product now offers

1. Change the answer in `conformance/DECLARATION.md` (from "Not offered" to "Offered", with the product evidence as
   `file:line`) and in the `pics` items of `conformance/vana-personal-server.target.json` (`"answer": true`).
2. Delete its declaration item from `conformance/statements/declarations/`. Without it nothing closes the feature's tests as
   does-not-apply, so the suite selects and measures them.
3. If the kit has no case for the newly selected tests, they report not-run or not-verified and count as not proven. Add the
   case, or leave them visibly open; do not sign a statement to hide them.
4. Re-measure (above). If the feature is off in the shipped configuration but implemented, keep it offered and measure it in a
   second configuration with it switched on: add an entry to `conformance/second-configurations.json` and the result carries
   that label on the page.

The reverse (a feature removed) is a declaration: change the answer to "Not offered", add the declaration item with its
evidence, and have the accountable person sign it.

## The commands, in one place

| Need | Command |
|---|---|
| Does the published result still describe this code? | `node conformance/scripts/published-result.mjs` (add `--strict` to exit non-zero, `--json` for data) |
| Run the kit's tests | `SUITE_DIR/scripts/kit-test.sh conformance` (add `--tsc` for the type check) |
| Measure | the suite's `run` (README) |
| Sign the statements | `conformance/sign-statements.sh --run RUNDIR` |
| Page data from a run | `conformance/page-data.sh ...` |
| Update the page | `pnpm pdpp:refresh --report-dir OUTDIR ...` in `vana-website` |

What is not in the kit yet: the join of the shard packs into one page view, and the count (`headline.json`). Both are
workstation scripts. Until they move here, step 5 cannot be redone from this repository alone.
