# PDPP

PDPP is a protocol for user-controlled, purpose-bound access to personal data.
It defines how an owner authorizes a client to read a bounded, purpose-scoped
slice of their data, and how a source — a native provider or a polyfill
connector — is collected into a single queryable substrate.

This repository holds the normative protocol specification, a forkable
reference implementation, and supporting documentation.

**Read the specification at [pdpp.dev](https://pdpp.dev).**

## Specification

The protocol is defined by the `spec-*.md` files at the repository root. Not
every root spec carries the same authority: each file states its own status in
a header near the top, and that header governs. One of them is the normative
protocol; the rest are informative rationale, illustrative examples, or
historical material superseded by the normative text. Where any downstream
document, example, or superseded spec disagrees with the normative specs, the
normative specs prevail.

**Normative** — the protocol itself. Read these to implement PDPP:

- [`spec-core.md`](spec-core.md) — core protocol: grants, sources, records, and the query surface (*Normative draft*). Core Section 8 is the authoritative definition of the resource-server query interface, and Core Section 5 of declaration acceptance.

**Informative** — rationale and context. These explain and situate the
protocol but define no conformance requirements of their own:

- [`spec-discovery-and-trust.md`](spec-discovery-and-trust.md) — implementation guidance for discovering and retrieving a declaration; the normative requirements live in Core Section 5 (*Informative*)
- [`spec-collection-profile.md`](spec-collection-profile.md) — pointer to the canonical Collection Profile in PDP-Connect/data-connectors; not a Core conformance requirement (*Informative*)
- [`spec-architecture.md`](spec-architecture.md) — the layered architecture and its boundaries (*Informative*)
- [`spec-auth-design.md`](spec-auth-design.md) — authorization and consent design (*Informative*)
- [`spec-connector-ecosystem.md`](spec-connector-ecosystem.md) — the connector model and runtime landscape (*Informative*)
- [`spec-change-tracking.md`](spec-change-tracking.md) — change-tracking design; the normative surface lives in Core (*Informative*)

**Illustrative** — worked examples, not a normative source for wire shapes:

- [`spec-reference-implementation-examples.md`](spec-reference-implementation-examples.md) — worked example sequences backing the reference implementation (*Illustrative*)

**Superseded** — retained for history only, not for implementation:

- [`spec-data-query-api.md`](spec-data-query-api.md) — the original read/query API design, *superseded* by Core Section 8. Retained for historical reference; do not implement from it.

Public source identity is normatively
`source: { kind: "provider_native" | "connector", id: string }`. Older docs may
call `source.id` a `provider_id` (native providers) or `connector_id` (polyfill
connectors).

## Test an implementation

The Core v0.1.0 suite reports evidence for sources, clients, authorization servers and resource servers. Choose a role to run against your implementation, compare the results with the clause inventory, and submit the deployment evidence required for that role. [Run the suite](packages/conformance-suite/README.md) · [Test a source](packages/conformance-suite/SOURCE.md) · [Review the clause inventory](docs/reference/conformance-normative-matrix.md)

## Reference implementation

The reference implementation is one runnable implementation of the protocol — a
forkable substrate, not the protocol itself. It provides an authorization server
and resource server, the Collection Profile runtime, a CLI, sample connector
manifests, and a black-box conformance-style test suite.

It is no longer part of this repository. It lives in
[`PDP-Connect/data-connect`](https://github.com/PDP-Connect/data-connect) under
`reference-implementation/`. Run it from a checkout of that repository; see its
[reference implementation README](https://github.com/PDP-Connect/data-connect/blob/main/reference-implementation/README.md)
for the current commands.

For Docker, self-hosting, and MCP-client wiring, see the
[data-connect self-host quickstart](https://github.com/PDP-Connect/data-connect/blob/main/deploy/docker/README.md). To collect from
apps that keep their data on your own machine, see the
[local collector runbook](docs/operator/local-collector-runbook.md).

The public site (`apps/site/`, in this repository) and the operator console
(`apps/console/`, in `PDP-Connect/data-connect`) are downstream surfaces that
explain and front the reference implementation; they are not the protocol
boundary.

## Authority order

This repository uses a strict authority order:

1. **Root PDPP specs** (`spec-*.md`) define the protocol. The normative spec
   (`spec-core.md`) defines protocol semantics; the other root specs are
   informative, illustrative, or superseded, as each file's status header
   states.
2. **Code and tests** define what the reference implementation actually does.

Public web spec pages are downstream copies of the root specs; `pnpm spec:check`
enforces parity.

## Participate

- **Mailing list:**
  [`pdp-connect-discuss`](https://lists.lfdecentralizedtrust.org/g/pdp-connect-discuss)
  — the public LF Decentralized Trust list for specification discussion, new
  versions, and comment periods. Reading the archive needs no subscription.
- **Community calls:** monthly, on the third Thursday at 4pm PT. The
  [LF Decentralized Trust meeting calendar](https://www.lfdecentralizedtrust.org/meeting-calendar)
  lists the dates. Notes and recordings of past calls are in
  [`docs/community/working-sessions/`](docs/community/working-sessions/); new
  participants can start with the
  [`session reading`](docs/community/session-reading.md).
- **Contributing:** [`CONTRIBUTING.md`](CONTRIBUTING.md) — the spec-first
  workflow, test expectations, and pull-request conventions.
- **Build a connector:**
  [`PDP-Connect/data-connectors`](https://github.com/PDP-Connect/data-connectors)
  — connector source lives there, with the runnable quickstart and the current
  connector registry in its
  [`CONNECTORS.md`](https://github.com/PDP-Connect/data-connectors/blob/main/packages/polyfill-connectors/CONNECTORS.md).
- **Maintainers:** [`MAINTAINERS.md`](MAINTAINERS.md) — active maintainers and
  their scopes. Root specification maintainers act as editors for the current
  draft.
- **Changes:** record protocol decisions in the existing spec documents and
  `design-notes/`; explain implementation changes in the pull request. See
  [`CONTRIBUTING.md`](CONTRIBUTING.md).
- **Code of Conduct:** [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) — the
  Contributor Covenant, which all participants agree to uphold.
- **Security:** [`SECURITY.md`](SECURITY.md) — how to report a vulnerability
  privately.

## Governance & stewardship

PDPP is developed in the open at
**[PDP-Connect](https://www.lfdecentralizedtrust.org/blog/introducing-pdp-connect-a-new-personal-data-consent-and-authorization-specification-lab),
a lab at LF Decentralized Trust (Linux Foundation)** — a neutral,
vendor-independent home for the protocol specification and its reference
implementation.

- **Maintainers.** The current maintainer roster and each maintainer's scope are
  listed in [`MAINTAINERS.md`](MAINTAINERS.md). For the root protocol
  specifications, active maintainers act as editors for the current draft.
  Maintainer changes are proposed through public pull request.
- **Design decisions.** Record protocol decisions in the existing spec documents
  and `design-notes/`; explain implementation changes in the pull request. See
  [`CONTRIBUTING.md`](CONTRIBUTING.md).
- **Open participation.** All changes to the protocol text, the reference
  implementation, and the site go through public pull requests under the
  Developer Certificate of Origin (see [`CONTRIBUTING.md`](CONTRIBUTING.md)).

## License

This repository uses a three-license split:

- **Code, packaged software, and generated artifacts** — Apache-2.0
  ([`LICENSE`](LICENSE), plus applicable per-package `LICENSE` files).
- **Protocol specification text** (all root `spec-*.md` files and their
  mirrored site pages) — Community Specification License 1.0
  ([`LICENSE-specs`](LICENSE-specs)).
- **User-facing documentation prose** outside the specification — CC BY 4.0
  ([`LICENSE-docs`](LICENSE-docs)).

Third-party files carrying their own file-local license notice are governed by
that notice.

The specification is developed through the Community Specification process.
Its scope, notices, governance policy, and contribution policy are in
[`community-specification/`](community-specification/).
