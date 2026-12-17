# Package pages: what the launcher and Account bring-up must do

`parts/pages.json` lets the suite's own browser act as the owner on Account: the `history`, `end` and `erase` tasks on
`{app}/apps`, signed in with Account's session cookie and the owner's wallet. No kit code stays for this. The launcher's
`up` (package flip) and Account bring-up must:

1. Write `ACCOUNT_SESSION` (the `vana_account_session` value scripts/vana-account.sh makes, today
   `PDPP_VANA_ACCOUNT_SESSION`) and `OWNER_SIGNER_KEY` (the owner wallet key, today `PDPP_VANA_OWNER_KEY`) to
   `$PDPP_ENV_FILE`. Names may not start with `PDPP_`. `launch up` writes both.
2. Serve Account at the origin the suite reaches as `{app}` (`{listener.APP}`). Account's completion route compares the
   request's Origin with its own name; the old kit opened the page as `localhost` for that reason (vana-ps-page.ts
   OwnerPage constructor). If the suite's `{app}` is `127.0.0.1`, start Account under that name.
3. Leave the seeded source listed and its apps shown on `/apps`. The page tasks are linear: they cannot add the source
   or press "Show apps" only when the page needs it (openGrantsList in vana-account-screens.ts did both).
4. Make the Gateway fake name the measured server for the owner (selectGatewayServer), since the suite has no `select` step.

For the assembly: this part carries the WHOLE `pages` list, the consent tasks (`show`, `approve`, `deny`, `narrow`)
included, because the `show` task changed (package auth's `eligibility` capture). Parts concatenate arrays and the
contract allows one task per name, so `parameters.base.json` has no `pages`; a `pages` list added there would give the
assembled document two `show` tasks, which fails the schema.

For package auth: `show` now waits for the review or Account's terminal error panel and captures that panel as
`eligibility`. Account at the checkout read for this (unity-surfaces dd18fd5b7, older than the `ACCOUNT_COMMIT` pin d6fad556e5) shows an ineligible or refused request
as that panel (`pdpp-consent-fatal`, with `data-error-code`) and offers no control on it that returns the owner to the
app, so the `deny` task has nothing more to click there; it stays `pdpp-deny`. Check the pinned Account for a return
control. The owner-token header Account's consent routes need cannot come from this binding: the page session is a
cookie in the suite's browser only, and the token is one the page gets from a wallet signature at run time. A route
that needs it needs a second presentation for the owner (the contract has one per identity).

Not covered by the part (stay with the kit or not run until the contract has a place): the end-access dialog's
contents before confirm (affected set, keep/delete statements), the narrowing steps, pending and security-ending rows on
the grants screen, and the erasure stage lines. See pdpp `packages/conformance-suite/docs/flip-needs/pages.md`.
