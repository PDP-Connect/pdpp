# PDPP conformance for the Vana Personal Server

This directory assesses the Personal Server as a PDPP authorization server and resource server with the public PDPP
conformance suite ([PDP-Connect/pdpp](https://github.com/PDP-Connect/pdpp), `packages/conformance-suite`). The
Personal Server runs its own AS (`/pdpp/v1/*`) and RS (`/v1/*`) on one origin. Vana Account
(`apps/account` in [vana-com/unity-surfaces](https://github.com/vana-com/unity-surfaces)) is the owner's consent
screen in front of the AS, so the run boots both.

PDPP has no reference implementation. The Personal Server is a product under assessment, and a Fail here is a
result about the product, not about PDPP.

## What each side owns

This directory holds what the Personal Server owns: the version 3 kit in `v3/` (its declaration, its parameters and
the launcher that boots the server with Account in front of it), the launchers that `v3/launch` runs, its plan
(`docs/`), the signing of the operator's statements, and the reports. The suite owns the cases, the stand-in peers,
the target it builds from the kit, the run command and the result format.

## Run it

From a clean checkout of this repository:

```sh
conformance/scripts/vana-account.sh fetch                  # Account at ACCOUNT_COMMIT, once; prints its folder
kit=$PWD
suite=$(. conformance/suite.env && curl -fsSL "https://raw.githubusercontent.com/PDP-Connect/pdpp/$PDPP_SUITE_COMMIT/packages/conformance-suite/scripts/fetch.sh" | bash -s -- conformance/suite.env)   # the suite at PDPP_SUITE_COMMIT, once; prints its folder
(cd "$suite" && node --import tsx src/cli.ts run --product "$kit/conformance/v3" --executor suite --out /absolute/path/to/empty/out)
```

The suite's `run` starts the server and
Account through `v3/launch`, runs its cases against them, stops them and writes one result folder (`run.json`,
`assessment.json`, `assessment.md`, the evidence pack under `evidence/`, the suite's console output). It assembles
`v3/parameters.base.json` and `v3/parts/*.json` into the parameters itself. `--select IDS` runs only those records or
cases; `compare A B` compares two result folders; `assemble v3` prints the assembled parameters (the suite's
`docs/run-command.md` has every option). Exit codes are the run command's: 0 complete pass, 1 a failure, 2 incomplete
evidence, 64 refused or usage, 70 the product did not start, 75 cleanup not confirmed.

The launcher reads Account from `~/.cache/pdpp-conformance/unity-surfaces-<ACCOUNT_COMMIT>`; another folder goes by
`--pass-env VANA_ACCOUNT_CHECKOUT`, and `--pass-env VANA_PS_COMMIT` assesses a Personal Server commit other than
`PERSONAL_SERVER_COMMIT` (the suite hides a passed value in the result folder).

It needs git, Node with pnpm (corepack) and npm, Node 24 for Account (on PATH or installed by mise), docker, openssl,
flock, curl and python3. It needs no Doppler and no secret: Account runs on its own with a disposable database.

Run this directory's own tests, or typecheck it, on that suite checkout:

```sh
"$suite/scripts/kit-test.sh" conformance          # all of test/*.test.ts
"$suite/scripts/kit-test.sh" conformance --tsc
```

## Cloud runner

The offload machines call the suite's `scripts/measure-kit.sh` at the suite pin: the suite's `run` on a scratch copy of
this checkout at `--kit-ref`, with the product pin in `v3/parameters.base.json` set to that commit and a check that the
source holds no suite control header name. Vana's values:

```sh
measure-kit.sh --kit-repo PS_CLONE --kit-ref SHA --suite-ref SHA --out DIR (--full | --group FILE) \
  --pass-env VANA_ACCOUNT_CHECKOUT --pass-env VANA_PS_COMMIT \
  --set-env 'VANA_ACCOUNT_CHECKOUT=${PDPP_SUITE_CACHE}/unity-surfaces-${ACCOUNT_COMMIT}' --set-env 'VANA_PS_COMMIT=${KIT_REF}'
```

## How it fits together

- `suite.env` pins three commits: the suite (`PDPP_SUITE_COMMIT`), the Personal Server under test
  (`PERSONAL_SERVER_COMMIT`) and Account (`ACCOUNT_COMMIT`).
- `v3/declaration.json` says what the server offers; `v3/parameters.base.json` and `v3/parts/*.json` say how to reach it
  (routes, pages, clients, identities, timings): the suite merges them at the start of a run. `v3/PENDING.md` lists what is
  written but not yet in effect.
- `v3/launch` is the launcher the suite runs (`up`, `down`, `release`). `up` runs `scripts/vana-target.sh up` and
  `scripts/vana-account.sh up` and writes the credentials the suite reads; `up --config` applies the configuration a
  case needs (a confidential client, or a stored-state fault made by `v3/hooks/life/state-fault.mjs` between two boots).
- The suite's `scripts/fetch.sh` fetches the suite once (`git fetch --depth 1`) into `~/.cache/pdpp-conformance/<commit>`
  (override with `PDPP_SUITE_CACHE`) and installs its dependencies with pnpm.
- `scripts/vana-target.sh` builds `PERSONAL_SERVER_COMMIT` from this clone's objects in a private detached worktree
  under its state directory (it never writes to this checkout), generates the boot file with the fixture sources in
  `v3/server-declarations/`, boots the server, and on `stop` ends only the PID it recorded. The suite seeds its own
  records.
- `scripts/vana-account.sh` starts a disposable Postgres container, runs Account's migrations, starts `next dev`
  under Node 24 with only the environment names it lists, starts the Gateway fake (`scripts/vana-gateway-fake.mjs`,
  the one answer Account asks a Gateway: which server the owner has), and writes the rows a sign-in leaves behind: a
  user, a wallet and a session (Account keeps the SHA-256 digest of the session token). It fails if `/pdpp/authorize`
  redirects the owner to `/login`. Account's sign-in (Privy) is the one step it replaces.
- `docs/vana-personal-server.md` is the assessment plan. `docs/account.md` records why Account is the consent screen
  in front of the AS rather than a target alone.
- `reports/` holds an earlier run at earlier pins, made with the target module this directory had before `v3/`.

## Sign the operator's statements

Until the suite checks version 3 statements (statements carrying their ties and digest pins), a result folder from
the suite's `run` writes no `subject-pins.json` and takes no `--statements-dir` here, so what follows signs runs of the earlier
kit only. `scripts/declaration-slots.mjs` is gone; the items in `statements/declarations/` stay as written.

Some requirements only the operator can state. After a run, `conformance/sign-statements.sh --run RUNDIR` lets a named
responsible person review each ready statement (accept, skip or quit), signs the accepted ones with an Ed25519 key kept under
`~/.config/pdpp-conformance` (mode 0600, created on first use, never in a repository), and checks them with the suite's own
screening against the run's report. The run records the SHA-256 of the Personal Server build, the Account build and the
configuration in `RUNDIR/subject-pins.json`; a statement is signed for exactly those pins, so a different build voids it and
the command offers the same review again. Pass the output directory to the suite's `run` with statements: a verified statement is
listed as attested, never as a pass, and changes no measured result. `--dry-run` signs with a throwaway key it deletes. The
statement texts are in `statements/slots/`.

A judged reading of the product's own words is also a statement. When a case cannot decide a rule from a product reply (for
example whether the owner's delete notice states the stop-use duty), it reports "statement pending" and keeps the exact words
it captured with their SHA-256. `sign-statements.sh` reads them from the run's joined report (`--report`), shows each text and
the question asked of it, and signs one statement per text and question, carrying the digest. The statement closes the record as
"attested" only for those exact words: if the product serves other words, the digest differs and the statement closes nothing.
Nothing is read for you: with no joined report there are no reading statements to sign.

The same review covers the "not offered" PICS answers as declaration items (`statements/declarations/`, made from the
declaration table by `scripts/declaration-slots.mjs --table FILE`). A signed item says "Vana's Personal Server does not offer
<feature> on this deployment" and lists the tests it closes as does-not-apply; it goes to `DIR/declarations.json`, apart
from `statements.json`. `node scripts/sign-statements.mjs --verify-declarations DIR --run RUNDIR` prints `{test id: feature}`
for every test closed by a validly signed item for that run's pins, and `{}` for anything unsigned, void, expired or edited.
When earlier signatures are void only because the pins changed, items whose shown text and evidence are byte-identical are
re-signed after one confirmation; changed and new items are shown one at a time.

A declaration item may close only a test the pinned suite ties to its feature, and never a test the run recorded a pass or a
fail for. The signing command refuses the whole step, and signs and writes nothing, when an item lists a test that is not tied
or that has a recorded pass or fail; it prints each refused test with its feature and the reason. The suite ties a test to a
feature through the Core record it cites: the record's trigger must be one that the suite's `src/run/flip-decl-statements.ts` lists for the
feature (its `FEATURE_TIES` table maps feature names to the suite's trigger names; a feature with no entry is refused, and a
feature is never read from a test id). `--verify-declarations` applies the same check, so it needs the suite: pass `--suite DIR`
(or set `PDPP_SUITE_DIR`), or it closes nothing.

## Moving the Personal Server pin to this checkout

`PERSONAL_SERVER_COMMIT` in `suite.env` pins `05d57c8d62`, the same commit as `subject.pins.product` in
`v3/parameters.base.json`. An earlier pin, `31958b7054` (v1.52.1), is the commit the suite's earlier in-repository
target assessed. To assess the code beside this directory instead, set
`PERSONAL_SERVER_COMMIT=self` in `suite.env`: the launcher then builds this checkout's `HEAD`, so commit first.
Uncommitted changes are not under test. Read each moved outcome before committing the new report: a new Fail is a
product finding, and a new Not verified names an input the launcher or target no longer supplies.

This code came from the PDPP repository, where it was Apache-2.0 licensed. Each file keeps its notice.
