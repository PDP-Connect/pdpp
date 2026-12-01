<!--
Copyright The PDP-Connect Contributors
SPDX-License-Identifier: Apache-2.0
-->

# Review evidence for PDPP Core

Reviewers can attach findings for a specific PDPP Core clause, claimed role, and deployment. Use a packet when a clause depends on evidence outside the suite's observable surface, such as a consent screen, deployment configuration, or storage behavior across a restart.

## Run and inspect

1. Point the suite at a disposable deployment with synthetic records and dedicated credentials. Record the exact deployed build or commit and configuration. Use an immutable build identifier for the target version.
2. From the repository root, run the CLI. A run with gaps writes its reports and exits `2`.

   ```sh
   node --import tsx packages/conformance-suite/src/cli.ts \
     --target ./target.json --quiet \
     --json ./report.json --requirements-json ./requirements.json
   ```

3. Find the clause in `requirements.json`. Its text, spec line, applicability, per-role outcomes, cases, and gap describe what needs review. Follow the clause even when it has no Section 9 item.
4. Reproduce the behavior for the named role and deployment. For a review screen, record the fixture inputs, the action, and the rendered result. For state that must survive process failure, record the initial state, the operation, the restart or fault boundary, and the state after recovery. Identify which services and storage were exercised so a result from one deployment shape is not used for another.
5. Save the evidence and a short reproduction procedure beside the manifest. Use synthetic records or scrub the files before hashing them. Record the limitations of the evidence in the claim. Repeat the procedure when the build, deployment configuration, or Core snapshot changes.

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

Copy the exact target ID, version, and base URL from the adapter or its configuration. Use one packet per clause and role. Choose `pass` or `fail` when the reviewed artifacts determine the finding. Use `pending` when evidence is incomplete. Use `not-applicable` for a conditional clause only and include evidence showing why the condition is absent.

Add `--review-evidence ./review.json` to the same run command. The CLI checks the manifest against the target, claimed roles, and locked Core digest. It resolves each artifact beneath the manifest directory and verifies its contents against the supplied hash. The reported metadata identifies the reviewed files. Keep the files with the manifest so another reviewer can repeat the verification.

## Interpret and share

- Executable results retain their case outcomes, including `untestable` and other evidence gaps. The per-role evidence table records which MUST clauses passed cases or review, which were inapplicable, and which remain pending or failed.
- Exit `0` requires complete executable MUST evidence. Exit `1` means a failed MUST in execution or review, or an error producing the report. Exit `2` means executable evidence is incomplete and no MUST finding failed. A passing review packet can resolve a clause in the evidence table while the executable result remains incomplete.
- Share the default report files and retain the original manifest and artifacts as separate evidence. Default output includes case and review verdicts, observed HTTP status codes, and artifact digests. Report target identity, version, and base URL use `sha256:` followed by the SHA-256 of the exact UTF-8 value. Keep real secrets out of those target labels.
- For local debugging, add `--private-diagnostics ./diagnostics.json` to write target metadata, case details, review fields, and HTTP captures to a separate file with restricted permissions. This file and the original review manifest can contain deployment details or record data. Inspect and scrub their contents before disclosing them. `--quiet` suppresses the shareable Markdown on stdout.
- Review the actual artifacts and confirm the reviewer and deployed build independently. Hash checks establish which bytes were reviewed. Governance decisions follow the review, identity, and recommendation process in [GOVERNANCE.md §5](../../GOVERNANCE.md#5-conformance).
