## Why
A completed collection can fail to record when collector and server use different language settings to order stream names.

## What Changes
Add a version 2 terminal commit envelope with UTF-16 code-unit ordering. Preserve version 1 bytes and receipt dispatch. Collectors persist the chosen version before delivery.

## Capabilities
### Modified Capabilities
- `local-device-exporter-collection`: versioned terminal commit canonicalization.

## Impact
The reference contract, collector runtime, server receipt dispatch and downstream vendored copies change together. No normative Core protocol change.
