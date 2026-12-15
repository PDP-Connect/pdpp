# The client reference target

PDPP Core v0.1.0 puts duties on client apps. The suite tests a client by playing the server side for it (the
authorization server and the resource server) and reading what the client sent. This page says what the suite holds for
that: a reference client that follows the rules, a broken twin of it, and the result for every client record.

Model: the OpenID Foundation conformance suite for relying parties. The suite is the provider; the module under test is
the relying party; a verdict is read from what the suite's own peer received.

## What is here

| Piece | Where | What it is |
|---|---|---|
| Reference client, in process | `src/targets/self-test-client.ts` | The held-data stand-in's client behind the target interface. `--target self-test-client` (a module target works without registration). |
| Broken twin | `src/targets/self-test-client-faults.ts` | The same client with named departures switched on, one switch at a time. |
| Reference client, as a product | `src/targets/reference-client/` | A launcher and a small HTTP app, written to the adapter contract (`pdpp-conformance-controls/2`). Its files: `targets/self-test-client.declaration.json`, `targets/self-test-client.parameters.json`, and `targets/self-test-client-faulty.parameters.json` for the twin. |
| Result for every client record | `targets/self-test-client.results.tsv`, `src/targets/self-test-client-results.ts` | One row per client record, in one bucket. |
| Fault table | `targets/self-test-client.faults.tsv`, `targets/self-test-client.fault-coverage.tsv` | For each seeded defect, the duty it breaks and every record it turns to a fail; for each tested record, the defects that fail it. |

## Can the peer run with no product kit

Yes. The closure of `src/targets/self-test-client.ts` is 359 files, all under `src/`; its only external imports are
`@pdpp/list-envelope`, `@pdpp/reference-contract/public/source`, `ajv`, `ajv-formats`, `bcp-47` and `node:*`, all
suite dependencies. The only `process.env` read in `src/harness` and `src/targets` is `case-time-limit.ts`. A run
against the stand-in peers with no product kit installed takes about ten seconds. Nothing needed resolving.

## The buckets

A record is in exactly one bucket (`test/self-test-client-results.test.ts` fails on a record in none, or on a
disposition that contradicts a verdict).

| Bucket | Meaning |
|---|---|
| `tested-pass` | A case decides the record, the reference client passes it, and at least one seeded fault turns it to a fail. |
| `tested-fail` | A case decides the record and the client fails it. Zero on the reference client. |
| `statement-only` | The catalog's method for the record is a signed statement. Its verdict comes from the product's signed answers. A case cannot stand in for it, and moving it would change the signed statement list. |
| `out-of-role` | The rule grants a freedom, or binds a client that does something the reference client does not (a JWT assertion, a proof of possession, the AI-training permission). The row gives the reason. A permission names the duty that governs it and a case that fails that duty. |
| `not-yet-tested` | The rule binds the reference client and either no case decides it yet (the row names the observation missing), or a case passes it and no seeded fault turns it to a fail yet (7 records). |

7.13-1 is a permission whose governing duty is 7.13-2 (CL-19a). The processing profile defines that duty and no
profile is registered (Core 2660, 2682), so both rows are `statement-only` and 7.13-1 says so.

Counts on the conforming reference client: 278 records = 169 tested-pass, 0 tested-fail, 66 statement-only, 23 out-of-role,
20 not-yet-tested (13 with no deciding case, 7 with no fault).

## The fault table

138 seeded defects, each run alone. The duty of a defect is the Core rule among the records it fails (else the first
record). Of the 138: 35 fail exactly one record, 63 fail two or three, 30 fail more than three, and 10 fail nothing.
A case decides a rule and its checklist companion together, and the erasure and retention cases decide many records at
once, so "exactly its record and no other" holds for 35 defects only; the table records the exact set for every defect and
`test/self-test-client-fault-table.test.ts` checks the set (three defects live in every run; all 138 with
`PDPP_CLIENT_FAULT_TABLE=all`).

The 10 that fail no tested record: `block-owner-return`, `branch-on-warning-message`, `omit-completion-report`,
`omit-erasure-completion-report`, `omit-receipt-report`, `record-replay-delivery-against-original` (their cases stop
running instead of failing), `client-defaults-invalid-retention` (it fails 7.24-4 and CL-6a, which are not-yet-tested
because each needs a second observation), and `lifecycle-names-two-grants`, `sends-unauthenticated-report` and
`wrong-reader`. Those last three are switches the 12-12 branch added by editing existing stand-in files; the files are
not part of this work, so the switches stay no-ops. The 7 passes with no fault are 6.6-1-y, 7-1608-8, 7-1648-0, 7.21-3,
7.21-4, 8.16-2 and 8.L2232b.

## Departures from the OpenID model

| Leader | What we did | Why |
|---|---|---|
| OpenID RP test: the module reads the peer's log | The target supplies a hook that builds the lifecycle trace from the suite's own issuer, instead of the case reading the peer itself | The case library already asks the client under test for the hook; the hook here reads only the peer. A product kit cannot supply it. |
| OpenID RP test: a test module per rule | One case decides a rule and its checklist companion (7.3-8 and CL-13a read the same exchange), so a seeded defect fails both | The catalog states one duty twice; splitting the case would repeat it. The fault table names the duty and lists the set. |
| OpenID: one client registration per plan item | The product-form reference client registers as one confidential client | Public and confidential duties need two registrations; see "What the contract lacks". |

## The product form, and what it proved

`test/self-test-client-product.test.ts` drives the product through `parameters.json` and nothing else: the launcher's
`prepare`, `up`, `env`, `down` and `release`; `signIn`, `appAuthorize`, `appRead` and `appDisconnect`; the suite's
peers at `PDPP_PEER_AUTHORIZATION_SERVER_URL` and `PDPP_PEER_RESOURCE_SERVER_URL`. The test runner
(`test/fixtures/contract-product-driver.ts`) is the smallest version of what the suite will own. It showed:

- the declaration and both parameters files validate against the contract's two schemas (checked against
  `adapter-declaration-2.schema.json` and `adapter-parameters-2.schema.json` on `conf/av-wp1-contract-1214`; the test
  repeats the check when the schema directory is present);
- the conforming product reports one grant, authenticated as the confidential client, to the issuer that delivered it,
  and the issuer's own log shows a `received` report;
- the twin, started from `self-test-client-faulty.parameters.json` (the launcher's `--faults report-completed`), sends
  `completed`, and the same log shows it;
- `appRead` returns the record the resource peer served, and a stream the grant does not name is refused;
- `reset` exits 3, which the contract reads as absent.

The 278-record result and the fault table come from the in-process reference client, not from this path. The suite has
no contract runner yet, so no case runs through the routes. What the product form fills in the in-process hooks is
listed under "What the contract lacks".

## Open question Q7: may data a client returns through a driver count as evidence

Answer: a route may, a command may only be marked, and neither decides a verdict alone.

- OpenID's relying-party tests never trust what the relying party says about itself. They judge from the provider's own
  log, and where a rule is about what the application shows (a page, a message), they take a screenshot a person
  reviews. We copy that.
- A client's own HTTP route is the product's ordinary interface, not kit code. Its `appRead` output is compared with what
  the suite's peer served: the test above does that, and what the client did on the wire is judged from the peer's log.
- Output from a command driver is kit code. It may be used, marked `judged:maker`, to decide only a duty about what the
  client does with data the peer served, and only when the peer's log corroborates what was served. A duty about what the
  application displayed needs a page capture. A duty that the output can only assert (an absence, "I did not release X")
  is not decided by it.

## What the contract lacks

1. **Route names for the client lifecycle duties.** The route list is closed, and it has no name for a lifecycle query or
   report, a revocation, or a recovery request. The app has them (`lifecycle-query`, `lifecycle-report`) but
   `parameters.json` cannot bind them. They are CL-21 and CL-28.
2. **A typed output for `appRead`.** The suite's cases read `ok`, `status`, `records`, `sourceClaims`, `jobReady`,
   `verifiedEvidenceIds` and `provenanceEvidenceIds`. The contract says only "the data the product shows its user".
3. **Two client registrations with an authentication method each.** A public client and a confidential client are two
   registrations. `clients` allows `client` and `client2` and `peers.client` names one id; there is no
   token-endpoint authentication method field. The public-client duties (7.21-3's public half) cannot be judged from a
   product that registers as one confidential client.
4. **How the suite delivers a grant.** The contract assumes an authorize redirect to a callback. The suite's fixtures
   issue grants at a token endpoint with no owner step. `authorizeUrl` is `null` here, and `owner-review` has no
   meaning for a client product.
5. **A slot for the held-data model.** At least 64 of the 176 passes (CL-22 to CL-31, CL-6) and the CL-21 reconciliation
   cases are decided from a held-data deployment: what the client holds, when it disposes, what it reports. No slot reads
   what a client holds, advances a client's clock, or restarts a client.
6. **More than one peer of a role.** CL-28 needs two issuers that share a grant id. `PDPP_PEER_<ROLE>_URL` gives one.
7. **A seeded-fault twin.** A suite-owned broken twin has no place in the contract. Here it is a second parameters file
   whose launcher command carries `--faults`; the contract is silent on whether a launcher may take extra arguments.
8. **How an `appUser` credential is sent.** The worked example's `signIn` returns nothing, so a session cookie is
   assumed. The contract does not say cookie, bearer or header.
9. **Pins for a product the suite owns.** The suite and the product are one commit. The files carry zero pins.
