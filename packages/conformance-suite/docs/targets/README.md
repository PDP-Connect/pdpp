# Targets: what the suite owns and what an implementation owns

The suite owns the cases, the stand-in peers, the target interface, the shape of an implementation conformance
statement (ICS) and the report. An implementation owns its adapter, its launcher, its ICS and its results, and keeps
them in its own repository. It runs a pinned revision of this suite against itself.

This follows how other conformance programmes split the work:

- MCP conformance publishes the suite as a package and a GitHub Action. Each SDK keeps a small adapter and runs it
  in its own CI.
- Kubernetes conformance runs the release's own tests against a vendor's cluster. The vendor keeps its product data.
- Web Platform Tests share one test corpus. Each browser keeps its expectations in its own repository.
- ISO/IEC 9646: the implementer writes and owns its ICS.

## The interface

A target is an ES module that the CLI loads by path:

```sh
pdpp-conformance --target /path/to/your/target.ts --assessment-json report.json --assessment-markdown report.md
```

The module imports the suite only through the package entry point, `@pdpp/conformance-suite` (`src/index.ts`). Its
default export is a factory that returns a `TargetAdapter`. A client target also returns a `heldData` family whose
`openClient` drives the product. Its declarations (`TargetDeclarations`) carry its ICS: the facts it states about
itself, each with a source citation, the records it declares not applicable with the condition and the evidence,
and, for a hosted client service, which part of each Core client duty is the service's and which is the app's
(`hostedClientService`, `hostedClientDuties`, built with `appDuty` and `sharedDuty`). The suite judges the
service's part through the cases the allocation names. It reports the app's part as another party's duty.

Anything not exported from the entry point is internal. It can move or change without notice.

## Running a pinned revision without a package registry

The suite is not published to npm. An implementation pins a commit of this repository and uses it as follows:

1. Fetch that commit, for example `git fetch --depth 1 <repo> <commit>`. Then run
   `pnpm install --frozen-lockfile --filter @pdpp/conformance-suite...` in the checkout.
2. In the implementation's own directory, link `node_modules/@pdpp/conformance-suite` to the checkout's
   `packages/conformance-suite`. Git must ignore that link. Node follows the link to the real path, so the target
   and the CLI share one copy of every suite module.
3. Run the CLI from the checkout with `--target` set to the implementation's module. Record the suite commit with
   the report.

For a container, build the image from `git archive <commit>` of this repository plus the implementation's own
Dockerfile.

## Where each target lives

PDPP has no reference implementation. The suite tests itself on its own stand-ins, and every product keeps its
target in its own repository.

| Target                                                                  | Lives in                     | Notes                                                                                                                                                              |
| ----------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Self-test (`--target self-test`, formerly `reference`)                  | here                         | The suite's own loopback AS and RS and fault-free family stand-ins. CI pins its results in `targets/self-test.expected.json`. It makes no claim about any product. |
| HTTP targets described by a JSON config (`http-target.example.json`)    | here                         | These are generic, with no product code.                                                                                                                           |
| Hosted client service fixture (`test/fixtures/hosted-client-target.ts`) | here                         | It has made-up sources. The suite's own tests of the hosted-client path use it.                                                                                    |
| Wire OAuth fixture (`test/fixtures/wire-oauth-target.ts`)               | here                         | A neutral adapter the suite's own tests use to judge what a loopback AS answers on the wire.                                                                       |
| Vana Personal Server (`vana-personal-server.ts`, `vana-ps-*.ts`)        | here, for now                | Planned move: see below.                                                                                                                                           |
| Any other product target                                                | the product's own repository | Its owner runs it against a pinned suite commit.                                                                                                                   |

UU API's target is in `vana-com/uu-api` (`conformance/`). Data Connect's is in `PDP-Connect/data-connect`
(`conformance/`).

### Planned move

The Vana Personal Server target will move out the same way the others did:

1. Export from `src/index.ts` each internal name that the target's modules and tests import.
2. Move the target's modules, launcher scripts, reports and target plan (`docs/targets/<name>.md`) to the product's
   repository. Its ICS becomes data that its own module declares.
3. Replace any suite test that used the product's statement or code with a neutral fixture, and keep its
   assertions. Move the product's own tests with it.
4. Pin a suite commit in the product's repository. Then show that a report from the new location has the same
   per-record outcomes as a report from this repository at the same product and suite commits.
5. Remove the target's entry from `src/cli.ts`. It then loads by module path, like any other target.
