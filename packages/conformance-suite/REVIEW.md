<!--
Copyright The PDP-Connect Contributors
SPDX-License-Identifier: Apache-2.0
-->

# Review evidence for PDPP Core

Reviewers can attach findings for a PDPP Core MUST clause or a listed Section 9 procedure on a specific role and deployment. Use a packet when the finding depends on evidence outside the suite's observable surface, such as a consent screen, deployment configuration, or storage behavior across a restart.

## Run and inspect

1. Point the suite at a disposable deployment with synthetic records and dedicated credentials. Record the exact deployed build or commit and configuration. Use an immutable build identifier for the target version.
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

For a client assessment, point `--target` at an adapter module that claims `client` and supplies a `clientUnderTest` connected to the fixture. The adapter closes the fixture in `teardown`. For an adapter-observed case, inspect the reported operation surfaces, storage surfaces, and failure domains before using its result for a deployment finding.

## Manifest

The manifest is a JSON array of packets. Each completed finding includes at least one artifact. Paths are relative to the manifest directory, and the digest is the lowercase SHA-256 of the exact file bytes. Use `sha256sum <file>` after the file is ready to share.

```json
[
  {
    "clauseId": "6.3-1",
    "role": "authorization-server",
    "target": {
      "id": "example-as",
      "version": "<immutable deployment build identifier>",
      "baseUrl": "https://as.example.com"
    },
    "specSha256": "<spec.sha256 from report.json>",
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

Copy the exact target ID, version, and base URL from the adapter or its configuration. Use one packet per scope and role. Choose `pass` or `fail` when the reviewed artifacts determine the finding. Use `pending` when evidence is incomplete. Use `not-applicable` only for a conditional scope. State the absent condition in the claim and attach evidence of its absence on this role and revision.

Add `--review-evidence ./review.json` to the same run command. The CLI checks the manifest against the target, claimed roles, and locked Core digest. It resolves each artifact beneath the manifest directory and verifies its contents against the supplied hash. The reported metadata identifies the reviewed files. Keep the files with the manifest so another reviewer can repeat the verification.

## Review a Section 9 procedure

Find the assertion under `section9Scenarios` in `report.json`. A static procedure has an ID such as `P3.owner-disposition-terms`, `C4.received-report-clock`, or `C8.additional-stores-keys-paths`. Read its steps and the roles in `evidenceByRole`. A conditional procedure also gives its condition in `applicableWhen`.

Use the same packet format with a single `procedureId` in place of `clauseId`. For example, a C4 packet for the client uses `"procedureId": "C4.received-report-clock"` and `"role": "client"`. Attach the first authenticated receipt, the later redelivery and the emitted report if the client sends one. Record a separate authorization-server finding using the owner display before and after the report. For C8, retain the deployment inventory and observations for every claimed processor, storage, key and restore path. Record unobserved paths as pending. Pending packets may have an empty `evidenceFiles` array.

The suite accepts a procedure packet only for the listed facet and role. An executable case, a whole scenario such as `C4`, and a clause's `evidenceProcedureId` each have a different scope. Review the underlying artifacts to judge whether they support the claim. A successful digest check establishes their identity.

## Interpret and share

- Each scenario assertion has an executable `verdict` and an `evidenceByRole` entry for every applicable claimed role. The entries distinguish `tested`, `reviewed`, `not-applicable`, `pending`, and `failed`. A procedure packet can resolve that role’s finding while the executable row remains `UNVERIFIED`. A disabled hook or an unsupported case with a reason leaves the assertion pending. A procedure finding that contradicts the deployment’s processing-profile inventory also stays pending until the reviewer reconciles the evidence.
- `governanceReview.status` and `governanceReview.byRole` report readiness for human review. A failed MUST or scenario finding takes precedence over gaps. Readiness requires the full registered case inventory for each claimed role, resolved numbered MUSTs, resolved MUST-clause evidence and resolved scenario assertions for that role. Missing rows and unselected cases leave the dossier incomplete. The committee and maintainers determine status under Governance §5.

- Executable results retain their case outcomes, including `untestable` and other evidence gaps. The per-role evidence table records which MUST clauses passed cases or review, which were inapplicable, and which remain pending or failed.
- Exit `0` requires complete executable MUST evidence. Exit `1` means a failed MUST in execution or review, or an error producing the report. Exit `2` means executable evidence is incomplete and no MUST finding failed. A passing packet for a review procedure can resolve the review in the evidence table. Procedures marked `executable-coverage` require executable evidence to resolve that gap.
- Share the default report files and retain the original manifest and artifacts as separate evidence. Default output includes case and review verdicts, observed HTTP status codes, and artifact digests. Report target identity, version, and base URL use `sha256:` followed by the SHA-256 of the exact UTF-8 value. Keep real secrets out of those target labels.
- For local debugging, add `--private-diagnostics ./diagnostics.json` to write target metadata, case details, review fields, and HTTP captures to a separate file with restricted permissions. This file and the original review manifest can contain deployment details or record data. Inspect and scrub their contents before disclosing them. `--quiet` suppresses the shareable Markdown on stdout.
- Review the actual artifacts and confirm the reviewer and deployed build independently. Hash checks establish which bytes were reviewed. Governance decisions follow the review, identity, and recommendation process in [GOVERNANCE.md §5](../../GOVERNANCE.md#5-conformance).
