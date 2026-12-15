# Trunk needs: package auth

Two small changes outside the files this package may edit. Until both are in, the pushed-request members stay out and
the cases keep the reasons they have today.

## 1. `src/targets/http-target.ts`: pass the owner's browser to the kit members

In the constructor, in the `kitTargetMembers({ ... })` call, add one member beside `client` and `session`:

```ts
          pushedOwner: () => this.openJourney(kit),
```

`AuthorizationJourney` already satisfies `PushedOwner` (src/harness/families/flip-auth-pushed-approval.ts); the
privacy fixture passes a journey where a `PushedOwner` is expected, and the package typecheck accepts it.

## 2. `src/harness/journey/authorization-journey.ts`: the addresses the owner's page fetched

The pushed-request flow finds the session the product's page opened by the kit's `reviewEntry` address. A product whose
page keeps the session out of its own location (the page reads its review from a JSON route with the session in the
path) names it only in what the page fetched. Add to the class, beside `lastArrival()`:

```ts
  /** The addresses the owner's page fetched since it last loaded, oldest first (the browser's resource timing). */
  async pageAddresses(): Promise<readonly string[]> {
    const page = await this.page();
    return page.evaluate<string[]>("performance.getEntriesByType('resource').map((entry) => entry.name)").catch(() => []);
  }
```

Without it, `stageByPush` reads only the page's location and stops "not run" with the reason "the session the product's
page opened for the pushed request".

## 3. For package pages (owner on the consent page)

The pushed-request flow plays the owner with the kit's page tasks through `openReview` (tasks `sign-in`, `show`) and
`decideOpenReview` (task `approve` or `deny`). The privacy fixture (families/flip-auth-privacy.ts) reads two more things
from the same tasks, on the product's page for a request the owner holds no eligible instance of:

- the `show` task carries `["capture", "eligibility", "<selector of the page's explanation>", "text"]`; the region is
  absent on an ordinary review, so it is captured only where the page explains ineligibility;
- the `deny` task's click selector also matches the page's own control that ends an ineligible review and returns the
  owner to the client (a CSS selector list, for example the deny button and the refusal's return control).

The kit's `reviewRead` and `reviewDecision` routes are the product's consent routes, sent as the owner. They need the
owner's signed-in page session (`ownerSession()`, sent to its own origin) and the owner credential the page itself
presents; the second is the owner presentation question (kit PENDING item 5).

## Not built here

- The authorization family's review reader (`authorization-from-kit.ts`, `review()` artifact, shown and retained terms)
  for this entry: it is gated on api-approval. `stageByPush` returns the review read (`ApiStage.read`) it would use.
- The selection fixture's `choose` (the owner's narrowing on the page) for this entry.
- `promptProbes` and `noninteractive`: the product's pushed-request route carries no `prompt`, so a probe cannot be sent
  as the case builds it.
