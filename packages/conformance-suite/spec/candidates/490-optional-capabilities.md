# Candidate for #490: optional and conditional capability reporting

Proposed for the next Core revision. References below are line numbers in the
locked suite copy of Core v0.1.0.

## Proposed Section 9 text

Insert immediately before **Authorization Server conformance**:

### Applicability and evidence

A role's unconditional requirements apply to every conformance claim for that
role. A requirement with a stated condition applies when that condition is
true. A role may omit a capability only where this specification says that its
support is optional. When a deployment offers that capability, it MUST meet
every requirement triggered by offering or exercising it. Requirements on the
absence of a capability, and requirements on disclosure of its support,
still apply when it is absent. A recommendation remains a recommendation.

For every role claimed, a conformance report MUST run the applicable mandatory
subcases and those of supported capabilities, and identify the evidence that
establishes applicability. A report MUST mark an unsupported, expressly
optional subcase, or a conditional subcase whose Core condition is established
false, **NOT APPLICABLE** only with a relevant declaration, scoped discovery
or observed surface establishing absence and a citation to the governing Core
condition. A report MUST mark a mandatory or potentially applicable subcase
**UNVERIFIED** when its trigger or required observation cannot be established;
identify what is missing. Neither absence of discovery nor an inconclusive
response is a pass. A real observed violation is not hidden by missing inputs
elsewhere. Report SHOULD-level recommendations separately from MUST-level
failures.

| Surface                                   | Trigger and duties                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AS consent views                          | An AS may define consent views. Evidence views through the resource server's owner-token stream metadata (full current views), not a new discovery member or claim; a source suggestion is not proof. For supported views, enforce retained schema, resolved fields and non-widening evolution.                                                                                                                                                                                                                    |
| AS software-statement display metadata    | If the AS supports software statements, verified statement metadata occupies its specified precedence. No discovery member is defined for this branch. Resolve and render identity from the best available source whether or not this branch exists.                                                                                                                                                                                                                                                               |
| AS client registration                    | Dynamic registration is a deployment choice. Use `registration_endpoint` as evidence for that registration surface; do not infer public self-registration from the endpoint alone. `pre_registered_public` in `pdpp_registration_modes_supported` describes a different route. Where present, `pdpp_pre_registered_public_clients` is public example/fallback metadata, not access authority; its confidentiality constraints apply. The reference's publication practice does not make that list an AS-wide MUST. |
| AS client-initiated revocation            | RFC 7009 support is optional; where supported, `revocation_endpoint` and the Section 10 effects apply. The recommendation for ASs offering client disconnect remains. Ordinary AS lifecycle and owner revocation obligations do not become optional.                                                                                                                                                                                                                                                               |
| Client disconnect                         | Evidence whether the client offers disconnect, and that the flow states what happens to held data and offers `keep` and `delete` with neither preselected, is by signed statement, not a wire test and not invented AS discovery. If offered, the client MUST expose the required disposition choice and honor the effective time and receipt rules. Once a valid ending or instruction exists, the underlying duties do not depend on whether this client UI is offered.                                          |
| RS owner self-export                      | A conformant RS SHOULD provide this. The Boolean `pdpp_self_export_supported` MUST be published whether true or false. An observed unsupported instance is recorded as not supported, SHOULD reviewed, separately from the applicability outcome; a declared false value is not NOT APPLICABLE. This does not waive or convert the recommendation into a MUST.                                                                                                                                                     |
| RS freshness                              | Attaching `freshness` is optional. When attached, its representation and scope obligations apply. The additional `pdpp_freshness_granularity_seconds` member and client coarsening apply only when freshness is attached to client-token responses. Owner-only freshness does not trigger that member.                                                                                                                                                                                                             |
| RS owner current-capability list features | Exact and declared range filtering, `view`, and declared expansion are optional for this owner route. Use declared serving metadata and observed supported operations; `relationships` alone does not assert `query.expand`. Existing client-token refusals are not optional.                                                                                                                                                                                                                                      |
| Processing permissions                    | The defining profile must be registered and supported for its specific subcases. Use `pdpp_processing_permissions_supported` (absent or empty means none) and the registered defining profile and version, not a purpose code; a reserved permission whose defining profile is not yet published and registered is unsupported, must not be advertised, and must be rejected. Neither absence of profile support nor an unsupported request authorizes unregistered processing or ordinary access in its place.    |

`single_use`, required AS lifecycle recovery, and client blob fetch are not
optional capability categories. `authorization_servers` is a conditional
metadata requirement, not an optional product feature: publish it when the
issuer set is enumerable; omit it rather than supplying a partial list
otherwise.

Required discovery is not optional. The AS advertises
`pdpp_grant_lifecycle_endpoint` and the required authorization detail types
(Core lines 1692, 1804, 2022, 2549). The RS must publish its protected-resource
metadata and the four required `pdpp_` members (2034, 2040). The fifth,
freshness granularity, follows its stated client-token condition.

## Exact edit and suite crosswalk

**Before:** the paragraph ending “repository deployment.” in Section 9
(v0.1.0 lines 2504–2508) is immediately followed by “### Authorization Server
conformance”. **After:** insert the subsection above between those lines.
No wording outside Section 9 is changed. Lines 2658–2660 remain unchanged:
extending their reporting obligation to every role is a deliberate scope
change, not an editorial move. Other SHALL/MUST and SHOULD strengths stay as
written.

| Surface and Core basis                                     | Current suite implications                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Consent views: 914–918, 2525–2526                          | `AS-12` and `AS-13a`–`AS-13d`: the catalog conditions view support but records `AS-12` and `AS-13a` are unconditional; make the feature-specific checks conditional on evidenced support. Keep `AS-13b` freezing and `AS-13c` client-token refusal separate and `AS-13d` an owner-token MAY.                                                                                                                                                                                                                            |
| Display software statements: 1017, 1029–1035               | `6.1-5` / `AS-7`: overall applicability already always-on. Separate only the software-statement subcase from the other precedence sources; missing configured statement evidence does not qualify the overall precedence check.                                                                                                                                                                                                                                                                                         |
| Registration/discovery: 48, 1003, 1037–1041                | `6.R1041-1` already triggers on publication of `pdpp_pre_registered_public_clients`; preserve it. Do not add an AS-wide requirement when the reference example list or dynamic registration is absent.                                                                                                                                                                                                                                                                                                                  |
| AS RFC 7009: 2541, 2777–2783                               | `AS-25` and `S10-revocation-4`, `-5`, `-6`, `-8`, `-9`, `-10`, `-11` already distinguish supported route or invocation. No suite trigger change; document the evidence behind absent support.                                                                                                                                                                                                                                                                                                                           |
| Client disconnect: normative basis 1582; scenario row 2670 | `P4-1` already depends on a client offering disconnect or a way to end access (Core 1582). Core's P4 scenario row (2670) illustrates timing, not a separate normative duty. The unscored signed-statement evidence slot is proposed by #490, not required by locked Core; locked scoring is unchanged. The AS duties in `P4-2` / `P4-3` keep their independent fixture and trigger.                                                                                                                                     |
| Self-export: 2030, 2040–2048, 2592                         | `RS-13` is an unconditional SHOULD in the records. The catalog conditions it on declaring `pdpp_self_export_supported`; the member itself is required, so a declared false value does not hide the recommendation. `8.L2030a` remains capability-scoped; `8.L2046a` remains required metadata for both Boolean values.                                                                                                                                                                                                  |
| Freshness: 2040–2048, 2175–2197, 2595, 2604                | `RS-16b`, `RS-25c`, `8.5-4`, `8.L2048a` and `8.L2195a` already depend on client-token freshness in the records. Narrow `8.10-5` and record triggers `8.L2195d`/e/f to client-token freshness, and align the currently unconditional matrix clause `8.5-4` in candidate mode only. `RS-25a`/b/d/e and the structural `8.10-1`, `8.L2179a`–d, `8.L2183a` and `8.L2184a`, `8.10-8`, `8.L2197a`/b apply when they actually observe an attached array or sync. Preserve the owner-only condition for the failure-time field. |
| Owner list capabilities: 2228, 2234, 2239, 2243, 2259      | `8.12-33` and `8.12-35` already optional. Single-record text at 2334 and its `8.L2334a`–c cases need independent editorial review, not an automatic reclassification.                                                                                                                                                                                                                                                                                                                                                   |
| Processing: 1126, 1144–1150, 1154–1176, 2552–2553, 2660    | `AS-36a`–`AS-36g` apply under their stated detail or grant conditions, including the AI-training conditions in c/f/g. `AS-37a`, `AS-37b`, `AS-37d` and `AS-37e` apply when supported; `AS-37c` applies when the grant has `expires_at`; `C7-2` already gates on registration and support. Keep `CL-18` unconditional as a client refusal/request boundary.                                                                                                                                                              |
| Enumerable issuers: 2054, 2595                             | Keep the existing conditional `8.L2054a` and `8.L2054b` conditional obligations and `RS-16a` composite metadata check; no optional flag.                                                                                                                                                                                                                                                                                                                                                                                |

## Open editor questions

1. Section 8 single-record expansion is less explicitly optional than list
   expansion. Should it share the same owner capability condition? Keep
   client-token refusal intact while resolving this next-version ambiguity.
2. Which form of scoped negative evidence is sufficient when there is no
   wire discovery member, particularly for consent views and disconnect?
3. Should reports separate “not supported, SHOULD reviewed” from the
   applicability outcome as a separate field? That would prevent a catalog
   filter from hiding a recommendation.
4. Does the all-role reporting MUST need a transition period and an explicit
   report schema mapping for Not applicable versus UNVERIFIED?
