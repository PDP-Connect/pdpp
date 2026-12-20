<!--
Copyright The PDP-Connect Contributors
SPDX-License-Identifier: Apache-2.0
-->

# Source conformance suite

Run the source suite against an authorized deployment with synthetic or explicitly consenting data. It checks the published declaration for PDPP Core 0.1.0, probes the endpoint inventory, and validates the unprojected records each declared stream serves. These are the three mechanical observations in [Governance §5](../../GOVERNANCE.md#55-sources).

## Run it

<!-- conformance-setup:source -->

1. Prepare the deployment and owner credential. Use a test account with at least one full record in every stream. Obtain a source-scoped **owner** token through the deployment's normal flow. Export it as `PDPP_SOURCE_OWNER_TOKEN`.
2. Save a local manifest like the one below. Set the digest to the SHA-256 of the exact, approved declaration file bytes and use the absolute URL for the deployment's advertised Core query base. Pin the manifest to the deployment revision you intend to test.
3. Write the report to a local file.

```sh
pnpm --silent --filter @pdpp/conformance-suite conformance:source \
  --target source-target.json --allow-target-reads --json source-report.json
```

```json
{
  "data": "synthetic",
  "deployment_revision": "library-sandbox-r7",
  "declaration": {
    "url": "https://sandbox.example.com/source-declaration.json",
    "sha256": "0000000000000000000000000000000000000000000000000000000000000000"
  },
  "endpoint_inventory": {
    "complete": true,
    "endpoints": [
      {
        "url": "https://sandbox.example.com/source-info",
        "method": "HEAD",
        "public": true
      }
    ]
  },
  "query_base": "https://sandbox.example.com/v1"
}
```

Core §5 defines no endpoint inventory. List every endpoint declared by the submitted deployment and its claimed profiles. Use an empty list when there are none. The declaration URL is checked independently, and the runner constructs each Core record read from the query base and the declared stream name. Set `complete` to `false` when you cannot account for the full inventory. The report binds the normalized manifest to the declaration digest and deployment revision. Keep the manifest with the report so someone else can reproduce the observations and match probe indexes to addresses.

Save the exact published declaration bytes as `declaration.json`. Put the SHA-256 of those bytes in `declaration.sha256` in the manifest.

```sh
node --input-type=module -e 'import {createHash} from "node:crypto"; import {readFileSync} from "node:fs"; console.log(createHash("sha256").update(readFileSync(process.argv[1])).digest("hex"))' declaration.json
```

<!-- /conformance-setup:source -->

Open the JSON result in the conformance preview from the same suite revision. The Source card separates the declaration, endpoint inventory and full-record observations. For a repeat run, keep the original report and use a new output file. Compare the declaration and normalized manifest digests before deciding whether the observations describe the same fixture.

Use `HEAD` or `GET` for each endpoint. A 2xx response confirms reachability for that request. With `public: true`, a 404 or 410 fails the probe. Authentication, redirects, unsupported methods and transport errors can leave a probe untested. Use a directly reachable URL for the declaration and query base. The runner uses HTTPS or literal loopback HTTP, sends the bearer only on record requests, and follows no redirects. It sends no writes and includes no record bodies, bearer values, or cursors in reports.

The JSON on stdout includes the deployment revision label, source ID, declaration version, stream names, and the schema or declaration paths associated with issues. Review those labels and paths before sharing the report. Endpoint addresses are represented by indexes into the inventory in your local manifest.

## Interpret the result

| Exit | Status       | Meaning                                                                                                                                                                                                                  |
| ---- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0    | `pass`       | The pinned Core declaration validated, every listed probe passed with a complete inventory attestation, and every stream returned at least one valid full record and reached its final page.                             |
| 1    | `fail`       | A mechanical check found a mismatch, such as a changed declaration digest, malformed schema, missing public endpoint, or served record outside its schema.                                                               |
| 2    | `not-tested` | Evidence is incomplete, for example an empty stream, missing owner credential, inaccessible endpoint, unsupported specification version, or run limit. Invalid CLI input also exits 2 and writes a diagnostic to stderr. |

Reads use no field projection or filters and request 25 records per page. The suite checks at most 20 pages per stream, with 10 seconds and 1 MiB per response. The record count includes each validated instance and canonical key pair once per stream. A repeated pair leaves enumeration incomplete even if the server issues fresh cursors and reaches a terminal page. The suite continues checking later pages for malformed records. An empty terminal stream or an unfinished walk also leaves record evidence incomplete. Use a bounded test account for a full run. The suite checks the observed records within that account's scope. The deployment revision, endpoint inventory completeness, and owner credential's association with the source come from the operator's manifest and setup.

Each record request sends `PDPP-Version: 0.1`. Every HTTP 200 record page must confirm that exact contract with one `PDPP-Version` header. Missing, malformed, duplicate, or mismatched confirmations fail the stream without using that page's records or cursor. The report gives a fixed reason without copying the returned header value.

The stream validator applies the JSON Schema 2020-12 validation vocabulary, where `format` is an annotation. It separately checks Core's primary-key rules and each non-null consent-time value against its declared RFC 3339 format. The declaration validator checks the structure of localized display text. It reports incomplete evidence when the consent-time field type can only be established through schema composition or references. Translation equivalence, descriptions of what data means, and whether period records need `consent_time_content_may_exceed` require review. Custom provenance classes and schemas the validator cannot evaluate leave the run incomplete.

The Source run observes the published declaration and full served records. To observe an authorization server accepting or refusing a declaration, implement `submitDeclarationDocument` on its role adapter and submit each document through the target's admission path under an accepted authority. A publication check cannot establish that admission decision.

`declaration_evidence` links the pinned declaration checks to Core clause IDs. The separate cursor and consent-time members establish only the declaration's structure. Whether a period record can include data outside its own date needs review of the source's records and meaning. These Source observations are outside the AS, RS and client verdicts.

The register records status after its own admissions process. Publisher identity, accountable party, profile claims, and Verified Source review remain governance decisions. Preserve the exact declaration and its digest, the deployment or publisher revision that served it, and evidence of the publication and control checks for the register. The Core AS, RS, and client review packet format covers those roles. See [Governance §5.5 and Appendix A](../../GOVERNANCE.md#55-sources).

The package's [source suite test](test/source-suite.test.ts) starts a loopback fixture with a pinned declaration, two streams, paginated full records and controlled failures.

## Reproduce a saved Source run

A Source run cannot be reproduced exactly yet. An exact rerun needs a deployment revision the runner observed from the deployment itself, and the Source suite records only the revision the operator declared in the manifest. For that reason `--match-report <original-report.json>` always stops with exit 2 and the message "Exact reruns require an observed immutable deployment revision", before any request is sent. It first checks that the original is a Source report, that its suite and Core revision match this checkout, and that it identifies the same Source target. Those checks only decide which refusal message you see.

To check a saved result again, use the same runner checkout, the same manifest and the same source-scoped test owner, and write a new report. Keep the original unchanged and compare the two.

```sh
pnpm --silent --filter @pdpp/conformance-suite conformance:source \
  --target source-target.json --allow-target-reads \
  --json source-rerun.json
```

The new report carries the same pins as the original when the suite, Core revision, manifest and declaration are unchanged. If the declaration or deployment changed, the pins differ: save the new result as a new run. The manifest identifies the declared setup. Keep the fixture and owner account information with the evidence needed to arrange that setup again.

### Hand off a Source run

Keep the manifest as run, the exact declaration bytes and the shareable report together. Record SHA-256 checksums for the declaration and report files. Use the manifest to map probe indexes to endpoints. The report's target pin hashes the runner's normalized manifest, so a file checksum of the manifest can differ from it.

Use a [deployment receipt](REVIEW.md#pin-the-deployment-and-fixture) to establish which build served the declared origin. The report records the revision the operator supplied. Include the synthetic fixture recipe and describe credential requirements by role or environment variable name.
