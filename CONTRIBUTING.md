# Contributing to PDPP

Thanks for your interest in PDPP. This project is a protocol plus a forkable
reference implementation, so contributions range from protocol-text edits to
docs and the public site.

Two kinds of contribution now start in a different repository:

- **Connector source** lives in
  [`PDP-Connect/data-connectors`](https://github.com/PDP-Connect/data-connectors).
  This repository no longer carries a copy. Open connector pull requests there.
  For the runnable mechanics — how to run a connector, validate manifests, and
  what the registry currently contains — see that repository's
  [`packages/polyfill-connectors/CONNECTORS.md`](https://github.com/PDP-Connect/data-connectors/blob/main/packages/polyfill-connectors/CONNECTORS.md).
- **Reference-implementation code** lives under `reference-implementation/`;
  **console code** lives under `apps/console/`, both in
  [`PDP-Connect/data-connect`](https://github.com/PDP-Connect/data-connect).

This guide applies to human and AI contributors alike. It distills the durable
conventions for working in this repo: the spec-first workflow for protocol and
contract changes, test expectations, and pull-request conventions.

## Ground rules

- **No personal data in the repo.** Do not commit private names, personal
  handles, private absolute paths, or third-party personal references in docs,
  code, fixtures, or reports. Use role-neutral labels (`the owner`, `an
  operator`, `your-pdpp-host.example.com`) unless a real value is explicitly
  approved.
- **Connector fixtures are captured and scrubbed in
  `data-connectors`.** Raw captures of live connector runs never leave your
  machine, and turning one into a contributed fixture is a deliberate,
  separate act that ends in a human review of the scrubbed output — the
  deterministic scrubber is a conservative first pass, not a guarantee. That
  workflow now belongs to the repository that owns connector source; see
  [`packages/polyfill-connectors/docs/connector-authoring-guide.md`](https://github.com/PDP-Connect/data-connectors/blob/main/packages/polyfill-connectors/docs/connector-authoring-guide.md)
  there.
- **Respect the authority order.** This repo has a strict authority order:
  1. Root PDPP specs (`spec-*.md`) define normative protocol semantics.
  2. Code and tests define what the current reference implementation actually
     does.

  Public web spec pages are downstream copies of the root specs; `pnpm
  spec:check` enforces parity.
- **Mind the voice.** Before writing or editing prose in any spec, design note,
  README, site copy, operator/dashboard string, or release note, read
  [`docs/reference/voice-and-framing.md`](docs/reference/voice-and-framing.md). It keeps
  PDPP-as-protocol above OAuth/RAR, separates Core from Collection Profile from
  reference implementation from operator console, and lists phrasings to avoid.
- **Run the spec prose gate.** Edits to a root `spec-*.md` are checked in two
  passes. `pnpm spec:prose` runs `scripts/spec-prose-lint.mjs`, which fails on
  six mechanical faults: prose hard-wrapped mid-sentence, a lowercase RFC 2119
  key word governing a protocol role (RFC 8174 gives those no normative force),
  a capitalized key word inside a note (notes are informative, so the
  requirement would be unenforceable), a sentence over 40 words, filler and
  meta-commentary, and a paragraph duplicated within the file. `pnpm
  spec:prose:fix` rejoins hard-wrapped prose and changes nothing else; the other
  five faults need a decision about meaning, so the tool will not guess. The
  `spec-prose-gate` GitHub Actions job runs the same linter on the spec files a
  pull request touches, **as a ratchet**: `hard-wrap` always fails, because
  `spec:prose:fix` repairs it mechanically and changes no word, but the five
  judgment rules fail only on a finding your pull request introduced. The job
  lints the same files as of the merge-base to build a baseline, and prints a
  finding already in that baseline as a warning. So `pnpm spec:prose` run by
  hand reports more than the job fails on — the specs carry pre-existing
  findings of every judgment kind, and clearing one means rewriting a normative
  sentence, which is a spec editor's decision that needs its own review rather
  than a blocker on unrelated work. Fix what you introduce; leave the backlog to
  a dedicated editorial pass. The second pass is a judged read against
  [`docs/reference/spec-writing-rubric.md`](docs/reference/spec-writing-rubric.md),
  ten criteria — each with a one-line test and the standard it comes from —
  covering what a regex cannot decide, such as whether an obligation names the
  role that bears it and whether a registry section documents its registration
  policy.

## AI assistance

Building with AI is welcome. If AI helped meaningfully, add `Assisted-by: AI`
to each assisted commit and as a standalone final line in the pull request
description so reviewers can calibrate their scrutiny; a local hook can add the
commit trailer for you (`.github/hooks/prepare-commit-msg`). It is
vendor-neutral and sits alongside your DCO sign-off. We review contributions on
whether they are good, not how they were made.

## Design decisions

Record protocol-level decisions in the existing root `spec-*.md` documents and
`design-notes/`. Explain implementation changes in the pull request. Keep the
relevant specifications and code consistent.

## Building and testing

Install dependencies with `pnpm install` from the repo root (this is a pnpm
workspace).

Common commands:

```bash
pnpm site:dev                         # docs and marketing site (apps/site), port 3001
pnpm spec:check                       # root-spec / web-spec parity
pnpm test:fast                        # affected-only tests for the edit loop; never a gate
pnpm test-accounting:check            # the full test gate: every suite, with receipts
```

The reference implementation (server, CLI, and its tests) no longer lives in
this repository; see the `PDP-Connect/data-connect` link below.

CI runs on pull requests only when they target `main`, so run each suite you
changed once with `CI=true` before you push: CI skips the local two-file test
concurrency, and a test that only passes with it fails only in CI.

### Test scratch containment

Use `pnpm test:scratch -- <command> [args...]` for supported ad hoc test or
host-writing verification commands. Canonical repository test aliases and
reviewed CI test commands enter this boundary automatically. It creates one
private, command-scoped host scratch root, passes it to ordinary descendants
through the normal temporary-directory environment, and removes the verified
root after normal completion, failure, SIGINT, or SIGTERM.

The test launcher also runs each command through the vendored `test-sandbox`.
On hosts with systemd and working bubblewrap, runs share `agent-tests.slice`
limits and get private `/tmp` and loopback-only networking while retaining host
PID visibility. One JSON enforcement and resource receipt goes to stderr per
run. When either tool is unavailable, the receipt states which limits still
apply; set `TEST_SANDBOX_REQUIRE=1` to require both.
`TEST_SANDBOX_DISABLE=1` bypasses the sandbox for diagnosis while retaining
scratch ownership and cleanup.

The wrapper preserves the exact child exit code and signal semantics. If a
successful child leaves a root that cannot be verified and removed, the wrapper
fails with infrastructure code 74 rather than reporting success. SIGKILL, OOM,
host failure, detached descendants, container/service state, explicit external
storage roots, and hard-coded paths that are not part of a reviewed migration
remain outside the immediate-cleanup guarantee; verified stale roots are
recovered conservatively by a later owner.

A raw `node --test`, `tsx file.test.ts`, or direct shell command is an
intentional bypass unless you invoke it through `pnpm test:scratch -- ...`.
Do not set a global login-shell `TMPDIR` or delete ambient `/tmp`/`TMPDIR` to
compensate. Keep per-test `t.after()`/`try/finally` cleanup for prompt local
release, and do not move reviewed container paths or the shared dynamic n.eko
flock into invocation scratch.

See the [self-host quickstart](docs/operator/selfhost-quickstart.md) for the
full local and Docker workflows, and the
[reference implementation README](https://github.com/PDP-Connect/data-connect/blob/main/reference-implementation/README.md)
in `PDP-Connect/data-connect` for the reference-implementation workflows.

The [testing policy](docs/reference/testing-policy.md) says which test command
to run when, how test runs are isolated on a shared host, and what they cost. It
also defines oracle selection, fixture and live-service rules, profile-gated
evidence, test changes, and the coverage/mutation/selection strategy.
`test-accounting.manifest.json`, runners, and CI remain the executable suite
authority.

## Pull request conventions

- **Branch and PR.** All changes to protocol text, the reference
  implementation, and the site go through public pull requests.
- **Conventional Commits.** Commit messages follow
  [Conventional Commits](https://www.conventionalcommits.org/). `fix:` creates
  a patch release and `feat:` creates a minor release; commits that do not
  follow the format do not release. Breaking-change markers are reserved for
  the intentional 1.0 milestone. See
  [`docs/reference/package-release-policy.md`](docs/reference/package-release-policy.md).
- **Keep specs and code in lockstep.** Update the relevant specifications
  alongside code that changes their contracts.
- **CI and merge gate.** Every pull request into `main` must pass the required CI checks. Pull requests into an integration branch (for example `testeng/integration`) do not trigger the pull-request workflows, including the test gate; they are gated by the local oracle (the changed suites through `pnpm test-accounting:check` or the accounting authority) and an independent review, and CI runs on the batch pull request into `main`. To run one workflow on such a branch, use `gh workflow run <workflow>.yml --ref <branch>`.
  Before pushing, run the focused tests and signoff gates required for the
  changed behavior; run `pnpm spec:check` when root or public spec parity is in
  scope. See the testing policy and `docs/reference/ci-mode.md`.

## Developer Certificate of Origin (DCO)

Contributions to this project require a **Developer Certificate of Origin**
sign-off. The DCO is a lightweight statement that you wrote the contribution or
otherwise have the right to submit it under the project's licenses. It is *not*
a copyright assignment. The full text is at
[developercertificate.org](https://developercertificate.org/).

To sign off, add a `Signed-off-by` trailer to each commit message with your real
name and email:

```
Signed-off-by: Jane Doe <jane.doe@example.com>
```

Git adds this automatically when you commit with the `-s` flag:

```bash
git commit -s -m "feat: add the thing"
```

The name and email in the sign-off must match the commit author. By signing off,
you certify the statements in the DCO for that contribution. Pull requests whose
commits are not signed off will be asked to add the sign-off before merge (you
can amend existing commits with `git rebase --signoff <base>`).

## Code of Conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md). By
participating, you agree to uphold it. Report unacceptable behavior through the
private channel described in [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md).

## Governance

Maintainers and their scopes are listed in [`MAINTAINERS.md`](MAINTAINERS.md).
For root protocol specifications, active maintainers act as editors for the
current draft. Maintainer changes are proposed through pull request. This
project is developed at **PDP-Connect**, a lab at LF Decentralized Trust; see
the "Governance & stewardship" section of the [README](README.md) for the
stewardship model, and [`GOVERNANCE.md`](GOVERNANCE.md) for the programme.

## If you are unsure

Ask which existing spec document or design note owns a protocol decision before
inventing scope. Explain implementation tradeoffs in the pull request.
