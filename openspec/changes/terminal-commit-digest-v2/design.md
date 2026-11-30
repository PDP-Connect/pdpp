## Design
Version 1 retains localeCompare exactly. Version 2 compares stream names with JavaScript relational operators (UTF-16 code units). Status sets and object keys already use code-unit order. Unknown versions fail explicitly.

The request already carries version; absent means version 1. The server stores the envelope version beside the receipt. Retries read the persisted request, never select a new version. Existing receipt schema version remains separate from envelope version.

The server advertises supported terminal commit versions in the existing authenticated state response. New collectors require version 2 support before starting a new run and recheck before delivering a queued version 2 commit. Unsupported servers leave queued work retryable with an explicit upgrade message. Old servers return a generic invalid_request for version 2, so automatic fallback cannot safely distinguish a version refusal from malformed data. Capability detection avoids sending an unsupported commit or changing its identity after delivery.

The collector cannot depend on the private, source-only reference-contract package as a published runtime dependency. It carries an exact source copy checked against the server vendor package. Downstream tarballs remain checked against the pinned pdpp source.

## Expect it to work because:
Both parties dispatch on the version already carried on the wire. UTF-16 order needs no locale data. The request version and stored envelope version prevent retries from changing bytes. The wire inspection settled the likeliest-wrong assumption: the collector already sends version.

Prior art: RFC 8785 orders UTF-16 code units. Versioned objects in Matrix, Data Integrity and IPFS preserve old verification rules rather than re-hashing historical objects.

## Acceptance
Pin the English v1 digest; compare v2 bytes in Danish and English child processes; verify request dispatch, unknown-version refusal, stored receipt replay, collector receipt checks, and v1 durable retries.

## Retirement
Remove version 1 only after every collector sends version 2 and all persisted version 1 work and replay obligations have drained.
