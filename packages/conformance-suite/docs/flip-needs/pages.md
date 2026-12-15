# Package pages: what it needs from files it does not own

Branch `conf/av-flip-pages-1215`. The package adds the owner's own pages (history, end, erase) to the generic target, the
owner's page session and signer (M2), and decision values in page-task selectors. These changes in files owned by others
make it work end to end.

## Trunk (intake-3.ts, http-target.ts)

1. `src/run/intake-3.ts` `TEXT_FOR` and the selector check (about line 210). Intake refuses today:
   - selector value `{decision.grantId}` in tasks `end` and `erase`, `{decision.disposition}` in `end`, and
     `{decision.timing}` in `erase`. Add them, as `narrow` has `decision.dropStream`;
   - the decision values the other decision tasks name in a selector (`set-expiry`, `set-language`,
     `elect-identifier`, `approve-as-grantor`), if a product's controls are per value. `owner-pages.ts` `fillSelector`
     fills any `{decision.*}` and the section 6.3 scope values, and refuses a value with characters that change a selector.
2. `src/targets/http-target.ts`: make `seededSourceId` protected (or hand the seeded source to
   `lifecycleProductMembers`). `kit-target.ts` `OwnerPagesTarget` reads it through a cast until then.
3. `validateKit` (`kit-config.ts`): no change needed. `kit-target.ts` puts the signer built from
   `identities.owner.signerKey` on the run before `validateKit`, so `signIn: "signer"` passes.

## Package auth (authorization-journey.ts)

The consent page of the pushed-request flow needs the same owner inputs as the owner's own pages. Before the owner is
taken to a request (`openReview`, `authorize`), the journey's browser should get:

- `presentOwnerSession(page, run)` (`browser/flip-pages-owner-browser.ts`): sets `identities.owner.pageSession` as a
  host-only cookie and checks the product took it. Once per browser.
- while `playOwner` runs, `installOwnerSigner({ origins, page, signer })` with `ownerSignerOf`-style input:
  `run.signer` is set by `kit-target.ts` from `identities.owner.signerKey`.
- `playOwner` now takes `decision: PageDecision` (`narrow`, `set-expiry`, ...). Pass the choice as `values`
  (`"decision.dropStream": name`, ...); selectors and typed values are filled from them.

`signOwnerIn` still refuses a cookie presentation together with a signer: that rule is about `presentation`. The page
session is a separate input (`pageSession`), so the owner keeps a bearer presentation for the product's API.

## Package life (lifecycle members from routes)

`withOwnerPages` (`families/flip-pages-owner-members.ts`) wraps whatever `lifecycleProductMembers` returns. It needs
`ownerEnd`, `ownerErase` and `erasureEvidence` from the routes as fallbacks; it replaces `durabilityNotice` only when
`erasureEvidence` already exists.

## Not built (the contract has no place yet)

- Conditional page steps (press a control only when the page shows it; add a source to a list only when it is not
  listed). The command list is linear, so a page that needs them must be brought to that state by the product's bring-up.
- Reading a dialog before a decision. Captures are allowed in display tasks only, and display tasks may only wait, so
  text a page shows inside a dialog that a click opens (the delete statements before an erasure, the affected set before
  an ending, the narrowing steps) has no capture. `ownerDeleteProse`, the ending review and the narrowing screen stay
  with the kit or not run.
- The owner's review rows read from the screen (pending shown per grant, security ending text). Only the history
  regions `durability` and `pending` are read.
- One task per name: a product that narrows on the consent page and also ends-and-asks-for-less on its own pages has
  only one `narrow` task.
