# Connector intake

Use `run.sh --kit <data-connectors>/conformance --out <empty-directory>` with Node and the suite and connector dependencies installed, plus Python 3.9 or newer. Add `--only <connector>` for each connector to include in a smaller run.

The suite fetches public OCI artifacts from GHCR, checks the connector manifest and declaration digests from the kit, and hosts the declaration bytes on loopback. It starts the configured file-input connectors with synthetic fixtures and retains raw stdout, stderr, START and exit status. `capture-sha256.txt` indexes the retained inputs, reports and status files. Run `sha256sum -c capture-sha256.txt` from the output directory to check them.

For a previously captured run, use `node --import tsx scripts/connectors-intake/assess.ts <input.json> <assessment.json>` from the suite package. The input takes a declaration by URL and SHA-256, plus an optional raw connector stdout file:

```json
{
  "targetId": "data-connectors/example-runtime",
  "targetVersion": "1",
  "declaration": {
    "url": "http://127.0.0.1:8000/source-declaration.json",
    "sha256": "<64 lowercase hex digits>"
  },
  "transcript": {
    "file": "<path to raw transcript.jsonl>",
    "normalized": "<output path for runtime-output.json>"
  }
}
```

The command checks the declaration digest before assessment. It takes primary keys from the declaration and wraps RECORD messages from stdout for the existing runtime check. The family checks remain the same. The resulting reports lack capture-origin tags and a standard evidence pack, so they are measurement reports only.
