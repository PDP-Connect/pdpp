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
