# Target plan: Vana Account (`apps/account`, vana-com/unity-surfaces)

Status: composed into the Vana target as its owner `review` provider (option b
below). `scripts/vana-account.sh` boots Account locally and
`src/vana-ps-families.ts` sends the owner steps through its consent
routes; see `docs/vana-personal-server.md`. Account is not assessed
alone. The "Boot needs" section below records the first reading; Account did
boot from Doppler's `vana-account` dev config with a disposable database. The launcher
now runs the Account of unity-surfaces `main` with no Doppler (the environment names
are listed in `scripts/vana-account.sh`), and Privy sign-in is the one step replaced
(by user, wallet and session rows).

## Finding: Account is the owner consent surface of the AS, not the AS

This finding was first read at the commit named below, before the pin followed `main`
(`ACCOUNT_COMMIT` in `suite.env`; `main` has the consent routes, the `/pdpp/authorize` page
and the pushed-authorization route). Read at `origin/pdpp-conformance` (`dd18fd5b7`) of vana-com/unity-surfaces.
`origin/main` (`ae28306e6`) has no PDPP code in `apps/account/src` at all; the
PDPP consent code exists only on that unmerged branch.

- Account has no PAR, `authorize`, `token`, introspection, revocation or
  metadata route for PDPP. Its `/oauth/*` and `/.well-known/openid-configuration`
  routes are the Vana OIDC issuer (Hydra), a different protocol surface.
- Its PDPP surface is `src/lib/pdpp-consent/*` plus `src/app/api/pdpp-consent/
  [sessionId]/{review,approve,deny}`, `api/pdpp-grants`, `api/pdpp-revoke`, and the
  consent page under `src/app/data-access-requests/[id]/`. Each route
  authenticates the Account owner, then forwards to the **Personal Server's** AS
  (`GET /pdpp/v1/authorize/:session/review`, `POST .../approve|deny`,
  `GET /pdpp/v1/grants`, `POST /pdpp/v1/revoke`; `http-consent-transport.ts`,
  `ACCOUNT_PDPP_PERSONAL_SERVER_URL`). The PS decides; Account renders the
  verdict (`consent-transport.ts` header: "Account asks and renders the answer; it
  never decides").
- Grant issuance, PAR, token minting and refusal all happen in the PS AS
  (`packages/server/src/routes/pdpp-auth.ts` in this repository).
- The owner credential is a PS owner token minted by the owner's browser wallet
  signature and passed in `x-pdpp-owner-token`. Account never holds it.

So `AuthorizationFamily.request` (ordinary OAuth exchanges) and
`metadataUrl`, and all of `TokenLifecycleFamily`, belong to the PS AS. Scoring
them against Account would score the PS under Account's name.

## What Account can supply, per family

| Family / control                                                                                                                   | Account can supply           | How                                                                                                                                                                                                        | Else                                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| authorization `review` (owner interaction)                                                                                         | partly                       | `GET /api/pdpp-consent/:id/review` gives the review envelope; `POST .../approve` and `.../deny` finish it. Needs an Account session cookie (Privy login, Postgres session row) and a PS owner token header | `renderedHtml`: supplied by driving the page in headless Chromium (`src/vana-ps-page.ts`) |
| authorization `request`, `metadataUrl`, `client`, `introspect`                                                                     | no                           | PS AS                                                                                                                                                                                                      | Not verified: input "an AS endpoint owned by this target" (point at the PS)                         |
| authorization `setEligibility`, `setSecondInstance`, `publishNextDeclaration`, identity/election setters, `loadAuthorizationState` | no                           | state lives in the PS                                                                                                                                                                                      | Not verified: named hook                                                                            |
| tokens (all)                                                                                                                       | no                           | PS AS                                                                                                                                                                                                      | Not verified                                                                                        |
| sourceArtifacts                                                                                                                    | no                           | declarations are published by the PS / source publisher, not Account                                                                                                                                       | Not verified                                                                                        |
| heldData, resources                                                                                                                | out of scope for the AS role |                                                                                                                                                                                                            | must not be scored                                                                                  |

Core records Account can bear are the owner-phrased consent duties ("an
owner-phrased duty belongs to the implementation that presents or enforces it,
usually the authorization server's consent surface"): what the review shows,
that approval echoes the review digest, that deny sends no reason to the client.

## Boot needs (first reading)

The first reading expected that Account could not boot locally without secrets:
Hydra admin, Privy app id and secret, Postgres, signing credentials (README:
`pnpm dev:account` uses Doppler `vana-account/dev`; routes "fail closed when
their configuration is unavailable"), plus a running PS AS with a wallet-signed
owner token. It did boot from Doppler's `vana-account` dev config with a
disposable database; the status above says what is replaced.

## Decision

Assessing "Account in the AS role" needs a composed deployment: the PS AS as
the endpoint family, with Account's consent surface plugged into `review`. The
options were (a) a consent-surface-only Account target that scores owner
consent duties and reads everything else Not verified, (b) the Personal Server
target with Account as its `review` provider, and (c) waiting until
`pdpp-conformance` reaches Account's main so a pin exists. Option (b) is what
runs: the kit pins Account at `ACCOUNT_COMMIT` in `suite.env`.
