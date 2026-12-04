# PDPP Core conformance reports

Design proposal for the locked Core v0.1.0 text. Suite baseline `4656a429ceac84cdf2480722d381b9146b9b0b23`.

## Summary

A conformance report answers one question for each claimed role. Did this named deployment meet every applicable Core requirement, and what evidence supports that conclusion?

| Decision | Rule |
| --- | --- |
| 1. Outcomes | Use **Pass**, **Fail**, **Not applicable** and **Not verified**. Missing evidence remains visible and blocks the claim. Attach the source to every finding of inapplicability. |
| 2. Capability declarations | Before a run, the accountable operator signs a role and deployment inventory. The suite evaluates conditions derived from locked Core and checks evidence against the inventory. A legacy flag cannot waive a requirement. |
| 3. Requirement levels | Applicable MUST and MUST NOT duties gate the role, including required behavior in §9 without a keyword. Publish SHOULD results separately. Record the choices that Core permits through MAY. |
| 4. Evidence | Give each required assertion an evidence method and a completion rule. Use ordinary exchanges, passive deployment records, isolated controls, or reviewed attestations. Close a clause only when every applicable part has evidence. |
| 5. Attestation | The accountable entity signs for duties that tests cannot establish. A reviewer checks a scoped packet. The report labels the covered duties as attested and reviewed. A Core assertion that requires observation remains unverified until observed. |
| 6. Subject | Identify the party that holds the grant and the components that act for it. Each role makes its own guarantee. A client may use controlled peers for its claim. A product combination needs its own interoperability evidence. |
| 7. Publication | Publish the role outcome, version and configuration, row-level reasons, evidence methods, peer scope and reproduction kit. The UU API result today is an incomplete client assessment. |
| 8. Targets | Calibrate on real implementations that witness each passing path, and claim on identified product deployments. No implementation is the reference; data-connect is a product target like any other. Close suite gaps, fix target failures and document genuinely absent capabilities. Release a claim-ready suite only when every required path can reach a real verdict. |

**Expected result and proof.** Core already identifies the roles, the expected behaviors and the observation rules for held data. The suite already inventories normative clauses and has an evidence procedure for each MUST. This design keeps that inventory and replaces the independent roll-ups with a single assessment of each assertion. A small fixture can prove that all four outcomes survive every report layer. A role can reach a complete pass only when the full plan runs, the required observations match, and the evidence identifies the right subject. The largest open risk is that the reference deployments cannot yet supply some of those observations. Verify the highest-value ordinary exchange for each missing fixture before building that adapter. A fake successful fixture cannot clear this gate. **High confidence in the report model, with medium confidence that the current reference deployment can supply the evidence.** [Core §9] [Audit] [Plans] [Dots]

**Evidence key.** High means directly supported by locked text, pinned code, a retrieved report, or a named primary source. Medium means an inference, a static diagnosis, or a proposed choice that needs an implementation check. Low means an open interpretation or missing measurement. Confidence in a proposal describes its evidence and remaining checks. A confidence label on a group applies to its rules and rationale unless a row specifies another label.

## 1. Outcomes

**High confidence.** §9 line 2506 makes every applicable requirement part of the claim. Line 2658 requires an observation for a held-data assertion and explicitly calls the missing result `UNVERIFIED`. Line 2660 requires mandatory and supported subcases to run and requires evidence for an unsupported option. C7 and O9a apply that rule to registered, supported profiles, and O2 applies it per disclosure surface. Case reports preserve these meanings at every layer. [Core §9] [EARL] [Inferno] [PCI]

| Outcome | Decision rule |
| --- | --- |
| **Pass** | The condition holds, every required evidence slot has a valid finding, and the findings establish the assertion for the scoped subject. For duties designated for attestation, the evidence mode shows the accepted attestation and its review. |
| **Fail** | A valid observation contradicts a binding duty, or a qualified review establishes a contradiction for a review duty. A target's demonstrated absence of a mandatory surface is a failure. A test's expected refusal can be a pass. |
| **Not applicable** | An explicit condition in Core is false for this subject or subcase. Cite the condition and attach a valid claim or authoritative metadata and the required checks. Keep the row visible. |
| **Not verified** | The run lacks sufficient valid evidence. Reasons include an unknown condition, ambiguous Core text, a missing fixture, an unavailable peer, incomplete coverage, a harness error and pending review. Credit zero. |

Scopes are **assertion × role × subject × variant**. A variant is a Core-relevant case such as a deployment topology, profile version, storage failure domain or supported entry point. Start from the pinned plan and materialize every row in scope, including rows with no case. The inapplicability count covers assessed roles and active items. Preserve retired items as plan history.

Evaluate presence, absence or unknown before arranging a case. For each set of expected children, a valid failure takes precedence. An unresolved child then makes the parent **Not verified**. If all children have evidence of inapplicability, the parent is **Not applicable**. Otherwise the parent passes when every remaining child passes. A parent with no evidence slots is **Not verified**. A claim that conflicts with a witnessed feature cannot suppress a witnessed failure. Validate artifacts and their role attribution before using them in either direction. Preserve the original case and observation counts for diagnosis.

| Existing collapse point | Required change |
| --- | --- |
| [Runner] `runner.ts:240–254` | Replace boolean applicability with the plan's evidence-backed result and condition ID. Return **Not applicable** with evidence for known absence. Return **Not verified** for unknown applicability or failed setup. Require a named blocker for old skip calls. A witnessed wrong RS version is a version assertion failure where the contract requires version selection. Dependent cases are **Not verified**, citing that assertion, unless a case has an explicitly valid version-independent oracle. An unrelated runner exception is a harness error with **Not verified**. Preserve an explicit target assertion failure. |
| [Clause roll-up] `requirements.ts:160–161, 254` | Assess required assertion slots for the exact clause and role. Carry the deciding and contributing evidence IDs. Remove the unsupported-to-skip map and the permanent partial ceiling. A pile of unsupported cases cannot establish a false predicate. |
| [Numbered-item roll-up] `result.ts:280–316, 436, 530, 590–601` | Assess the item's required assertions and linked clauses in scope. Derive coverage and exit status from those findings plus all applicable standalone MUSTs and required scenario assertions. Keep advisory and retired rows visible outside the mandatory count. An item with one declined option and a passing mandatory path can pass. |
| [Scenario roll-up] `section9-scenarios.ts:231–251` | Feed the same evidence-backed applicability result to each assertion and role. Emit Core's `NOT APPLICABLE`, `UNVERIFIED`, `PASS` or `FAIL` at the assertion. Keep required adapter observations and positive controls mandatory. A reviewer may authenticate and judge a real capture. A paper statement alone leaves that assertion `UNVERIFIED`. |

Exit 1 indicates an observed required failure. Exit 2 indicates an incomplete assessment with no observed required failure. Exit 0 requires a complete pinned plan, valid identity and complete passing automated evidence for every applicable required assertion. A report or invocation error that prevents output remains a CLI error. An incomplete setup writes a report when the suite can identify the plan and subject. Publish reviewed role findings separately from the automated exit until governance approves a change to admissions. A role can show **Conformant by self-claim** only with complete assessed evidence and an active signed claim. §5 of this design states the distinction. **High confidence in the Core rules, with medium confidence in reader and admission compatibility until tested.** [Core §9] [Review guide] [Governance] [Kubernetes]

**Rejected.** OpenID accepts some skips in its certification program. Copying that policy would erase the distinction that Core requires and that Inferno and PCI preserve. Renaming every skip to **Not applicable** would grant exclusions without evidence. Counting missing prerequisites as target failures would blame a target for an unarranged case. [OpenID prior art] [Inferno] [PCI]

## 2. Capability declarations

**High confidence in the authority rule. Medium confidence in product evidence availability.** The suite owns a versioned registry of Core conditions. Each entry gives its Core citation, quantified scope, allowed evidence and a check. Operators declare deployment facts against predicates the suite derives from Core. Use this split before and after issue #490. [Core §9] [#490] [Common Criteria] [PCI]

Before setup, freeze a signed JSON inventory. Record the schema version, locked Core digest, suite and plan digests, subject ID, role, artifact and configuration identities, signing entity and date. Include every declared capability and each applicable inventory dimension with `present`, `absent` or `unknown`, its scope and evidence references. Scope may be deployment, entry point, stream, feature, surface, integration or profile URI and version. A suite parser checks schema, identity, freshness and allowed predicates. A test then checks normative metadata, a controlled exchange or approved evidence for the declared condition, as the plan specifies. A signed claim is sufficient in conditions that allow one when no stronger contradictory evidence exists and the claim names the full inspected boundary. Human review checks private absence claims where inventory inspection is necessary. Undeclared facts default to unknown. Seal the declaration digest in the run. Reconcile a contradiction and rerun against a new declaration. Preserve the original finding in the run history. [Core §9] [Review guide] [CC/assurance research]

| Role | Who signs and what the suite checks |
| --- | --- |
| Authorization server (AS) | The AS operator signs for issuer, topology, enabled authorization and owner entry points, client-initiated revocation, and registered processing permissions. Compare the declaration with authenticated topology evidence, issuer metadata such as `revocation_endpoint`, the registered profile inventory, and known-good grant and lifecycle exchanges. Use owner consent captures for supported owner-facing paths. A missing required lifecycle advertisement fails when observed on the correct issuer. |
| Resource server (RS) | The RS operator signs for protected resource and query base, topology, token kinds, self-export support, freshness, signed blob delivery, evidence types, and any companion action profile. Compare with protected-resource metadata and ordinary reads on synthetic streams. Verify delivery variants through actual redirect or direct responses. Use an independent AS↔RS trace to verify separated behavior. |
| Client | The grant holder signs with the technical operator where delegated. Declare issuer-selection rules, request and read modes, provenance policy, optional own disconnect, supported profile versions, and where the client or its agents holds, uses, relays, or discloses data. Check a controlled peer's capture and the client's effective config, storage and integration inventory. Assess O2 per surface. A missing sample of a surface proves only that the sample did not exercise it. |
| External actor | The accountable publisher or operator signs for a declaration, profile, registry entry, report artifact or runtime. Pin its exact artifact and provisioned scope. Validate the relevant schema, registry and metadata or inspect the specified controls. Publish these findings with the artifact. |

### Interim under locked Core

| Current signal | Treatment |
| --- | --- |
| `separatedDeployment` | Replace with scoped topology evidence. Exercise the separated branch when present and the co-located obligations when present. Do not disable the common duties. |
| `selfExport` | Keep the RS-13 SHOULD visible and check the Core discovery value against actual behavior. A truthful false value can explain an unfollowed SHOULD. A required metadata or common owner-operation duty still gates. |
| `refreshTokens` | Separate the AS-35 recommendation from mandatory behavior when refresh or family state exists. Prove the path's absence from the scoped issuance policy and controls if claiming inapplicability for that path. AS-32's ordinary token result still gates. |
| `views` | Evaluate the exact clauses about view definitions, selection and resolution separately. AS-13's frozen sort field and client read-query refusal still apply. The sender-side opaque identifier assertion on a client requires its own Core scope and evidence. |
| `blobs`, `incrementalSync`, `ownerTokens` | Treat them as setup inputs pending removal as waiver switches. RS-1 names blob GET and owner DELETE. RS-7 requires sync for every stream. Seed a blob, owner credentials and history where the plan needs them. A verified missing required operation fails. A fixture that could not arrange it is **Not verified**. Signed-URL delivery is a separate conditional path. |
| `singleUseGrants` | Test AS-10 when the target issues a `single_use` grant. A false flag cannot exempt it. If no valid setup works, distinguish observed violation of an unambiguous Core requirement from the unresolved question of mandatory issuance support. Until #490 settles that scope, report the unresolved part **Not verified**. |
| Fixture and lifecycle flags | Compound keys, disposable namespace, clock and injected faults are fixture facts. Feature absence cannot follow from their absence. Profile inventory, packages, device code, redelivery, cache, processor and backup require an explicit Core trigger and checked evidence at the right scope. |

Keep the required base rule in both branches of any variant. For example, exercise unknown processing-permission refusal when the authorized profile inventory is empty. Apply C7 and O9a once per supported registered profile with its exact version and authority scope. An empty inventory can support inapplicability only where it is authoritative for the role and profile. Unresolved triggers such as CL-5's replacement sentence, action-specific RS-27 scope or questionable legacy flags remain visible as `spec-interpretation` where they actually affect the verdict. Issue #490 should state the per-role mandatory-to-implement set, the optional set and canonical evidence for each option. Do not promote candidate rules to locked Core ahead of governance. **High confidence for the explicit text, with low confidence for the listed disputed interpretations.** [Core §9] [Audit] [#490]

**Rejected.** A capabilities list inferred only from test discovery would confuse a temporary failure with absence. Free-form declarations without locked predicates would allow each implementer to define its own Core. Requiring new normative discovery fields before starting would delay evidence for conditions the locked text already identifies. [PCI] [OpenID prior art]

## 3. Requirement levels

**High confidence.** Use the suite's locked clause inventory, its explicit exclusions and the actual §9 role text. The raw lexical counts in the brief are 781 MUST, 228 MUST NOT, 53 SHOULD and 113 MAY. The audit found 706 distinct normalized MUST-level clauses, 660 binding at least one Core role. Assess shared clauses per role and use the role inventory as the result denominator. [Core §9] [Audit] [Plans] [BCP 14]

| Source of duty | Assessment |
| --- | --- |
| MUST and MUST NOT | Gate every applicable duty, including mandatory negative behavior when optional permission is absent. Include standalone clauses. Record the cited text, actor and applicability rule. |
| SHOULD and SHOULD NOT | Publish **Followed**, **Not followed** or **Not tested** with evidence or reason. For a condition demonstrably absent, report it as **Not tested — condition absent**, with the evidence. Show the implementer's reason for an observed deviation. Only separate mandatory duties affect the gate. A valid unexercised recommendation stays visible. |
| MAY | Record supported or declined implementation choices where they create an independent capability or conditional obligation. A local permitted response or policy choice stays a permitted alternative in the oracle. Exercise the conditions on supported options. |
| §9 numbered items | Split required, advised and optional sentences into assertions. Each required sentence gates even when it has no keyword. Retain links to matching clauses and reuse the same finding. Create an explicit assertion where no clause matches. Keep AS-17 as unused. Treat AS-35 and RS-13 according to their SHOULD text. |
| §9 scenario assertions | Treat each named role and applicable mandatory subcase as a duty. Map to clause IDs where they share the same fact. Retain a distinct slot where they require a different observation. |

One observation may provide evidence for several requirements. Maintain separate counts for executable cases, clauses, numbered items and scenario assertions. Role verdicts derive from the required obligations, with no double credit or percentage threshold. Author a proof for each item split, including AS-13 with its mix of view, sort field, query refusal and optional owner view resolution. Compare the locked-source inventory and item bodies in CI so removing a case or editing a catalogue row cannot lower the denominator. [Core §9] [Plans] [Common Criteria] [Kubernetes]

**Rejected.** A BCP 14 keyword scan alone would miss required §9 behavior such as AS-50 and CL-28. Assigning the item one keyword level would lose mandatory assertions in mixed text. Making every MAY a test gate would add duties that Core does not impose. [Core §9] [BCP 14]

## 4. Evidence for each required assertion

**High confidence in the existing procedure inventory and in the boundary between observation and declaration. Medium confidence in individual deployment seams.** Reuse the existing [Plans]. They cover every normalized MUST via `validateEvidenceProcedures` and name setup, controls, observations and applicability evidence. The audited role plans expose 370 AS, 201 RS and 119 client MUST clause-role rows. The full matrix also includes external actors. Use each procedure and its clause text as the source for evidence assignments. The suite must validate the full assignment, including §9-only assertions, before a report can claim complete scope. [Audit] [Plans] [Core §9]

### Evidence assignment

Assign a method to each required observation in each procedure. A mixed procedure becomes a conjunction of slots. For each slot record its clause or item ID, role, condition, variant, method, required artifacts, independent expectation, and what counts as a contradiction. Apply this table to the existing procedures. It also applies when a case or usable fixture is still missing. [Plans] [Stateful test prior art] [FIDO]

| Evidence method | Assignment rule |
| --- | --- |
| Ordinary exchange | Use when an ordinary protocol or product operation exposes the required behavior. Examples include a client's real authorization request, AS discovery and approved issuance, and an RS read with a frozen grant. Run the normal operation against the target. Capture observed inputs and outputs and compare with independently seeded expectations. |
| Passive evidence | Use when the expected fact is in real deployment records, user-visible captures or authenticated peer traces. Examples include approved consent text, actual retention jobs, version history, and a read decision linked to an introspection exchange. Record its source, phase, correlation, completeness and scope. A fixture that returns the result it expects supplies no observation. |
| Test-only control | Use when a repeatable observation requires arranging time, restart, crash, restore, interruption, replication or history loss. The control proves the setup occurred. It must be paired with the resulting ordinary or passive observation and its working control case. Record the exercised operation, storage surfaces and failure domains. |
| Signed attestation and review | Use for a required fact about policy, exhaustive inventory, legal or organizational commitment, or design beyond the test's observation boundary. Existing `deployment-review` and `specification-review` entries supply candidates. Inspect their stated observation first. An observable owner display or storage outcome remains an observed slot even if a person judges the capture. A `mixed-evidence` procedure retains the executable slots and adds a scoped review slot for the question the test cannot answer. |

An `executable-coverage` slot must stay open until the required evidence exists. A `deployment-review` tag does not itself justify a declaration-only slot. For example, client disconnect needs actual screen and state evidence where required. `processing-registration-contract` needs the versioned registry artifact and its role findings, plus an actual advertisement and issuance observation where its clause requires them. Record review of the registry signature and identity separately. Each clause that is currently partial gets explicit missing slots from its gap note and Core text. Unparsed coverage is an open slot called **Evidence plan incomplete** and blocks a pass until the plan names the missing observation. This design specifies how to assign methods for the whole inventory. The build plan includes authoring and checking the per-slot assignments against the existing 706-clause procedures and §9. [Plans] [Review guide] [Core §9]

| Procedure family and named example | Required evidence plan |
| --- | --- |
| AS selection, privacy and consent. AS-13, AS-51, AS-54. | Ordinary synthetic requests and actual issuance or refusal. Passive evidence for the retained declaration, independent owner choice, approval artifact and timing method. Exercise each supported entry point and required control variant. Keep the privacy-method review and the measurements. |
| AS/RS lifecycle and durability. AS-44, P and D subcases. | Ordinary issuance, revocation, assessment and reads. Passive order, serving identity and independent durable state evidence. Isolated time and restore controls exercise each claimed relevant failure domain. A missing domain blocks completion. |
| RS sparse projection, version, history and links. RS-11, RS-20, RS-30. | Ordinary requests and results, independently seeded data and frozen grants. Passive record versions and lookup observations where needed. History controls only where the expected boundary needs them. |
| Client held-data, lineage and egress. CL-20–26, C7, O2 and O9a. | Controlled peers drive ordinary exchanges. Passive observations cover actual acquisition, release, storage, processing and processor relay. Use isolated time and restore controls for deadline and backup tests. Use reviewed policy and inventory for residual duties. Erasure receipts cannot substitute for a deletion observation. |
| External source, profile, registry and publisher duties. | Assess exact artifacts and ordinary published endpoints. Observe admission, record schemas, profile registration and publication behavior where specified. Review signed controls for the remaining publisher or operator facts. Keep the observations owned by the role that produced them. |

### Isolate controls and bind builds

Require a disposable conformance deployment for destructive or time/state-altering controls. Use synthetic owners and data, dedicated credentials, isolated storage and queues, and owned peers. Permit targeted setup through normal operations or a private control plane reachable only inside the isolated environment. Identify scope before mutation and tear down after success or error. Never require a Core production endpoint for fixture controls. The runner and adapter cannot replace unavailable product behavior with a computed pass. A non-destructive ordinary exchange can run against the identified product deployment with authorized synthetic data. [Core §9] [Dots] [Stateful test prior art] [Kubernetes]

For production attribution, first compare runtime artifact digests for each evaluated workload between the conformance deployment and the active production release. Use full image or serverless bundle digests and platform-specific artifact IDs with verified deployment provenance. A source commit or a manifest hash alone leaves runtime identity open. Record release and rollout scope, relevant dependency and schema revisions, flag/configuration digests, topology and the selected implementations of enforcement and storage. Provide an allowlisted diff for synthetic data, credentials, addresses and isolated control inputs. A trustable platform or deployer records what ran in each environment. Verify that specified controls change only the conditions under test. Disable the control interface and document its exclusion from the production boundary. Require a repeatable ordinary-path check where the control changes a relevant dependency. If build or relevant behavior differs, claim the test deployment only until matching product evidence exists. Repeat affected cases when a material configuration or artifact identity changes. **High confidence that these checks establish artifact identity and declared scope. Medium confidence that platforms provide equivalent runtime identity receipts.** [Review guide] [Common Criteria] [SLSA] [in-toto]

The independent fixture reviews give a practical first test for each fixture family. For sparse projection and record history, start with genuine issuance and independent seed/readback. For lifecycle and separated introspection, correlate the actual role decisions with the committed events or issued context. For the passive archive, import complete records with their working controls. One single-instance client read appears possible through the existing AS adapter. The owner scope and disposability proof still require independent evidence. The inspected adapter has no demonstrated route for provider-native identity, owner-neutral selection capabilities and preset readback, URL-hosted identity admission and host policy, or exact Core declaration admission. Leave those findings unverified until the actual route or evidence source is established. **Medium confidence in those limits, based on static inspection.** [Sparse and record fixtures] [Lifecycle fixture] [Separated fixture] [Passive archive] [Single-instance fixture] [Provider identity] [Selection capabilities] [URL identity] [Declaration admission]

### Clause completion

Every applicable slot must pass by its designated method. Include required negative and positive controls and every required variant. A valid fail remains visible even if another part lacks evidence. An absent optional slot cannot cover a required slot. A case may supply evidence to several slots if each link names exactly what it establishes. A review may close the part assigned to review and leave an executable gap open. A mixed clause can pass once both parts pass. For example, an AS owner-disposition explanation can combine a real captured review with a reviewed finding on the wording. If the capture lacks a required stage, the clause stays **Not verified**. This removes the permanent partial ceiling on 486 clauses while preserving the actual gaps. [Audit] [Plans] [Review guide] [EARL]

**Rejected.** A uniform fixture API would turn implementation seams into protocol endpoints. Trusting a test-only build from the same source would miss binary and configuration differences. Treating a passing case as coverage of a whole clause would discard the unexercised behavior recorded in the audit. [Core §9] [Dots] [Common Criteria]

### Evidence assignments for the locked clause inventory

This crosswalk covers all 706 normalized MUST and MUST NOT clauses in the pinned suite. Each row names its existing evidence procedure. The methods apply to the relevant assertions and roles in that row. For example, a clock control is necessary for a deadline slot and inapplicable to a discovery slot in the same procedure. The procedure names the expected observation, controls and associated review question. Use those fields and the locked clause to assign the individual evidence slots. The build must validate each assignment and each §9-only assertion. **High confidence in clause coverage of the crosswalk. Medium confidence in the ease of supplying the methods.** [Plans] [Audit]

<details>
<summary>Evidence methods and clause IDs by procedure</summary>

**Exchange** includes a deterministic check of an exact published artifact. **Passive** means evidence from a deployment recorder or observed artifact. **Control** means isolated setup paired with observation, only for the variants that need it. **Attestation** means signed statement and review of a residual duty or a reviewed specification requirement. When a reviewer judges a real capture, the evidence retains its observed method.

| Existing evidence procedure | Methods | MUST clause IDs |
| --- | --- | --- |
| `separated-introspection` | Exchange + Passive | `2.2-1`, `2.2-2`, `8.3-8`, `9.1-18`, `10.2-1` |
| `signed-token-revocation` | Exchange + Passive + Control | `2.2-3`, `8.3-21`, `10.2-2` |
| `processing-registration-contract` | Exchange + Passive + Attestation | `2.5-1`, `6.8-3` |
| `live-upstream-scope` | Exchange + Passive | `3.0-1` |
| `recipient-token-custody` | Passive + Attestation | `3.0-2` |
| `append-only-ingest` | Exchange + Passive | `4.2-1`, `4.2-2` |
| `declaration-enums` | Exchange + Passive | `4.2-3`, `6.7-2` |
| `unknown-serving-semantics` | Exchange | `4.2-4` |
| `record-fields` | Exchange + Passive | `4.3-1`, `4.3-2`, `4.3-3`, `4.3-7`, `4.3-8`, `4.7-13`, `4.7-14`, `4.7-15`, `4.7-16`, `4.7-17`, `4.7-18`, `4.7-19`, `4.7-20`, `4.7-21`, `4.7-22`, `4.7-23`, `8.12-4` |
| `client-projection` | Exchange | `4.3-4` |
| `envelope-consent` | Exchange + Passive | `4.3-5`, `4.3-6` |
| `sync-visibility` | Exchange + Passive | `4.4-0`, `4.4-2`, `4.4-4`, `4.4-5`, `4.4-6`, `4.4-7`, `4.4-14`, `4.4-15`, `4.4-17`, `8.12-14`, `8.12-17`, `8.12-19`, `8.12-28` |
| `opaque-tokens` | Exchange | `4.4-1`, `4.4-3` |
| `client-sync-state` | Exchange + Passive + Control | `4.4-8`, `4.4-9`, `4.4-12`, `4.4-13`, `4.4-16`, `8.12-1`, `8.12-13` |
| `expired-sync-token` | Exchange + Passive + Control | `4.4-11` |
| `record-key-wire` | Exchange + Passive | `4.6-1`, `4.6-2`, `4.6-5`, `4.6-7`, `4.6-8`, `4.6-10`, `4.6-11`, `8.13-4` |
| `primary-key-schema` | Exchange + Passive | `4.6-3`, `4.6-4`, `5.3-3` |
| `record-ingest-invariants` | Exchange + Passive + Control | `4.6-6`, `4.6-9`, `4.6-12` |
| `evidence-binding` | Exchange and passive / attestation by duty | `4.7-2`, `4.7-3`, `4.7-4`, `4.7-8`, `4.7-11`, `4.7-29` |
| `client-evidence` | Exchange + Passive | `4.7-9`, `4.7-10`, `4.7-12`, `4.7-31` |
| `evidence-disclosure` | Exchange + Passive | `4.7-24`, `4.7-25`, `4.7-26` |
| `evidence-profile-text` | Attestation | `4.7-30` |
| `blob-media-type` | Exchange and passive / attestation by duty | `4.10-1` |
| `cross-stream-read` | Exchange + Passive | `4.11-1`, `4.11-2`, `4.11-3` |
| `cross-stream-sync-history` | Exchange + Passive + Control | `4.11-4`, `4.11-5`, `4.11-6`, `4.11-7`, `4.11-8`, `4.11-9` |
| `publisher-trust` | Exchange + Passive + Attestation | `5.3-1`, `5.10-3` |
| `declaration-structure` | Exchange + Passive | `5.3-2`, `5.3-6`, `5.3-8`, `5.3-9`, `5.4-4` |
| `sorting-freeze` | Exchange + Passive + Control | `5.3-4`, `8.12-20`, `8.12-29`, `8.12-30`, `8.12-31`, `8.12-32` |
| `source-selection-support` | Exchange + Passive | `5.3-7`, `6.11-14` |
| `required-field-intent` | Passive + Attestation | `5.3-10` |
| `language-declaration` | Exchange + Passive | `5.5-1`, `5.5-2`, `5.5-3`, `5.5-6`, `5.5-7` |
| `language-meaning` | Passive | `5.5-4` |
| `consent-language` | Exchange + Passive | `5.5-5`, `6.5-1`, `6.5-3` |
| `consent-time-declaration` | Exchange + Passive | `5.3-5`, `5.6-1`, `5.6-2`, `5.6-3` |
| `period-record-content` | Passive + Attestation | `5.6-4` |
| `owner-date-meaning` | Passive + Attestation | `5.6-7`, `5.6-9` |
| `consent-time-presentation` | Passive + Attestation | `5.6-5`, `5.6-6`, `5.6-10`, `5.6-11`, `5.6-12` |
| `views-and-declaration-evolution` | Exchange + Passive | `5.8-2`, `5.8-3`, `5.8-4`, `5.10-9` |
| `declaration-authority-selection` | Exchange + Passive | `5.10-1`, `5.10-2` |
| `declaration-equivocation` | Exchange + Passive | `5.10-4` |
| `declaration-fetch-policy` | Exchange + Passive | `5.10-5`, `5.10-6` |
| `safe-display-text` | Passive | `5.4-5` |
| `source-kind-enforcement` | Exchange + Passive | `6.7-1`, `6.7-3`, `6.7-4` |
| `profile-source-kind-namespace` | Exchange and passive / attestation by duty | `6.7-5` |
| `append-only-profile-instructions` | Attestation | `4.6-13` |
| `evidence-profile-record-binding` | Exchange + Passive + Attestation | `4.7-5`, `4.7-6`, `4.7-7` |
| `evidence-delivery-and-verification` | Exchange + Passive + Attestation | `4.7-28` |
| `context-safe-rendering` | Passive + Attestation | `5.10-7`, `5.10-8` |
| `rar-type-and-members` | Exchange | `6.0-1`, `6.6-5`, `6.6-6`, `8.4-3` |
| `client-identity-review` | Exchange + Passive | `6.1-2`, `6.1-4`, `6.1-5`, `6.1-6`, `6.1-8` |
| `client-trust-presentation` | Passive + Attestation | `6.1-9` |
| `client-trust-presentation-review` | Exchange + Passive | `6.1-10` |
| `public-registrations` | Exchange | `6.2-2` |
| `client-claims-review` | Passive + Attestation | `6.3-1`, `6.4-1` |
| `purpose-authorization` | Exchange + Passive | `6.6-2`, `A.0-1` |
| `processing-permission-negotiation` | Exchange + Passive | `6.8-1`, `6.8-2`, `6.8-4`, `6.9-7` |
| `processing-version-immutability` | Exchange + Passive + Attestation | `6.8-5`, `6.8-6`, `6.8-7` |
| `processing-registration-erasure` | Exchange + Attestation | `6.8-8`, `6.8-9`, `6.8-10`, `6.8-11`, `6.8-12` |
| `processing-recipient-registration` | Exchange + Attestation | `6.8-13`, `6.8-14`, `6.8-15`, `6.8-16`, `6.8-17`, `6.8-18` |
| `processing-permission-approval` | Exchange + Passive | `6.8-19`, `6.8-20`, `6.8-21`, `6.8-22`, `6.8-23`, `6.8-24`, `6.8-25`, `6.L1156-1`, `6.16-14` |
| `training-input-scope` | Exchange + Passive | `6.9-1`, `6.9-2`, `6.9-3`, `6.9-4` |
| `training-recipient-restriction` | Exchange + Passive + Attestation | `6.9-5` |
| `training-operator-use` | Passive + Attestation | `6.9-6` |
| `training-description` | Exchange | `6.6-4`, `6.10-2` |
| `training-expiry` | Exchange + Passive | `6.10-4`, `6.10-5`, `6.10-6` |
| `training-owner-terms` | Passive + Attestation | `6.10-3` |
| `training-owner-terms-review` | Passive + Attestation | `6.10-7`, `6.10-8`, `6.10-9`, `6.10-10` |
| `stream-eligibility-and-necessity` | Exchange + Passive | `6.11-1`, `6.11-2`, `6.12-12`, `6.12-13`, `6.12-14`, `6.14-5`, `6.14-6`, `6.14-7` |
| `selection-shape` | Exchange + Passive | `6.11-3`, `6.11-4`, `6.11-5`, `6.11-13`, `6.11-19`, `6.11-20`, `6.11-22`, `6.17-1` |
| `reviewed-required-fields` | Exchange + Passive | `6.11-6`, `6.11-7`, `6.11-8`, `6.11-9`, `6.11-10`, `6.11-11`, `6.11-12`, `6.14-3`, `6.14-4`, `7.2-1`, `7.2-2`, `7.2-3`, `7.2-4`, `7.2-5` |
| `typed-consent-bounds` | Exchange + Passive | `6.11-15`, `6.11-16`, `6.11-17`, `6.11-18`, `7.10-1`, `7.10-2` |
| `private-entry-validation` | Exchange + Passive | `6.12-1`, `6.12-3`, `6.12-4`, `6.12-5`, `6.12-6`, `6.12-7`, `6.12-8`, `6.12-9`, `6.12-10`, `6.12-11`, `6.12-22`, `6.12-23`, `6.12-24`, `6.12-25`, `6.12-26`, `6.12-27`, `6.12-28`, `6.12-29` |
| `privacy-refusals` | Exchange + Passive | `6.12-15`, `6.12-16`, `6.12-17`, `6.12-18`, `6.12-19`, `6.12-20`, `6.12-21`, `6.12-31`, `6.12-32`, `6.12-33`, `6.12-34`, `6.15-13` |
| `privacy-timing` | Passive + Attestation | `6.12-30` |
| `owner-ceiling-and-choices` | Exchange + Passive | `6.13-1`, `6.13-2`, `6.13-3`, `6.14-1`, `6.14-2`, `6.14-8`, `6.14-9`, `6.16-19`, `6.16-20` |
| `authorization-minima` | Exchange + Passive | `6.15-1`, `6.15-2`, `6.15-3`, `6.15-4`, `6.15-5`, `6.15-6`, `6.15-7`, `6.15-8`, `6.15-9`, `6.15-10`, `6.15-11`, `6.15-12`, `6.15-14`, `6.15-16`, `6.15-17`, `6.15-18` |
| `exact-authorization-minimum-bounds` | Passive + Attestation | `6.15-19` |
| `client-application-sufficiency` | Exchange + Passive | `6.15-15`, `8.11-1` |
| `recipient-authority` | Exchange + Passive | `6.16-1`, `6.16-2`, `6.16-3`, `6.16-4`, `6.16-5`, `6.16-6`, `6.16-8` |
| `recipient-companion-terms` | Attestation | `6.16-7` |
| `recipient-reviewed-terms` | Exchange + Passive | `6.16-9`, `6.16-10`, `6.16-11`, `6.16-12`, `6.16-13`, `6.16-21`, `7.2-8` |
| `onward-and-held-data-review` | Passive + Attestation | `6.16-15`, `6.16-16`, `6.16-17`, `6.16-18` |
| `grant-count` | Exchange | `7.0-1`, `7.0-2` |
| `grant-fields-contract` | Exchange | `7.1-1`, `7.2-18` |
| `grant-review-binding` | Exchange + Passive | `6.3-2`, `7.2-6`, `7.2-7`, `7.2-9`, `7.2-10`, `7.2-11`, `7.2-12`, `7.2-13`, `7.2-14`, `7.2-15`, `7.2-16`, `7.2-17` |
| `oauth-grant-delivery` | Exchange + Passive | `7.3-1`, `7.3-2`, `7.3-3`, `7.3-4`, `7.3-5`, `7.3-12`, `7.3-13`, `7.3-14` |
| `client-grant-result` | Exchange | `7.3-6`, `7.3-7`, `7.3-8` |
| `multi-grant-delivery` | Exchange + Passive | `7.3-9`, `7.3-10`, `7.3-11` |
| `pairwise-identity` | Exchange + Passive | `7.4-1`, `7.4-2`, `7.4-4`, `7.4-5`, `7.4-6`, `8.3-2` |
| `identifier-non-reversibility` | Passive + Attestation | `7.4-3` |
| `representative-approval` | Exchange + Passive + Attestation | `6.12-2`, `7.5-1` |
| `client-logo-policy` | Exchange + Passive | `6.1-11` |
| `owner-understands-purpose` | Passive + Attestation | `6.6-1`, `6.6-3` |
| `training-description-meaning` | Passive + Attestation | `6.10-1` |
| `companion-detail-correlation` | Exchange + Passive + Attestation | `7.0-3` |
| `independent-versions` | Exchange + Passive | `7.7-2`, `8.17-22` |
| `persisted-authorization-compatibility` | Exchange + Passive + Control | `7.7-3` |
| `single-use-read-window` | Exchange + Passive + Control | `7.8-1`, `7.8-2`, `7.8-3`, `7.8-4` |
| `processing-issuance-expiry` | Exchange + Passive + Control | `7.9-1`, `7.9-2`, `7.9-3`, `7.9-4`, `7.18-19` |
| `grant-narrowing-review` | Passive | `7.12-2`, `7.12-3` |
| `processing-after-ending` | Exchange + Passive + Control | `7.13-2`, `7.18-20`, `7.18-21` |
| `held-data-clock-bounds` | Exchange + Passive + Control | `7.14-1`, `7.14-2`, `7.14-3`, `7.14-4`, `7.14-5`, `7.14-6` |
| `owner-ending-scope` | Exchange + Passive | `7.15-1`, `7.15-2`, `7.15-4`, `7.15-8`, `7.15-9`, `7.15-10` |
| `lifecycle-shutdown-review` | Passive + Attestation | `7.15-5`, `7.15-7` |
| `shutdown-disposition-stages` | Passive | `7.15-6` |
| `advance-erasure-election` | Exchange + Passive + Control | `7.15-13`, `7.15-14`, `7.15-15`, `7.15-16`, `7.15-17`, `7.15-18` |
| `client-disconnect` | Exchange + Passive | `7.16-1`, `7.16-2` |
| `assessment-current-state` | Exchange + Passive + Control | `7.17-1`, `7.17-2`, `7.23-4`, `7.23-6`, `7.23-7`, `7.23-9` |
| `client-assessment-and-retry` | Exchange + Passive + Control | `7.17-3`, `7.17-4`, `7.17-5`, `7.17-6`, `7.17-7`, `7.17-8`, `7.17-9`, `10.8-16` |
| `erasure-durable-instruction` | Exchange + Passive + Control | `7.18-1`, `7.18-2` |
| `erasure-mixed-retained-examples` | Passive + Attestation | `7.18-3` |
| `erasure-scope-and-deletion` | Exchange + Passive + Control | `7.18-4`, `7.18-5`, `7.18-6`, `7.18-7`, `7.18-8`, `7.18-9`, `7.18-10`, `7.18-11`, `7.18-12` |
| `erasure-legal-retention` | Exchange + Passive + Control + Attestation | `7.18-13`, `7.18-14`, `7.18-15`, `7.18-16`, `7.18-17`, `7.18-18`, `7.20-9` |
| `erasure-owner-status` | Exchange + Passive | `7.18-22`, `7.18-23`, `7.18-30`, `7.18-31`, `7.18-32`, `7.21-26`, `7.21-27` |
| `downstream-erasure` | Passive + Attestation | `7.19-1`, `7.19-2`, `7.19-3`, `7.19-4` |
| `independent-disclosure-permission` | Exchange + Passive | `7.20-1`, `7.20-2`, `7.20-3`, `7.20-4` |
| `independent-disclosure-law` | Passive + Attestation | `7.20-8` |
| `lifecycle-discovery-and-shape` | Exchange | `7.21-1`, `7.21-2`, `7.21-3`, `7.21-4`, `7.21-5`, `7.21-25` |
| `lifecycle-token-eligibility` | Exchange + Passive + Control | `7.21-6`, `7.21-7`, `7.21-15`, `7.21-16`, `7.21-17`, `7.21-20` |
| `lifecycle-sender-proof` | Passive | `7.21-8`, `7.21-9`, `7.21-10`, `7.21-11`, `7.21-12`, `7.21-13`, `7.21-14` |
| `lifecycle-digest-storage` | Passive | `7.21-19` |
| `lifecycle-rate-limit` | Exchange | `7.21-21` |
| `lifecycle-disposition-receipt` | Exchange + Passive | `7.21-22`, `7.21-23`, `7.21-24`, `10.8-6`, `10.8-8` |
| `lifecycle-recovery-flow` | Exchange + Passive | `7.21-18`, `7.22-1`, `7.22-2`, `7.22-3`, `7.22-4`, `7.22-5`, `7.22-6`, `7.22-7`, `7.22-8`, `7.22-9`, `7.22-10` |
| `durability-disclosure` | Exchange + Passive + Control + Attestation | `7.23-1`, `7.23-29`, `7.23-33` |
| `durability-disclosure-review` | Exchange + Passive + Control + Attestation | `7.23-2`, `7.23-30`, `7.23-31`, `7.23-32` |
| `durability-restore-enforcement` | Exchange + Passive + Control | `7.23-5`, `7.23-8`, `7.23-10`, `7.23-11`, `7.23-12`, `7.23-13`, `7.23-14`, `7.23-15`, `7.23-16`, `7.23-20`, `7.23-21`, `7.23-25` |
| `durability-write-before-ack` | Exchange + Passive + Control | `7.23-3`, `7.23-17`, `7.23-18`, `7.23-19` |
| `durability-pending-owner-actions` | Exchange + Passive + Control | `7.23-22`, `7.23-23`, `7.23-24`, `7.23-26`, `7.23-27`, `7.23-28` |
| `durability-history-retention` | Exchange + Passive | `7.23-34`, `7.23-35`, `7.23-36`, `7.23-37` |
| `retention-contract-review` | Passive + Attestation | `7.24-1` |
| `retention-format` | Exchange + Passive | `7.24-2`, `7.24-3`, `7.24-4` |
| `retention-disposal` | Exchange + Passive + Control | `7.24-5`, `7.24-6` |
| `owner-disposition-explanation` | Passive + Attestation | `7.18-24`, `7.18-25`, `7.18-26`, `7.18-27` |
| `owner-disposition-explanation-review` | Passive | `7.15-11`, `7.15-12`, `7.18-28`, `7.18-29` |
| `processor-instruction-delivery` | Exchange + Passive | `7.19-5`, `7.19-6`, `7.19-7` |
| `version-axis-independence` | Exchange + Passive + Attestation | `7.7-1` |
| `core-rs-operations` | Exchange | `8.0-1`, `8.8-1` |
| `introspection-cache-expiry` | Exchange + Passive + Control | `8.1-1`, `10.2-3`, `10.L2732-1` |
| `frozen-client-and-owner-scope` | Exchange + Passive | `8.1-2`, `8.1-3`, `8.1-4`, `8.1-5`, `8.9-1` |
| `provider-action-authority` | Exchange + Passive | `8.2-1`, `8.2-2`, `8.2-3`, `8.2-4`, `8.2-5`, `8.2-6`, `8.2-7`, `8.2-8`, `8.2-9` |
| `provider-action-failure-order` | Exchange + Passive + Control | `8.2-10`, `8.2-11` |
| `instance-introspection-bindings` | Exchange + Passive | `8.3-3`, `8.3-4`, `8.3-5`, `8.3-6`, `8.3-7`, `8.3-17`, `8.3-18` |
| `required-field-introspection` | Exchange + Passive | `8.3-9`, `8.3-10`, `8.3-11`, `8.3-12`, `8.3-13`, `8.3-14`, `8.3-15`, `8.3-16` |
| `token-kind-and-type` | Exchange + Passive | `8.3-19`, `8.4-4` |
| `profile-token-kind-namespace` | Exchange and passive / attestation by duty | `8.3-20` |
| `as-introspection-and-discovery` | Exchange + Passive | `8.3-1`, `8.3-22`, `8.4-1`, `8.4-2`, `8.15-10` |
| `protected-resource-discovery` | Exchange | `8.5-1`, `8.5-2`, `8.5-3`, `8.5-4`, `8.5-5`, `8.5-6`, `8.5-7`, `8.5-9` |
| `client-issuer-binding` | Exchange + Passive | `8.5-10` |
| `forward-compatible-responses` | Exchange | `8.6-1`, `8.6-2`, `12.4-3` |
| `freshness-disclosure` | Exchange + Passive | `8.10-2`, `8.10-3`, `8.10-4`, `8.10-5`, `8.10-6`, `8.10-7`, `8.10-9`, `8.10-11` |
| `freshness-relevance-and-verdict` | Exchange + Passive | `8.10-8`, `8.10-12` |
| `list-parameter-envelope` | Exchange | `8.12-2`, `8.12-3`, `8.12-5`, `8.12-6`, `8.12-7`, `8.12-8`, `8.12-9`, `8.12-21`, `8.12-22` |
| `client-list-parameter-refusal` | Exchange + Passive + Attestation | `8.12-10`, `8.12-11` |
| `sync-expansion-refusal` | Exchange | `8.12-27` |
| `page-and-sync-context` | Exchange + Passive | `8.12-12`, `8.12-15`, `8.12-23`, `8.16-8` |
| `paginated-sync-session-horizon` | Exchange + Passive + Control | `8.12-16` |
| `owner-view-sync-field-change` | Exchange + Passive | `8.12-25`, `8.12-26` |
| `single-record-instance` | Exchange + Passive + Attestation | `8.13-2`, `8.13-3` |
| `record-detail-authorization` | Exchange | `8.13-6` |
| `client-record-detail-expansion-refusal` | Exchange + Passive + Attestation | `8.13-7` |
| `owner-record-delete` | Exchange + Passive | `8.14-1`, `8.14-2`, `8.14-3` |
| `blob-instance-and-disclosure` | Exchange + Passive | `8.15-1`, `8.15-2`, `8.15-3`, `8.15-4`, `8.15-5`, `8.15-6` |
| `signed-blob-lifetime` | Exchange + Passive + Control | `8.15-7`, `8.15-8`, `8.15-9` |
| `opaque-client-errors` | Exchange | `8.16-1`, `8.16-3`, `8.16-4` |
| `resource-access-errors` | Exchange | `8.16-7`, `8.16-9` |
| `http-version-selection` | Exchange | `8.17-1`, `8.17-3`, `8.17-4`, `8.17-5`, `8.17-7`, `8.17-8`, `8.17-9`, `8.17-10`, `8.17-11`, `8.17-12`, `8.17-13`, `8.17-14` |
| `client-http-version-pinning` | Exchange | `8.17-6`, `8.17-15`, `8.17-16`, `8.17-19` |
| `versioned-enforcement` | Exchange + Passive | `8.17-2`, `8.17-17`, `8.17-18`, `12.4-1`, `12.4-2` |
| `http-version-cache` | Exchange + Passive | `8.17-20` |
| `http-version-cors` | Exchange | `8.17-21` |
| `held-data-report-observation` | Passive | `9.4-1`, `9.5-1` |
| `refresh-expiry-and-rotation` | Exchange + Passive + Control | `10.2-4`, `10.2-5`, `10.2-6`, `10.2-7`, `10.2-8`, `10.2-9` |
| `future-sender-constraint` | Attestation | `10.2-11` |
| `collection-credential-custody` | Passive | `10.4-1` |
| `revocation-scope` | Exchange + Passive | `10.8-1`, `10.8-2`, `10.8-3`, `10.8-4`, `10.8-5`, `10.8-12` |
| `revocation-disposition-atomicity` | Exchange + Passive + Control | `10.8-7`, `10.8-9`, `10.8-10`, `10.8-11` |
| `revoked-client-behavior` | Exchange | `10.8-13`, `10.8-14`, `10.8-15` |
| `declared-stream-semantics` | Exchange + Passive | `12.3-1` |
| `profile-core-compatibility` | Attestation | `8.17-23` |
| `revocation-propagation-to-resource-reads` | Exchange + Passive | `10.8-12a` |
| `grant-integrity-boundary` | Exchange + Passive + Control + Attestation | `10.3-1` |

</details>

## 5. Attestation

**Medium confidence in the proposed trust model. High confidence in the distinction between a signed assertion, an observation and a program decision.** Accept attestation for the portion of a duty that requires organizational accountability or review of a fact beyond reproducible observation. Common examples include scope of delegated processor terms, the complete nominal inventory of holding and egress paths, a legal undertaking, and control ownership. Sample actual storage and release behavior as required by the plan. An attestation cannot close a missing observation that Core expressly requires. [Core §9] [OpenID prior art] [FIDO] [AICPA] [Governance]

1. **Statement.** The accountable legal entity identifies its authorized signer, authority, contact and jurisdiction. Bind exact signed bytes to the party, role, deployment/build and configuration digests, Core and suite digests, capability declaration and review packet digests. List each assertion ID, responsible operator, asserted control, locations and delegated parties in scope, evidence period, limitations and exceptions. State specifically what the entity warrants. A generic “we comply” statement cannot close a slot.
2. **Warranty.** The entity warrants that its enumerated claims are accurate and complete for their stated scope. It accepts responsibility for duties assigned to it, including acting parties where Core requires flow-down. It undertakes to correct material errors and promptly withdraw claims it can no longer substantiate. Record start date and an expiry or renewal date.
3. **Review packet.** Include a redacted control narrative and data-flow inventory, sampled records and how they were selected, coverage of stores, backups and processors, the operating procedure, exceptions and required approvals, and the audit or other artifact digests. Include supporting captures for each observed slot. Supply underlying materials to a reviewer where the public packet cannot expose them. The reviewer records their identity, role, date, independence or relationship, question, artifact digests and separate findings by assertion. A verified signature identifies an assertion's author. It does not adjudicate the assertion.
4. **Validation and status.** Verify the signature with an independently bound organization key and signer authority. Verify scope, freshness, packet digests, and consistency with prior findings and deploy manifests. Use a documented, versioned signature envelope over exact bytes, such as DSSE with a typed statement. Record the existing claim's withdrawal or supersession by ID in an authoritative status location named by the signer. If evidence or status cannot be checked, the current claim is unverified. Historical reports retain their time, evidence and then-current findings. Remove the active claim when material scope changes until the responsible party issues a new claim. Program withdrawal remains subject to Governance §5 and §6.

Publish **Attested — reviewed** on the individual duty. Use **Not verified** where the signer or reviewer is missing or evidence still conflicts. The role summary must show how many applicable duties rely on reviewed attestations. A signed and independently reviewed complete dossier supports the implementer's own conformance claim. It carries no program status through that fact alone. Existing Governance §5 and Appendix A make Registered an automated admissions decision and Verified a committee decision after Registered, with identity checks. Preserve the executable result and the reviewed role assessment as separate report fields. If automated evidence is incomplete under the current admissions rule, report it as incomplete for that rule. To let reviewed-only evidence satisfy Registered eligibility would require the program to adopt an explicit admission rule for verified receipts or amend Governance. The adopted governance rule would define which verified receipts qualify. [Governance] [Review guide] [OpenID prior art] [FIDO] [AICPA]

**Rejected.** A bare checkbox has no accountable scope. A signature with no reviewed packet establishes authorship alone. Mandating accredited labs for every assertion would add a program cost without a Core basis. Treating a vendor review as a SOC 2 opinion would overstate what was assessed. [OpenID prior art] [FIDO] [AICPA]

## 6. Subject and delegated operation

**High confidence in Core's role and held-data boundaries. Medium confidence in how individual products divide the implementation.** Identify the grant-bound client first. The claim names that party, its PDPP client identity and issuer context where relevant. Identify the organization carrying responsibility and the deployment components that execute each operation. Apply the same subject rule to the AS issuer operator and the RS operator. A report may cover multiple deployments or configurations only if it enumerates them and evidence covers each material behavior. [Core §9] [Core architecture] [Governance] [Common Criteria] [RFC 8693]

| Situation | Claim boundary |
| --- | --- |
| Service acts for a builder app | The builder app is the client when the grant names it and UU API acts for it. UU API can publish a signed assessment of the functions and operating controls it provides. The app's client claim may cite matching evidence for those functions. It must still cover the builder's own use, storage, onward release and accountability. A platform assessment cannot certify all tenants' app behavior. |
| Platform itself holds the grant | The platform is the client for that assessed flow. Name the actual grant identity and what parties receive the data. Downstream independent use has its own authority requirements. An acting party remains within the client's flow-down duties. |
| Combined AS and RS operator | Give each claimed role its own result. The AS supplies evidence about authorization and issuance. The RS supplies evidence about enforcing the issued context. Reference a shared observation by digest and attribute each finding to the party that produced it. A co-located implementation can demonstrate the local equivalence Core permits. |

Evidence can compose when the source artifact names the same operation, role, build, configuration and scope, and all material assumptions match. Record a versioned dependency and evidence reference plus the party responsible for any remaining duty. A linked assertion must be independently supported at its source. Circular references and ungrounded assurances leave the slot **Not verified**. A downstream app that stores or independently uses data adds new evidence obligations. No party inherits someone else's role verdict.

A client-role claim can stand without a named AS's conformance claim. Test the client's behavior against one or more controlled, spec-pinned peers. Exercise its authenticated issuer binding, every supported discovery mode, and behavior when a peer gives a spec-defined refusal or an invalid response. Publish peer variants and actual dependencies, including the issuer allowlist for the tested configuration. “Client role for this configuration” can be true even when “works with this AS and RS” still needs evidence. A separate interoperability record names the client, AS and RS builds, profiles, deployed dependencies and actual end-to-end observations. Any compatibility claim about a specific combination must cite that record. UU API warrants the client behavior it operates, Account warrants AS behavior, and Personal Server warrants RS behavior. [Core §9] [Core architecture] [FAPI prior art] [RFC 7942] [EAP-TLS report]

**Rejected.** Inheriting Account's conformance would make evidence for consent or issuance stand in for subsequent client conduct. Demanding every other product's claim before testing a role would block independent implementations. Treating protocol actor identity as a legal assignment would miss the party accountable for downstream copies. [Core architecture] [Governance] [RFC 8693]

## 7. Publication and the UU API example

**High confidence in what the page displays. Medium confidence in the reason for each historical case outcome.** The public page identifies Core v0.1.0, build `c421ab74`, the run digests and a reproduction kit. It shows 135 client cases with 8 passed, 0 failed, 126 skipped and 1 unsupported. It gives a general explanation of skip and shows no per-case cause for the inspected rows. The page has a separate disposable run with an approved-field read, refusal, withdrawal, lifecycle acknowledgement and restart observations. It explicitly leaves completed erasure, stop-use enforcement and paid settlement unverified. The page labels its findings as an internal assessment and links to the Vana assessment. Do not infer the production grant subject or the cause of skipped cases from these numbers. [UU API assessment]

A publishable result has these fields, drawn from the same report JSON as the CLI, Markdown and public page. [EARL] [Kubernetes] [RFC 7942] [Core §9]

| Reader question | Public field |
| --- | --- |
| Who and what was assessed? | Claim subject, accountable entity, role, deployment and version, as-of date, scope and exclusions. Link active or historical claim status. Identify that it is a diagnostic assessment, an implementer claim, or an awarded program status. |
| What was established? | Role outcome, count of required slots by the four outcomes, counts by evidence method, and separately the SHOULD findings and capability inventory. Show clause, item and scenario views. Include per-row cause and evidence reference for gaps and exclusions. |
| Can I inspect the evidence? | Core, suite, plan, fixture, build and deployment/configuration identities. Link a machine-readable report, sanitized evidence exports, declarations, review receipts, and a reproduction kit. List which facts are independently reproducible and which need private review. Publish no credentials or owner records. |
| Which other implementations participated? | Link controlled peer specifications and scoped AS and RS reports where available. Link a separate interoperability record for a tested combination. Identify an unassessed peer explicitly. |

**Worked header for the existing report.** “Client assessment incomplete. UU API build `c421ab74` was assessed using synthetic data against a local peer. Eight checks passed. This run does not establish complete client conformance.” Under that header show the historical tallies. For a migrated row without its original reason, use **Not verified — original case reason unavailable**. The unsupported view-identifier case needs a Core condition and scoped claim before it can become **Not applicable**. Record the separate UAT observations under their own assessment IDs. Add evidence reference, method and scope when a capture can be mapped to a requirement. The restart observation supports the persistence fact measured there. It cannot close the erasure or stop-use assertions. Paid settlement belongs to its separately defined profile if one is in scope. Keep links to Account and Personal Server evidence with their role and exact version or run IDs. A page showing no observed failures must still state incompleteness where evidence is missing. A historical kit can establish only what its artifacts actually contain. [UU API assessment] [Core §9] [Governance]

**Rejected.** A percentage or green badge hides how many duties remain unverified. A single combined product verdict hides responsibility for the observed behavior. Public raw logs expose data without improving the report's authority. [EARL] [OpenID prior art] [FHIR prior art] [Review guide]

## 8. Targets and the zero-skip exit

**High confidence in the checked-in baseline and scope. Medium confidence in the audit's inferred causes.** The pinned AS/RS baseline has 383 skips across 418 cases. The audit attributes about 300 to gaps that include missing adapter hooks and fixtures, with overlap where the target may also lack the feature. It attributes 73 RS skips to a wrong response version header. The reason for each of those 73 was inferred statically. The audit found 224 conditional MUST clauses, 192 binding a Core role, with no general machine evaluation of their condition. Several dot findings report no route in the inspected implementation. An in-process stub remains useful for testing the evaluator. It cannot supply a deployed role's missing evidence. [Audit] [Dots] [Reference baseline]

**No single reference.** data-connect is a product of the PDP-Connect lab. The suite's current AS and RS baseline runs against it, so it is today's calibration target for those roles, but it is not the reference implementation. It is also a product target: it will publish its own report like every other implementation, and it is not expected to be fully conformant yet. Calibration therefore means: for each required assertion, at least one real implementation witnesses the conforming behavior, whichever product that is. A missing route in data-connect is a data-connect finding, not evidence that the case cannot pass. In the table below, "Reference" means the calibration target for that role.

| Target | Calibration and claim rule |
| --- | --- |
| Reference AS | Start with version-independent metadata, actual authorization and consent fixtures. Add isolated lifecycle, durability and privacy controls. Verify any missing mandatory AS behavior in the product before building a wrapper. Exercise optional variants on a reference configuration that really supports them. |
| Reference RS | Open the version gate first with a correct `0.1` response on the pinned target. Then run owner and client reads, projections, instance binding, sync/history and eligible profile variants. Where the current reference lacks a required feature, fix the implementation or select an eligible second calibration target. |
| Reference client | Add a pinned client baseline. First exercise authorization, issuer binding, reader and sync behavior with scenario peers. Then use a real held-data implementation with stores, lineage, recipients and the expiry/restore controls. Exercise observed erasure and release decisions. A demonstrator that only parses responses cannot calibrate this family. |
| Product targets | Run the pinned suite with the product's own declaration and deployment identity. Measure actual test surfaces and tie any test deployment to the claimed release. Run product combinations separately when making an interoperability claim. |
| External actors | Use actor-specific plans and exact artifact inputs. Fix source-check roll-up and publisher checks before treating the results as complete. Keep their artifact findings separate from Core deployment role scores. |

A complete reference matrix must run each mandatory assertion for the applicable role and witness the conforming behavior. For conditional families, include at least one supported path where support can lawfully be supplied and one evidence-backed absence when legal. No positive processing-profile variant can be advertised before its defining profile is registered. An unregistered feature can exercise evaluator logic with synthetic inputs. That exercise cannot calibrate a Core production claim. For such a feature, document inapplicability and carry the positive calibration obligation forward until the registry makes it possible. Maintain counterexamples that show the suite detects a wrong or missing required result. Where a given reference build does not support a lawful option, keep its inapplicability finding and use another real configuration to calibrate the supported path. [Core §9] [Kubernetes] [WPT] [Plans]

**Two exit checks.** First remove the legacy skip and unsupported buckets from the new report only after every former row is present with a new outcome and reason. Then prove resolution. For every implemented role plan, the full reference run has zero unexplained or unverified required rows and zero failures on its supported claim scope. At least one real calibrated variant covers each method and each eligible required assertion. A product claim additionally needs zero failed and zero unverified applicable duties in that product's assessed scope and all attestations kept current. Diagnostic runs and openly incomplete product assessments may have unresolved findings. Regression baselines can list existing failures for comparison. Passing the baseline comparison cannot establish conformance. [Core §9] [Kubernetes] [Coverage prior art]

| Change owner | Work |
| --- | --- |
| Suite | One assertion result calculation, typed applicability, full obligation inventory, case and review evidence composition, reporting, source/publisher checks and calibration. No new PDPP wire fields. |
| Reference and products | Correct behavior where Core is clear. Add ordinary fixture access where it exists, passive exports, isolated controls and deployment identity evidence. Supply signed declarations and reviewed packets. |
| Core, via #490 | Clarify the per-role mandatory and optional set, evidence each condition accepts, whether and when single-use issuance is required, CL-5's final sentence and any still-disputed feature triggers such as the action branches of RS-27. Generalize the reporting rule when the specification advances. Keep the locked revision immutable. |
| Program governance | GOVERNANCE §5 as written keeps human review out of Registered ("No human makes a judgement"). That rules out reviewed attestations there, not signed ones: a machine can check a signed self-attestation's signature, signer, scope, subject digest and freshness with no human judgement, as OpenID self-certification does with its signed declaration. Proposal for the governance owner: a Registered entry carries a signed self-attestation for each duty the suite can't observe, machine-checked for presence and validity, shown but never scored as passed. Verified adds the committee's review of those statements. |

**Rejected.** A test target that makes all optional paths disappear cannot establish their suite coverage. A reproduction against one product cannot calibrate every client, AS and RS. Waiting on #490 before fixing missing-evidence handling would leave clear locked rules unenforced. [Audit] [#490] [Coverage prior art]

## Sources and remaining checks

| Source | What it supports |
| --- | --- |
| [Core §9] | Locked §9, including summary rule at line 2506, held-data evidence at 2658–2660, C7 at 2682, O2 at 2699 and O9a at 2707. |
| [Core architecture] | Role behavior and recipient boundaries in §§3, 7.19 and 7.20. |
| [Audit] and [Reference baseline] | Pinned code and expected totals. Approximate attributions require a diagnostic run. |
| [Runner], [Clause roll-up], [Numbered-item roll-up], [Scenario roll-up], [Plans], [Review guide] | Existing handling, full inventory, evidence procedures and proposed reuse. |
| [Dots] | Static fixture member inspection at the pinned commit. No live exercise. |
| [#490] and [Governance] | Locked-Core interpretation and separate program scope and admissions. |
| [OpenID prior art], [Coverage prior art], [CC/assurance research] | Existing declared-profile, multi-method and publication evidence. |
| [Stateful test prior art], [FAPI prior art], [FHIR prior art] | Isolated fixtures, real interaction and independent peer evidence. |

| Unsettled assumption | Cheapest decisive check |
| --- | --- |
| Roughly 300 missing-suite causes and 73 wrong-version causes match the recorded baseline. **Medium.** | Reuse baseline artifacts if reason-bearing. Otherwise run the pinned reference once with private diagnostics, group by exact reason and verify a normal RS case before and after the header correction. Recount each role. |
| A real reference or product can supply the independently known expected values for each no-route fixture family. **Medium to low.** | Read the target route and state ownership. Pick one ordinary synthetic transaction per family. Verify both the true transcript and independent seed or deployment evidence. If absent, split a product implementation row from the suite adapter row. |
| Production and test control planes can prove agreement on relevant configuration and artifact identity. **Medium.** | Compare one actual product rollout manifest and a disposable run receipt. Check image/bundle identity and differences for one persistence path and one time-controlled path. |
| The builder-app subject and UU API's boundary are as described for the published flow. **Medium.** | Check the authorized client's taken-from-issuance identity, app binding, documented data-flow handoff, and the published run's manifest or private review packet. |
| All important report consumers can migrate without a false green. **Medium.** | Replay the legacy UU case totals and AS/RS baseline through a new parser fixture and current classifications. Require row preservation and a nonzero incomplete exit. |
| #490: the per-role list of optional capabilities. **Low until decided.** | Obtain a Core disposition. Until then, apply each item whenever its own trigger occurs and give not applicable only where Core states the condition. Continue independent suite rows. |

**Maintainer decisions.** Resolve the per-role list of optional capabilities through #490 and the Core process. Core already settles the readings the suite needs now: every AS supports `single_use` (`access_mode` is a required, protocol-enforced request field; nothing lets an AS decline or rewrite it, and AS item 10 defines its behavior), and client item 5's last sentence restates the general rule in "Absent and null fields", so it applies to every copy a client keeps from any read, not only to `changes_since` sessions. GOVERNANCE §5 as written puts reviewed attestations in Verified only. Whether Registered also requires machine-checked signed self-attestations is a governance proposal (see Program governance above). The fixture and platform questions above have engineering checks.

[Core §9]: ../../packages/conformance-suite/spec/spec-core.md:2504
[Core architecture]: ../../packages/conformance-suite/spec/spec-core.md:147
[Audit]: #sources-and-remaining-checks "Static audit of the suite at 4656a429ce; summary in Section 8"
[Dots]: #sources-and-remaining-checks "Independent static reviews of each fixture family"
[Sparse and record fixtures]: #sources-and-remaining-checks "Independent static fixture review"
[Lifecycle fixture]: #sources-and-remaining-checks "Independent static fixture review"
[Separated fixture]: #sources-and-remaining-checks "Independent static fixture review"
[Passive archive]: #sources-and-remaining-checks "Independent static fixture review"
[Provider identity]: #sources-and-remaining-checks "Independent static fixture review"
[Single-instance fixture]: #sources-and-remaining-checks "Independent static fixture review"
[Selection capabilities]: #sources-and-remaining-checks "Independent static fixture review"
[URL identity]: #sources-and-remaining-checks "Independent static fixture review"
[Declaration admission]: #sources-and-remaining-checks "Independent static fixture review"
[Reference baseline]: ../../packages/conformance-suite/targets/reference-implementation.expected.json
[Runner]: ../../packages/conformance-suite/src/harness/runner.ts:240
[Clause roll-up]: ../../packages/conformance-suite/src/report/requirements.ts:137
[Numbered-item roll-up]: ../../packages/conformance-suite/src/report/result.ts:280
[Scenario roll-up]: ../../packages/conformance-suite/src/report/section9-scenarios.ts:231
[Plans]: ../../packages/conformance-suite/src/requirements/evidence-plans.ts
[Review guide]: ../../packages/conformance-suite/REVIEW.md
[Governance]: ../../GOVERNANCE.md:164
[#490]: https://github.com/PDP-Connect/pdpp/issues/490
[UU API assessment]: https://uu-api-pdpp-uat-opendatalabs.vercel.app/pdpp
[OpenID prior art]: #sources-and-remaining-checks "Prior-art note: conformance-programmes-treat-unsupported-optional-features-as-a-declared-profile.md"
[Coverage prior art]: #sources-and-remaining-checks "Prior-art note: conformance-programmes-publish-reproducible-test-evidence-using-different-rules.md"
[CC/assurance research]: #sources-and-remaining-checks "Prior-art note: assurance-programs-bind-findings-to-evaluated-scope-and-keep-attestations-distin.md"
[Stateful test prior art]: #sources-and-remaining-checks "Prior-art note: stateful-protocol-test-suites-use-isolated-fixtures-and-check-consequences-acros.md"
[FAPI prior art]: #sources-and-remaining-checks "Prior-art note: conformance-plans-bind-observations-to-a-profile-and-an-identified-test-subject.md"
[FHIR prior art]: #sources-and-remaining-checks "Prior-art note: fhir-test-kits-distinguish-scoped-reads-approved-by-a-patient-from-interoperabil.md"
[EARL]: https://www.w3.org/TR/2017/NOTE-EARL10-Schema-20170202/
[WPT]: https://web-platform-tests.org/writing-tests/testharness-api.html#optional-features
[Inferno]: https://github.com/inferno-framework/inferno-core
[PCI]: https://www.pcisecuritystandards.org/faqs/1473/
[AICPA]: https://www.aicpa-cima.com/resources/download/illustrative-soc-2-r-report-with-description-and-assertion
[FIDO]: https://fidoalliance.org/specs/certification/authenticator/authenticator-policy-v1.4.1-fd-20251014.html
[Common Criteria]: https://www.commoncriteriaportal.org/files/ccfiles/CC2022PART1R1.pdf
[Kubernetes]: https://github.com/cncf/k8s-conformance/blob/master/instructions.md
[RFC 7942]: https://datatracker.ietf.org/doc/html/rfc7942#section-2.1
[EAP-TLS report]: https://www.ietf.org/proceedings/110/slides/slides-110-emu-eap-tls-13-implementation-report-00.pdf
[RFC 8693]: https://www.rfc-editor.org/rfc/rfc8693.html#section-1.1
[SLSA]: https://slsa.dev/spec/v1.2/build-provenance
[in-toto]: https://github.com/in-toto/attestation/blob/main/spec/v1/statement.md
[BCP 14]: https://www.rfc-editor.org/info/bcp14

## Work plan

Paths are relative to `packages/conformance-suite` unless a row names another repo. Each row is bounded to the listed 1–5 files, including the proposed new ones. In each row write or extend the named test first and observe the indicated failure. One row per procedure family is a repeatable work unit. Run the same unit on the next family after reviewing the evidence assignment. Keep Core edits and reference/product behavior changes out of suite reporting changes.

### A. Start under locked Core

These rows can start without waiting on #490. Their expected behavior follows existing Core or preserves current evidence. **High confidence.** Before B1, confirm the checked-out reference repo matches the target pin. [Core §9] [Audit] [Plans]

| Row | Files | First failing test and acceptance |
| --- | --- | --- |
| A1. Inventory, start now | `test/spec-completeness.test.ts`, `src/requirements/spec-completeness.ts`, `src/requirements/catalog.ts` | A keyword-free CL-28 and the required portions of AS-13 and AS-50 are dropped from mandatory slots when their cases disappear. Require coverage of all role items, all normalized MUSTs and unused AS-17 history. |
| A2. Applicability input, after A1 | `test/colocated-applicability.test.ts`, `src/requirements/applicability.ts` (new), `src/harness/adapter.ts`, `src/cli.ts` | A false topology flag without evidence can suppress the separated-deployment assertion. Require a matching role manifest or verified metadata. Include unknown, contradicted and genuinely co-located examples. |
| A3. Runner and version, after A2 | `test/precondition-honesty.test.ts`, `src/harness/runner.ts`, `src/harness/http.ts` | Feed a wrong version through a version probe and a dependent read. Require a version failure and a linked unverified dependent. Also require missing setup and a harness exception to stay unverified. |
| A4. Clause assessment, after A3 | `test/requirements-report.test.ts`, `src/report/requirements.ts`, `src/requirements/evidence-procedure.ts` | An evidenced absent condition becomes skip, and a clause stays partial after all its required method slots pass. Include mixed evidence, no evidence, mixed applicability, cross-role leakage and a retained failure. |
| A5. Items and scenarios, after A4 | `test/report-honesty.test.ts`, `test/section9-review.test.ts`, `src/report/result.ts`, `src/report/section9-scenarios.ts`, `src/report/governance-review.ts` | C7 and O9a lose a sourced absence and O2 cannot account for each surface. Require correct scenario and numbered outcomes, no complete selected-case run, and no attestation-only pass for required observation. |

| Row | Files | First failing test and acceptance |
| --- | --- | --- |
| A6. Publisher and migration, after A5 | `test/report-publication.test.ts` (new), `src/report/shareable.ts`, `src/report/markdown.ts`, `src/report/classification.ts`, `src/cli.ts` | Import the legacy UU assessment and AS/RS outcomes. Require the same cases, explicit missing reasons, method and subject labels, no leaked artifacts and an incomplete verdict. Reject dropped assertions and unsupported claims of applicability. |
| A7. Subject binding, after A2 | `test/evidence-binding.test.ts`, `src/report/review-evidence.ts`, `src/harness/adapter.ts`, `src/report/result.ts` | Packet for a different client/app, role, deployed artifact or relevant config can currently match a display version. Require exact subject, evidence and deployment pins. Keep test-deployment scope when production attribution cannot be established. |
| A8. Signed review, after A7 and A5 | `test/attestation.test.ts` (new), `src/report/review-evidence.ts`, `src/report/attestation.ts` (new), `src/report/shareable.ts`, `REVIEW.md` | An unsigned, revoked or wrong-scope packet can never close an attestation slot. A matching reviewed packet closes just its named slot and preserves any required but missing executable observation. Keep admissions on its current rule. |
| A9. Evidence assignment per family, after A4 | `test/normative-matrix.test.ts`, `src/requirements/matrix.ts`, one relevant `src/requirements/evidence-*.ts`, and up to two focused case or fixture files | For the selected family, remove the last required observation from the test fixture. Require **Not verified** with its precise gap, then pass with all supported variants present. Repeat for authorization, resource, lifecycle, client and external actors until every slot has a proof plan. |
| A10. External publication, after A5 | `test/source-suite.test.ts`, `src/source/declaration-evidence.ts`, `test/profile-publisher.test.ts`, `src/profile-publisher.ts` | One invalid source field must fail its own clause and preserve valid findings on others. An absent conditional source field gets sourced **Not applicable**. A profile finding requires a pin and observations, independent of AS/RS scores. |

### B. Calibrate each role

The sequence within each lane is a dependency order. Lanes can run in parallel once A3 identifies blockers. Rows B1, B2 and B5 implement locked Core and can start when their listed technical dependencies are ready. B3–B4 and B6–B9 depend on the named deployment behavior or evidence seam. When a seam is missing, first write a separate product/reference row of 1–5 owned files, with a red test for a real expected behavior. Use the exact route owner and its existing integration test after inspecting the target. Cap each adapter slice to one family. **High confidence in the ordering, with medium confidence in the available deployment seams.** [Audit] [Dots] [Reference baseline] [Stateful test prior art]

| Row | Files | First failing test and acceptance |
| --- | --- | --- |
| B1. RS version calibration, start now | Reference repo `reference-implementation/server/index.ts`, `reference-implementation/test/provider-metadata.test.ts`, suite `test/precondition-honesty.test.ts` | A real authorized Core read reports the date version. Show the expected failure, correct selection and response under `0.1`, then confirm a dependent ordinary case runs. Preserve the separate contract axis. |
| B2. AS known ordinary paths, start now | `test/selection-conformance.test.ts`, `src/targets/reference-as-adapter.ts`, `src/harness/selection-fixture.ts`, `targets/reference-implementation.json` | One independently seeded authorized selection cannot supply its real inspected request and resulting frozen grant. Close that subcase through the actual deployed exchange. Repeat for retained declaration, owner approval and consent cases only when the corresponding observations exist. |
| B3. AS privacy and consent, after B2 | `test/consent-identity-evidence.test.ts`, `src/tests/operator-http.ts`, `src/harness/operator-http.ts`, `src/targets/reference-as-adapter.ts` | A missing private-state comparison or a missing owner review capture cannot pass. Use one real captured family per slice. Require independent accepted declaration and owner-neutral facts before claiming selection capabilities. |
| B4. AS/RS separated and lifecycle, after B2 and B1 | First slice `test/separated-introspection.test.ts`, `src/targets/reference-as-adapter.ts`, `src/harness/separated-introspection.ts`. Next slice `test/reference-target-lifecycle.test.ts`, `src/harness/lifecycle-deployment.ts`, `src/targets/reference-as-adapter.ts`, `src/tests/lifecycle-case.ts`. | First require an actual paired decision and independently issued context. Next require an acknowledged terminal event to survive one isolated restart with observed role decisions. Repeat lifecycle slices by operation and failure domain. Missing implementation or topology evidence keeps the row open. |
| B5. RS fixture data, after B1 | `test/incremental-sync-applicability.test.ts`, `src/targets/reference-as-adapter.ts`, `targets/reference-implementation.json` | A compound-key or ordinary beginning-sync case is currently excluded by seed choice. Make the fixture seed the required data and assert the regular protocol behavior. Repeat for owner and client scope controls and blob references. |

| Row | Files | First failing test and acceptance |
| --- | --- | --- |
| B6. RS sparse and history, after B5 | `test/record-continuation.test.ts`, `src/harness/record-operator-fixture.ts`, `src/tests/record-operator.ts`, `src/targets/reference-as-adapter.ts` | A required frozen field and a missing stored value cannot be distinguished with current evidence. Require independent seed and read inventory. Next slice uses the same bounded files for a verified history boundary without a production-only setup change. |
| B7. Passive captures, after B2 or B5 | `test/passive-operator-evidence.test.ts`, `src/tests/passive-operator-evidence.ts`, `src/harness/adapter.ts`, `src/targets/reference-as-adapter.ts` | An archive with an incomplete control or scope currently yields a skip or could falsely support a pass. Require named unverified evidence for absence and pass for a complete independent record. Repeat per archive section. |
| B8. Reference client wire, after A3 | `test/client-discovery.test.ts`, `src/harness/client-adapter.ts`, `src/harness/client-issuer.ts`, `targets/reference-client.expected.json` (new) | A client with multiple configured peer issuers does not supply an independently captured issuer-binding result. Require an observed applicable result, a failing counterexample and a pinned client plan baseline. Add reader and sync cases in further 2–4 file slices using `test/client-records.test.ts` and the existing reader harness. |
| B9. Reference client held data, after B8 and A7 | `test/held-data-conformance.test.ts`, `src/harness/held-data-deployment.ts`, `src/harness/client-adapter.ts`, `src/tests/held-data-records.ts` | A receipt without observed storage state cannot establish deletion. Require real observation of one holding and its use/deletion decisions. Repeat the slice across clocks, backup, derivatives and downstream surfaces, using the matching existing scenario test. |
| B10. Calibration release proof, after B1–B9 and A9 | `test/case-proof-coverage.test.ts`, `test/report-honesty.test.ts`, both reference expected JSON files, `REVIEW.md` | A missing case, an uncalibrated required method, or an expected baseline failure still allows a claim-ready run. Require complete role inventories, zero unresolved required findings for eligible scopes, and exercised negative controls. A lawful absent registered capability stays sourced and visible. |

### C. Publish and settle the remaining rules

| Row | Files | First failing test and acceptance |
| --- | --- | --- |
| C1. Product adoption, after A6–A8 and relevant B rows | For each product, a checked assessment manifest, a report input schema, the page or CLI renderer, and one end-to-end report contract test. Paths depend on the product repository. | Feed the real report where storage observations or other asserted evidence is absent. Require the public assessment to show incomplete and to link the correct role, peer and reproduction records. Run on a verified production-equivalent deployment before attributing the results to production. |
| C2. Candidate Core wording, after Tim's #490 rulings | Candidate Core spec, `src/requirements/applicability.ts`, `src/requirements/catalog.ts`, `test/spec-delta.test.ts`, `test/incremental-sync-applicability.test.ts` | The suite interprets the disputed capability switches differently from the agreed candidate wording. Verify assignment of all changed predicates, including CL-5's held-copy scope. Apply only to the candidate until the version decision. |
| C3. Admission levels, after A8 | `test/report-publication.test.ts`, `src/report/governance-review.ts`, `src/report/classification.ts`, `REVIEW.md` | A dossier with one required executable assertion unobserved cannot pass the Registered check. Attestations never change an observed outcome or the exit code. The report lists each attested duty with signer, reviewer if any, scope and subject digest, and counts them apart from observed passes. Verify author, reviewer, identity, renewal and revocation independently. |

Finish each lane by comparing the full pinned plan with the report. The reader must be able to find every requirement, see who owns it, and locate the evidence or the precise blocker.
