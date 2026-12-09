# PDPP conformance controls v1

Contract ID: `pdpp-conformance-controls/1`. TypeScript import: `@pdpp/conformance-suite/controls/v1`.

The suite defines the scenarios and builds the synthetic fixtures. A product may supply an automated binding or a documented tester step for each operation. A missing operation or input produces a line of Not run guidance, not a product Fail. Server and client control lists can be checked independently.

| Operation | What the tester arranges and observes |
| --- | --- |
| deployment | Boot, reset or tear down an isolated deployment and record its identity, roles, topology and components. |
| clients | Register the suite's public, confidential or hosted clients or set operator-held identity and trust. |
| identities | Arrange synthetic owners, a second subject, an owner credential and a session; observe the subject the AS assigned. |
| declare | Publish, revise or read a declaration, or arrange an owner's acceptance or eligibility. |
| seed | Create, edit or delete synthetic records or blobs through the producer path. |
| owner-review | View and act on a pending request; capture HTML and an image, or the resulting receipt. |
| lifecycle | Use ordinary owner or operator actions on existing grants and tokens, and capture an ending or receipt. |
| clock | Advance the disposable clock or declare short test lifetimes as PIXIT information. |
| restart | Stop and restart the deployment with its persisted state. |
| peers | Point the disposable product at the suite's isolated peers. |
| app-driver (client only) | Drive the client through the selected action and capture what it displayed and stored. |

The [typed contract](v1.ts) defines action inputs and observed outputs. `missingControlsV1` checks the binding inventory and, when provided, the inputs of concrete draft actions. `missingControlMessageV1` formats one line per missing item and returns an empty string when nothing is missing. An opaque reference identifies an isolated fixture object or a capture; it need not expose a secret in a report.

The [adapter mapping](adapter-mapping-v1.ts) assigns each current adapter member to an operation, to a *suite fixture* assembled from ordinary controls and exchanges, or to *drop: white-box* (an independent statement rather than a primitive control). This is a migration inventory, not a change to any adapter or case.
