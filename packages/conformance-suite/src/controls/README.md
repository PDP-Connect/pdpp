# PDPP conformance controls v1

> **Superseded by version 3.** A product team writes to the [adapter contract](../../docs/adapter-contract.md)
> (`pdpp-conformance-controls/3`), not to this interface. The trust model differs: here a binding acts and returns an
> observation the case judges; in version 3 nothing a kit returns decides a verdict, and the suite reads every
> arrangement back itself (contract section 3). Section 11 of the contract maps each version 1 input to version 3.

Contract ID: `pdpp-conformance-controls/1`. TypeScript import: `@pdpp/conformance-suite/controls/v1`.

The suite defines the scenarios and builds the synthetic fixtures. A product may supply an automated binding or a documented tester step for each operation. A missing operation or input produces a line of Not run guidance, not a product Fail. Server and client control lists can be checked independently.

| Operation                | What the tester arranges and observes                                                                               |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| deployment               | Boot, reset or tear down an isolated deployment and record its identity, roles, topology and components.            |
| clients                  | Register the suite's public, confidential or hosted clients or set operator-held identity and trust.                |
| identities               | Arrange synthetic owners, a second subject, an owner credential and a session; observe the subject the AS assigned. |
| declare                  | Publish, revise or read a declaration, or arrange an owner's acceptance or eligibility.                             |
| seed                     | Create, edit or delete synthetic records or blobs through the producer path.                                        |
| owner-review             | View and act on a pending request; capture HTML and an image, or the resulting receipt.                             |
| lifecycle                | Use ordinary owner or operator actions on existing grants and tokens, and capture an ending or receipt.             |
| clock                    | Advance the disposable clock or declare short test lifetimes as PIXIT information.                                  |
| restart                  | Stop and restart the deployment with its persisted state.                                                           |
| peers                    | Point the disposable product at the suite's isolated peers.                                                         |
| app-driver (client only) | Drive the client through the selected action and capture what it displayed and stored.                              |

The [typed contract](v1.ts) defines action inputs and observed outputs. `missingControlsV1` checks the binding inventory and, when provided, the inputs of concrete draft actions. `missingControlMessageV1` formats one line per missing item and returns an empty string when nothing is missing. An opaque reference identifies an isolated fixture object or a capture; it need not expose a secret in a report.

The [adapter mapping](adapter-mapping-v1.ts) assigns each current adapter member to an operation, to a _suite fixture_ assembled from ordinary controls and exchanges, or to _drop: white-box_ (an independent statement rather than a primitive control). This is a migration inventory, not a change to any adapter or case.

### Named optional inputs

Each input below is optional on its operation. The inputs listed on one line come together: a draft that sets one of them must set the others, or the missing one is Not run naming it.

| Operation           | Named inputs                                                                                                                                                                        |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| identities          | relationship `grantor`: `capacity`, `grantorAuthority` (Core 1445-1453)                                                                                                             |
| owner-review        | `approve` with `grantors`, `grantorAuthority`, `jointGrantors`; each grantor needs `capacity` (Core 1445-1453)                                                                      |
| owner-review        | `show` with `language` (the owner's preference, set with `set-language`) and `uiLocales`, which the preference outranks (Core 1075-1082)                                            |
| lifecycle           | `end` or `withdraw` with `cause` `security`: `reason` (Core 1566); `scope` `whole-client` or `server`: `affected` (Core 1566, 1574, 2562); `record-erasure`: `election` (Core 1578) |
| clock               | `advance` with `seconds`, or with `untilMs`, an absolute instant in epoch milliseconds                                                                                              |
| restart             | `restoreFrom` (`backup`, `stale-replica`, `history-loss` or `database-only`) and `terminalEvent` (Core 1817-1828, D1, D1a, D4)                                                                       |
| seed                | `collection` (`success`, `failure` or `confirmation`) and `completedAt` (Core 2184-2195)                                                                                            |
| peers               | kind `declaration-host`: `redirects` and `destinationAddress` (Core 940-944)                                                                                                        |
| app-driver (client) | scenario `downstream-holders`: `downstreamHolders`; `restore-replay`: `restoredBackup`; `clock-rollback`: `clockRollbackSeconds` (Core 1558, 1642, 1662, 2683)                      |

### Declared detected restore paths

Core 1814 binds the restore rules only to a path the AS declares its mechanism detects; a path it does not detect is a limitation of the deployment, not a conformance failure. The `restart` control names the restore a case performs (`restoreFrom`). The deployment declares the paths it detects in `LifecycleDeployment.detectedRestorePaths`, a list using the same names (`backup`, `stale-replica`, `history-loss`, `database-only`). A restore case reads it before it restores:

| Declared list                    | Case outcome                                                                      |
| -------------------------------- | --------------------------------------------------------------------------------- |
| contains the path the case takes | judged as usual                                                                   |
| omits that path (may be empty)   | Not applicable, citing Core 1814 and the declared list                            |
| not declared                     | Not run naming the input `detected-restore-paths`; it is never read from prose    |

The durability statement's free text (`durabilityNotice`) is not an input to this decision.

### Performing a control

`performControl` in [perform.ts](perform.ts) runs one operation for a case. It tries, in order: the binding for the operation, which acts and observes; a legacy invoker that performs the operation through the adapter member the mapping names for it; a documented tester step; and otherwise Not run naming the operation. A missing input is Not run naming the input before any step runs. The result is an observation, a tester step or Not run. It is never Pass, Fail or Error, and the case judges the observation.
