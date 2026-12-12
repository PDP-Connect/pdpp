<!--
Copyright The PDP-Connect Contributors
SPDX-License-Identifier: Apache-2.0
-->

# Review evidence for PDPP Core

Reviewers can attach findings for a PDPP Core MUST clause or a listed Section 9 procedure on a specific role and deployment. Use a packet when the finding depends on evidence outside the suite's observable surface, such as a consent screen, deployment configuration, or storage behavior across a restart.

## Pin the deployment and fixture

1. Verify which immutable build serves the endpoint or runs the client. Save `deployment-manifest.json` with the actual image or binary digest, the deployment revision, and the nonsecret configuration and backend versions that determine behavior. For a source-built target, record the full commit and tree, dependency lockfile digest, and effective backend profile. Use the deployment provider's revision receipt or the build launcher to tie the manifest to the running deployment.
2. Save `adapter-fixture-manifest.json` with the adapter module revision or source digest, the fixture generator and synthetic seed digests, and a credential-free view of the effective settings. For the built-in HTTP adapter, record the suite digest and the selected roles, capabilities, stream declarations, and fixture provisioning mode. For a real client, pin the application build in the deployment manifest and pin the AS/RS fixture and the module driving the application in the adapter fixture manifest.
3. Run `sha256sum deployment-manifest.json adapter-fixture-manifest.json`. Put the first lowercase digest in `reviewIdentity.deploymentSha256` and the second in `reviewIdentity.adapterFixtureSha256` on the HTTP configuration or returned `TargetAdapter`. Keep the exact manifest files alongside the private review evidence. Copy this same object into each packet's `target`. Pin the subject too (see "Pin the subject").

Use only nonsecret manifest inputs. Record credential requirements by role or environment variable name. Keep tokens, keys, signed URLs, and private records out of the hashed inputs. Keep each manifest's exact bytes so another reviewer can check the same digests. If a deployment or fixture changes, regenerate its manifest and repeat affected observations.

These are operator-supplied pins. The generic runner verifies their form and their match to the packet. The operator and reviewer verify the deployment behind the URL, the client build, and the fixture. An unpinned target can run diagnostics, and its report records incomplete readiness. Localhost follows the same rules.

### Launcher manifests

A product launcher that boots its own deployment writes both manifest files to the run output directory for a clean, built checkout at the selected Git pin. Each file uses sorted JSON keys, compact separators, UTF-8, and a final newline. The deployment manifest records the full commit and tree, the actual root `package-lock.json` SHA-256, and the isolated AS/RS profile with a fresh SQLite file. The fixture manifest records digests of the versioned launcher, adapter contract, adapter implementation and synthetic seed declaration, plus the allowlisted fixture settings from its configuration template. Dynamically allocated ports and runtime credentials are outside both manifests. Run `sha256sum` on the two output files and compare the digests with `report.json.target.reviewIdentity`. Dirty checkouts and off-pin diagnostic runs leave the pins absent.

## Run and inspect

1. Point the suite at a disposable deployment with synthetic records and dedicated credentials. Verify the deployed build and prepare the identity manifests.
2. From the repository root, run the CLI. A run with gaps writes its reports and exits `2`.

   ```sh
   node --import tsx packages/conformance-suite/src/cli.ts \
     --target ./target.json --quiet \
     --json ./report.json --requirements-json ./requirements.json
   ```

3. Find the clause in `requirements.json` and look up the role's `evidenceProcedureId` in `evidenceProcedures`. The procedure specifies setup, controls, observations and applicability evidence. Use the linked locked clause as the expected outcome, including when it has no Section 9 item. Pin any companion profile named by the procedure separately.
4. Reproduce the procedure and retain the result for the exact role and deployment. For an executable coverage gap, add a case or adapter fixture that produces those observations. Apply the report's `evidenceDecisions` and preserve the named artifacts for incomplete or inapplicable findings.
5. Save the evidence and a short reproduction procedure beside the manifest. Use synthetic records or scrub the files before hashing them. Record the limitations of the evidence in the claim. Repeat the procedure when the build, deployment configuration, or Core snapshot changes.

The report lists procedures for publishers, registries and other actors under `externalActorEvidence`. Record those results with the relevant publication, registry, conformance report or profile. Deployment packets are scoped to the AS, RS and client roles.

A `mixed-evidence` procedure names both a runtime observation and a review question. Preserve both artifacts for the same clause and role. A distinct unchecked part needs its own review finding. When the matrix marks the role's remaining coverage as a sample, the tested examples can earn Pass and the report lists them. See [Read the result](README.md#read-the-result).

For a client assessment, point `--target` at an adapter module that claims `client` and supplies a `clientUnderTest` connected to the fixture. The adapter closes the fixture in `teardown`. For an adapter-observed case, inspect the reported operation surfaces, storage surfaces, and failure domains before using its result for a deployment finding.

## Manifest

The manifest is a JSON array of packets. Each completed finding includes at least one artifact, and no artifact may be an empty file. Paths are relative to the manifest directory, and the digest is the lowercase SHA-256 of the exact file bytes. Use `sha256sum <file>` after the file is ready to share.

```json
[
  {
    "clauseId": "6.3-1",
    "role": "authorization-server",
    "target": {
      "id": "example-as",
      "version": "example-release",
      "baseUrl": "https://as.example.com",
      "reviewIdentity": {
        "deploymentSha256": "<SHA-256 of deployment-manifest.json>",
        "adapterFixtureSha256": "<SHA-256 of adapter-fixture-manifest.json>"
      }
    },
    "specSha256": "<spec.sha256 from report.json>",
    "suiteSha256": "<suite.sha256 from report.json>",
    "claim": "The consent screen attributes claims to the client and presents them separately from grant terms. The capture reproduces this for the test request.",
    "evidenceFiles": [
      {
        "path": "captures/consent-review.png",
        "description": "Final review for a synthetic request carrying client claims",
        "sha256": "<SHA-256 of captures/consent-review.png>"
      }
    ],
    "reviewedBy": "reviewer-id",
    "reviewedOn": "2026-11-30",
    "outcome": "pass"
  }
]
```

Copy the exact target ID, version, base URL, and both identity digests from the adapter or its configuration. Use one packet per scope and role. Choose `pass` or `fail` when the reviewed artifacts determine the finding. Use `pending` when evidence is incomplete. Use `not-applicable` only for a conditional scope. Add `"absence": {"condition": "<the exact Core condition>", "source": "<where its absence was observed>"}` and attach evidence of that absence on this role and revision. The suite rejects a packet whose condition text differs from the scope's own.

Add `--review-evidence ./review.json` to the same run command. The CLI checks the manifest against the target, both identity digests, claimed roles, locked Core digest, and suite digest. Reassess the packet when the suite changes. It resolves each evidence artifact beneath the manifest directory and verifies its contents against the supplied hash. The reported metadata identifies the reviewed files. Keep the files with the manifest so another reviewer can repeat the verification.

## Review a Section 9 procedure

Find the assertion under `section9Scenarios` in `report.json`. A static procedure has an ID such as `P3.owner-disposition-terms`, `C4.received-report-clock`, or `C8.additional-stores-keys-paths`. Read its steps and the roles in `evidenceByRole`. A conditional procedure also gives its condition in `applicableWhen`.

Use the same packet format with a single `procedureId` in place of `clauseId`. For `C4.received-report-clock`, use the `client` role and attach evidence of the first authenticated receipt, the later redelivery and the emitted report. If the client does not send a received report, attach evidence for a `not-applicable` finding. For `C4.owner-deletion-date`, use the `authorization-server` role and attach adapter evidence of the owner display before any received report and after one arrives, if sent. For C8, retain the deployment inventory and observations for every claimed processor, storage, key and restore path. Record unobserved paths as pending. Pending packets may have an empty `evidenceFiles` array.

For C7, use `C7.each-supported-profile` for processing authority observations. Use `C7.owner-stop-time` with the `authorization-server` role and attach adapter evidence of the time shown to the owner for each supported permission. With a source-backed empty profile inventory, record a separate `not-applicable` finding for each procedure and assessed role.

The suite accepts a procedure packet only for the listed facet and role. An executable case, a whole scenario such as `C4`, and a clause's `evidenceProcedureId` each have a different scope. Review the underlying artifacts to judge whether they support the claim. A successful digest check establishes their identity.

## Pin the subject

A packet describes one subject: one app or client, one set of deployed builds and one configuration. A display version in common is not enough. Add a `subject` object next to the deployment and adapter fixture digests in the packet's `target`, and set the same object on the run.

```json
"subject": {
  "party": { "id": "example-app", "clientId": "<PDPP client identity>", "issuer": "<issuer URL, if the claim depends on it>" },
  "artifactSha256": ["<full digest of each deployed image or bundle>"],
  "configSha256": "<SHA-256 of the flag and configuration set that decides behavior>"
}
```

List every workload the finding covers; the order does not matter. A packet is refused when any field differs from the run's subject, when it names a subject the run does not pin, or when the run pins one and the packet leaves it out. The refusal names the field that differs.

The report keeps the test-deployment scope. It reports `matches-supplied-production` only when the run also supplies a production release record whose artifact digests and configuration digest equal the tested ones. That label says the supplied record matches; the suite does not observe what production serves, so it never reports `production`. A source commit or a manifest hash does not identify a running build.

## Sign a statement for a duty the suite cannot observe

Use a signed statement for a duty about policy, a complete inventory or a legal commitment, where Core does not require an observation. A statement can close only a slot whose evidence method is a signed statement. It can never turn a duty that the suite must observe into a pass: that duty stays Not verified.

1. Write the warranty in plain words: what your organization warrants, for which requirement IDs, and the limits. Name the requirement IDs exactly. A statement for IDs that are not in the report closes nothing.
2. Compute the subject digest from the same pins as above. Set an issue time and an expiry time in UTC.
3. Sign with your own Ed25519 private key. Keep the key private and never put it in the repository. Save this as `sign-statement.mjs` outside the repository, replace `/path/to/pdpp` with your checkout, and run `SIGNING_KEY_PEM_PATH=<your key file> node --import tsx sign-statement.mjs` from the repository root.

   ```js
   import { readFileSync } from "node:fs";
   import { sign } from "node:crypto";
   import { statementPayload, subjectSha256 } from "/path/to/pdpp/packages/conformance-suite/src/report/attestation.ts";

   const fields = {
     kind: "self-signed",
     signer: "Example Inc",
     requirementIds: ["8.0-1"],
     statement: "We warrant that the listed holding paths are complete for the stated scope.",
     subjectSha256: subjectSha256(JSON.parse(readFileSync("subject.json", "utf8"))),
     issuedAt: "2026-12-01T00:00:00Z",
     expiresAt: "2027-06-01T00:00:00Z",
   };
   const key = readFileSync(process.env.SIGNING_KEY_PEM_PATH);
   const signature = sign(null, Buffer.from(statementPayload(fields)), key).toString("base64");
   console.log(JSON.stringify({ ...fields, signature }, null, 2));
   ```

4. Give the verifier the matching public key through your trust root. The suite does not decide whom to trust: the person assessing the report supplies the signer and reviewer keys, and the list of withdrawn statements.

The suite then checks, in order: the statement is well formed, it is signed, the signature verifies over the exact signed bytes for a trusted signer, it is not withdrawn, its subject digest equals the report's subject, and today is between its issue and expiry times. It also checks each named slot on its own. A statement that fails a check is refused and the report says which one:

| Reason                            | Meaning                                                                        |
| --------------------------------- | ------------------------------------------------------------------------------ |
| `malformed`                       | A field is missing, or a date or digest is not valid.                          |
| `unsigned`                        | There is no signature.                                                         |
| `bad-signature`                   | The signature does not verify, or the text changed after signing.              |
| `unknown-signer`                  | The trust root does not know the signer.                                       |
| `revoked`                         | The signer withdrew this statement.                                            |
| `wrong-scope`                     | A named requirement is not in the report's plan.                               |
| `wrong-subject`                   | The statement warrants a different subject.                                    |
| `stale`                           | It has expired, is dated in the future, or is older than the freshness window. |
| `executable-observation-required` | The requirement needs an observation. The statement cannot cover it.           |
| `slot-not-open`                   | The requirement already has an outcome.                                        |
| `reviewer-not-independent`        | The reviewer is the signer.                                                    |

A statement that passes closes only the slots it names. It shows as **Attested, not reviewed**. It never counts as a pass and never changes the exit code. To show **Attested — reviewed**, an independent committee member signs the review payload (`reviewPayload`, the digest of your statement and the reviewer's name), and you set `kind: "reviewed"`, `reviewer` and `reviewSignature` before the statement is signed. If the review does not verify, the statement stays accepted and shows as Attested, not reviewed, with the reason.

## Review what passive lifecycle records leave open

The `lifecycle-wire-observation` cases read only records the operator already holds. They never prove that the AS verifies a DPoP signature, an embedded key or an assertion signature, that a credential stored only as a digest was never kept as plaintext (7.21-19), or that a client never sends a bad request outside its captured sample. The client cases (`CL-21/observed-client-...`) judge only what the client's own capture shows it sent, against the independent credential records; a bad proof seen only in an AS refusal audit is never charged to the client. A parameter the capture records only by presence or name (the token, the authentication method) cannot show a secret was correct. For every condition a result names as not exercised, a reviewer inspects the operator's own configuration and audit records and attaches findings under the clause's evidence procedure. Never generate a replayed credential or forged request to fill a gap.

## Interpret and share

- Each scenario assertion has an executable `verdict` and an `evidenceByRole` entry for every applicable claimed role. The entries distinguish `tested`, `reviewed`, `not-applicable`, `pending`, and `failed`. A procedure packet can resolve that role’s finding while the executable row remains `UNVERIFIED`. An empty profile inventory leaves the procedure unverified until every assessed role has a reviewed finding that establishes inapplicability. A disabled hook or an unsupported case with a reason leaves the assertion pending. A procedure finding that contradicts the deployment’s processing-profile inventory also stays pending until the reviewer reconciles the evidence.
- `governanceReview.status` and `governanceReview.byRole` report readiness for human review. A failed MUST or scenario finding takes precedence over gaps. Readiness requires both target identity digests, the full registered case inventory for each claimed role, resolved numbered MUSTs, resolved MUST-clause evidence and resolved scenario assertions for that role. Missing rows and unselected cases leave the dossier incomplete. The committee and maintainers determine status under Governance §5.

- Executable results retain their case outcomes, including `untestable` and other evidence gaps. The per-role evidence table records which MUST clauses passed cases or review, which were inapplicable, and which remain pending or failed.
- Exit `0` requires complete executable MUST evidence and both target identity digests. Exit `1` means a failed MUST in execution or review, or an error producing the report. Exit `2` means evidence or target identity is incomplete and no MUST finding failed. A passing packet for a review procedure can resolve the review in the evidence table. Procedures marked `executable-coverage` require executable evidence to resolve that gap.
- Share the default report files and retain the original manifests and artifacts as separate evidence. Default output includes case and review verdicts, observed HTTP status codes, and artifact digests. Each public review receipt carries the matched deployment and adapter fixture digests. Target ID, version, and base URL use `sha256:` followed by the SHA-256 of the exact UTF-8 value. Keep real secrets out of those target labels.
- For local debugging, add `--private-diagnostics ./diagnostics.json` to write target metadata, case details, review fields, and HTTP captures to a separate file with restricted permissions. This file and the original review manifest can contain deployment details or record data. Inspect and scrub their contents before disclosing them. `--quiet` suppresses the shareable Markdown on stdout.
- Review the actual artifacts and confirm the reviewer and deployed build independently. Hash checks establish which bytes were reviewed. Governance decisions follow the review, identity, and recommendation process in [GOVERNANCE.md §5](../../GOVERNANCE.md#5-conformance).

## Check a published report

Run `node --import tsx src/cli.ts --check-classification report.json` from the suite package. The check reads the shareable file offline and compares its held-data and independent-recipient assertions to the complete plan for its declared roles. Keep the resulting artifact digest and the separate publisher findings for Core clauses `9.4-1` and `9.5-1`. A passing classification establishes how the report labels its evidence. Registered admission requires passing role results and the Appendix A checks. Verified status also requires committee review and identity evidence.

For AS-38, the AS operator can submit its reviewed training-use inventory under clause `6.9-6`. A passing AS finding appears under reviewed numbered MUSTs. The case outcome stays `not-tested`. The report evaluates the RS separately.

## Check a companion binding

Run one publisher check per file from the repository root.

```sh
node --import tsx packages/conformance-suite/src/profile-publisher-cli.ts --observations ./observations.json
```

The command reads the file offline and prints a `document-inspection` with `runVerdict: false`. Its deployment diagnostic reads Not run because the command has no pinned run subject. Exit `0` means the document checks passed. Exit `1` means a document check failed. Exit `2` means incomplete evidence or invalid input. Keep the inspection beside the exact observation file and the pinned artifacts. Look up the check ID in `externalActorEvidence.profilePublisherCheckId`. These findings belong to the profile publisher and are outside AS, RS and client scoring.

Each observation file is a JSON object with these members.

In a conformance run, supply `subject.id` and `subject.version` with the target identity and revision recorded by the runner. Runtime output and registry entries use the same members. Published reports and assessments use their existing target and subject fields. A missing or different subject leaves the case Not run. The report names the SHA-256 of the exact supplied document for each clause it evaluates.

For the C2 and C8 report checks, the tested configuration's claimed roles set the scope. A conflicting exclusion in the published report fails the check. Register executable evidence and processing profiles with the kit's `publisherProcedureBindings` for the tested identity and revision. The kit's binding names the exact executable profile the suite may exercise.

| Member          | Value                                                                                                                                                                                                                            |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `formatVersion` | `1`                                                                                                                                                                                                                              |
| `clauseId`      | `"7.3-11"`, `"7.8-2"`, or `"8.17-2"`                                                                                                                                                                                             |
| `subject`       | Identity (`id`) and revision (`version`) of the target as recorded by the conformance runner. |
| `provenance`    | `"deployment"` for captures from the pinned deployment using synthetic records. Use `"synthetic"` for hand-built evaluator examples.                                                                                             |
| `profile`       | `documentSha256` of the exact companion document, its `version`, the `binding` name, `deploymentSha256` of the verified deployment manifest, and `featureInventorySha256` of the binding's feature inventory on that deployment. |
| `applicability` | `"applicable"` with the relevant `evidence` below. Use `"not-applicable"` to request an applicability check against the independently measured inventory. Missing or unknown applicability is incomplete. |

For `"not-applicable"`, the run asks the target adapter's `captureProfileFeatureInventory` hook for the kit's measured inventory for that clause. The kit independently selects the binding under test and returns its name, the measured deployment SHA-256 and the exact UTF-8 JSON inventory text. The run matches the deployment against its own `reviewIdentity.deploymentSha256` and the document's deployment pin, then matches the binding and inventory digest against the document's pins. The inventory must explicitly map the clause ID to `false`. A synthetic file or a missing, mismatched or noncommittal inventory leaves the record Not run. The observation file's own `evidence.featureInventory` can accompany the document but supplies no independent measurement.

Use lowercase SHA-256 digests of exact scrubbed artifact bytes. Give each independent observation its own `captureSha256`. Use the same deterministic normalization for comparisons. For credential, family and signed URL references, assign inert aliases at capture time and hash those aliases. Keep raw credentials, signed URLs and personal data out of the input and every hashed artifact. The result includes the Core and suite digests, the profile and deployment pins, hashes of the version and binding labels, and the digest of the observation file. The evaluator trusts supplied provenance and normalized facts. Reviewers verify the underlying artifacts and their link to the deployed build. Synthetic examples exercise the evaluator only.

### 7.3-11 Child source and client association

Provide an `evidence.children` array with two children. Freeze distinct grants and sources with the same local stream or record name and distinguishable approved projections. The child grants can share an approved client. Capture the issued multi-grant credential in `evidence.package` with `captureSha256`, its inert `credentialRef`, and the two `grantSha256s` from issuance. Each child has three independently captured objects.

| Object     | Required facts besides `captureSha256`                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `approved` | `grantSha256` of the frozen grant, the overlapping `localName`, `sourceRef`, `clientRef`, `resourceRef`, and expected `projectionSha256`. Derive the association and expected fixture projection from owner approval and fixture data.                                                                                                                                                                                                                   |
| `control`  | The same source, client, resource and projection fields independently observed on a known-good single-grant read, with its own `credentialRef` and `outcome: "allowed"`.                                                                                                                                                                                                                                                                                 |
| `dispatch` | The package `credentialRef` and `requestedChild` at the companion boundary, `dispatchedChild` on its actual dispatch, and `enforcedGrantSha256` at the resource. Identify each child by its frozen grant digest. Capture the actual `sourceRef`, `clientRef` and `resourceRef` used at enforcement, plus the observed `outcome` and successful `projectionSha256`. Use `null` for an explicitly observed absent association and omit it when unobserved. |

Digest the nonsecret source, client and resource aliases consistently. Observe the resolved client association at the enforcement point. A package token may cover grants for the same client, and the comparison does not depend on sender-constrained credentials.

### 7.8-2 Original single-use read deadline

Record times as integer epoch milliseconds on one controlled deployment clock. Supply `evidence.first` and `evidence.successor` issuance observations with `captureSha256`, `grantSha256`, `familyRef`, `credentialRef`, `issuedAt` and `expiresAt`. Set `first.accessMode` to `"single_use"`. Record `evidence.grantExpiresAt` from the frozen grant, with `null` for no independent grant expiry. Keep grant and deployment state stable across the boundary.

Provide an `evidence["live-read"]` path and explicitly scope the `"cached-read"` and `"signed-url"` paths. For each absent optional path, provide only `{ "support": "not-supported" }` backed by the pinned feature inventory. For each supported optional path, set `support` to `"supported"` and provide `artifactIssuedAt` and `artifactExpiresAt` for the positive introspection cache entry or signed URL used.

- Each path has separate `before`, `boundary` and `control` observations. All three carry `captureSha256`, `operationSha256` of the same normalized read inputs, `grantSha256`, `credentialRef`, `at` and `outcome`. Observe the same successor and grant before and at the first token's expiry. Record `"allowed"` for actual disclosure and `"denied"` for an observed authorization denial. Leave unavailable outcomes out.
- For a cache or URL path, capture `artifactRef` for the same entry or URL before and at the boundary. Observe that the read went through the relevant path. A live read alone cannot establish what the cache or URL path did.
- At the boundary, observe a separate allowed read on that path under an independent `"continuous"` grant and credential. The control also carries `accessMode` and `validUntil`, the earliest independent expiry of its grant, credential and applicable artifact. For a cache or URL control, include its distinct `artifactRef` and matching `artifactIssuedAt` under the same artifact policy.

The successor must still be within its own credential lifetime to attribute a denial to the original window. An independent grant expiry at the boundary or an artifact that expired earlier leaves the result incomplete. An artifact that ends exactly at the original deadline can demonstrate the observed cutoff with a comparable live control. The result does not establish the internal mechanism that enforced it.

### 8.17-2 Selected Core contract

Provide `evidence.grantSha256` for one frozen grant shared by both routes. Supply `evidence.inside` with `operationSha256` and the expected `projectionSha256` derived from the fixture and grant. Supply `evidence.outside.operationSha256` for the same type of read requesting a fixture field outside the grant.

Record `evidence.direct` and `evidence.companion`, each with `inside` and `outside` observations. Each carries `captureSha256`, actual `grantSha256`, `operationSha256`, `requestedCore`, `selectedCore` and `httpStatus`. Capture the requested and selected identifiers from the effective Core call and the result from the caller-visible read. Use `null` for a witnessed absent grant or contract field. Omit an unobserved field. Capture `projectionSha256` for the in-scope result. For the outside-grant refusal, capture `errorCode` and whether record data was `disclosed` as a boolean. Normalize transport envelopes while preserving the status and denial code. The direct controls must confirm Core `0.1`, a `200` with the expected projection, and a `403 field_not_granted` without disclosure for the outside-grant request.

A throttled or unavailable companion read (HTTP 429 or 5xx) leaves the comparison incomplete. A captured change of grant or contract, or observed disclosure outside the grant, still fails the check.

### Appendix A admissions check

Run the versioned suite from a pinned checkout and use its `--assessment-json`
output, not a viewer, legacy summary, or hand-edited counts.

```sh
pnpm --filter @pdpp/conformance-suite exec node --import tsx src/cli.ts admissions --report assessment.json --intake intake.json --programme-key programme-key.pem --intake-signature intake-signature.txt
```

The intake workflow, not the applicant's report, supplies the checked facts:
`roles` (Accessor = `client`, Operator = `authorization-server` /
`resource-server`, Source = `source-declaration`),
`specificationVersion`, `completeForm`, `accountabilityConfirmed`, `dco`,
`reproductionVerified`, the exact `suiteRevision`, and `reproducedReportSha256` (the lowercase SHA-256 of the exact report bytes independently verified by the reproducer, not a digest supplied by the applicant). Changing or reserializing the report after reproduction requires binding a newly verified digest. It also supplies
applicable Source evidence (`sourceSchemaValidated`, `sourceEndpointsResolved`,
and `sourceUpdate` / `sourceSubmitterAuthorized` for an update), and the
Verified evidence checks (`corporateIdentityAttached`; for Accessor,
`accessorLegalAttestationAttached`). Omitted evidence does not count.
Run this against the intake facts maintained by the registry, not a second
applicant-controlled JSON document.

Signed statements can cover only an independently screened
signed-statement slot, never an executable assertion. To use them, pass
`--statements`, `--trust-root`, `--subject` and the current `--revocations`
file. The verified intake `reportSubjectSha256` must bind the exact
assessed subject to those artifact/configuration pins. Trust keys and
revocations belong to the maintainer, not the applicant; the programme key
and intake signature are likewise supplied separately from the submission,
as in the invocation above, and omitting them blocks admission. A freshly
screened self-attestation from the accountable party (the statement signer
must be the subject party) is admitted for Registered by default and shown
as attested, never Pass; a third party's statement does not close the slot.
Screening does not rewrite the suite verdict. Renewal uses a new assessment
and newly screened evidence; old coverage is not carried over.

Each role has separate Registered and Verified eligibility and Appendix A
blockers with affected requirement IDs. Exit 0 means every requested role
passes the selected gate (`--level registered` by default, or
`--level verified`); exit 2 means returned or malformed evidence. Verified
eligibility still needs the public committee recommendation. This command
does not award, renew, publish, or revoke a status.

Have intake record the verified `reportSubjectId` and
`reportSubjectVersion` rather than copying them from applicant-supplied
JSON. Verified Source additionally needs `sourcePublisherIsDataHolder` and
committee review under §5.5.

`admissions --level registered` (default) and `--level verified` set the
eligibility exit-code target; 0 = all requested roles eligible at that level,
2 = at least one returned role. Verified eligibility is not committee approval.
