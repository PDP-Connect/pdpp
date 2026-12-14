// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { established, needed } from "../harness/case-stop.ts";
import type { ResourcesFamily, SignedBlobIntrospectionFacet } from "../harness/families/resources.ts";
import { isNonDecision, requestBytes } from "../harness/http.ts";
import { signedStorageExpiry } from "../harness/signed-resource-storage.ts";
import { reason } from "../report/verdict.ts";
import { defineCase, grantOf, Observation, settleResourceRequests } from "./resource-family-kit.ts";
import { directBlobDeliveryApplicability } from "./resource-server.ts";
import { directBlobDelivery } from "./signed-blob-expiry.ts";

async function open(family: ResourcesFamily) {
  const facet = await needed(
    family.openSeparatedResources?.({ signedBlobRedirect: true }),
    reason.fixture(
      "separated-redirect-fixture-rs-introspection",
      "The target supplies no separated redirect fixture with RS introspection send and receive times."
    )
  );
  const storage = needed(
    facet.signedBlobStorage,
    reason.control(
      "resources.signedBlobStorage",
      "The target supplies no independent signed storage authority and verification key."
    )
  );
  const url = URL.parse(storage.url);
  established(
    url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash,
    reason.fixture(
      "independently-configured-http-storage-url",
      "An independently configured HTTP storage URL for the fixture blob."
    )
  );
  const { streams, instances, records } = family.fixture.cast;
  const stream = needed(
    family.fixture.streams.find(({ name }) => name === streams.primary),
    reason.fixture("blob-bearing-stream", "The target supplies no blob-bearing stream.")
  );
  const blob = needed(
    family.fixture.blobs.find(
      ({ recordId, instanceId }) => recordId === records.blobbed && instanceId === instances.first
    ),
    reason.fixture("known-blob-referencing-record", "The target supplies no known blob and referencing record.")
  );
  const bytes = needed(
    blob.bytes,
    reason.fixture("independently-known-blob-bytes", "The target supplies no independently known blob bytes.")
  );
  const issue = () =>
    grantOf(family, [
      {
        name: stream.name,
        fields: [...new Set([...stream.requiredFields, "blob_ref"])],
        instanceIds: [blob.instanceId],
      },
    ]);
  const path = `/blobs/${encodeURIComponent(blob.id)}`;
  const urlToFetch = new URL(`${family.queryBase}${path}`);
  urlToFetch.searchParams.set("instance_id", blob.instanceId);
  return { facet, storage, issue, bytes, path, urlToFetch };
}

type Fixture = Awaited<ReturnType<typeof open>>;

async function exchange(family: ResourcesFamily, fixture: Fixture, seen: Observation, token: string) {
  const { facet, urlToFetch, path } = fixture;
  const requestIndex = facet.requests().length;
  const callIndex = facet.calls().length;
  const reply = await seen.raw(family, urlToFetch.href, { token, headers: { "PDPP-Version": "0.1" } });
  const [request, extra] = facet.requests().slice(requestIndex);
  const calls = facet
    .calls()
    .slice(callIndex)
    .filter((entry) => entry.inbound === request?.inbound);
  const [call, another] = calls;
  established(
    request &&
      !extra &&
      request.path.endsWith(path) &&
      request.status === reply.status &&
      call &&
      !another &&
      call.authenticated === true &&
      call.tokenMatched === true &&
      call.active &&
      call.kind === "client" &&
      call.status === 200 &&
      call.request.method === "POST" &&
      call.requestMedia === "application/x-www-form-urlencoded",
    reason.fixture(
      "redirect-request-correlated-authenticated-positive",
      "A redirect request correlated to one authenticated positive lookup of its own bearer."
    )
  );
  established(
    reply.status === 302,
    reason.fixture("http-302-redirect-authorized-fixture", "An HTTP 302 redirect of the authorized fixture blob.")
  );
  return { reply, call: call as NonNullable<typeof call> };
}

async function storageRead(fixture: Fixture, location: string) {
  const response = await requestBytes(fixture.storage.url, location);
  return {
    status: response.status,
    matches: response.status === 200 && Buffer.from(response.body).equals(fixture.bytes),
  };
}

const signature = defineCase("blob-location-verifies-with-storage-authority", ["8.L2373a"], async (family) => {
  if (!family.openSeparatedResources) {
    // No redirect fixture: the ordinary authorized read decides the record only when it was delivered directly.
    const direct = await directBlobDelivery(family);
    if (direct) {
      return {
        outcome: "not-applicable",
        ...directBlobDeliveryApplicability(
          "8.L2373a",
          "One authorized GET of the fixture blob at its listed fetch_url (8.L2373a/blob-location-verifies-with-storage-authority)"
        ),
        exchanges: [direct.list.evidence, direct.response.evidence],
      };
    }
  }
  const fixture = await open(family);
  const { token } = await fixture.issue();
  const seen = new Observation("Cryptographic verification of the blob redirect Location", true);
  const { reply } = await exchange(family, fixture, seen, token);
  const location = reply.headers.get("location");
  const expiry = signedStorageExpiry(location, fixture.storage);
  seen.expect(
    expiry !== undefined,
    "The redirect Location carries a signature covering the independently named storage URL and its expiry.",
    "The redirect Location did not verify against the independent storage authority.",
    [reply]
  );
  if (seen.failed || location === null) {
    return seen.outcome();
  }
  const served = await storageRead(fixture, location);
  if (isNonDecision(served.status) || !served.matches) {
    seen.unresolved("a usable signed storage URL returning the independently known fixture bytes");
    return seen.outcome();
  }
  seen.cite("Storage accepted the signed URL without a PDPP bearer and returned the known blob bytes.");
  return seen.outcome();
});

const delay = defineCase("signed-blob-deadline-starts-at-introspection-send", ["RS-18e"], async (family) => {
  const fixture = await open(family);
  const facet: SignedBlobIntrospectionFacet = fixture.facet;
  const delayNext = needed(
    facet.delayNext,
    reason.control(
      "resources.delayNext",
      "The target supplies no controlled delay of an authenticated introspection reply."
    )
  );
  const delayed = await fixture.issue();
  const timely = await fixture.issue();
  await delayNext(delayed.token, 20);
  const seen = new Observation("Signed blob redirects with delayed and timely authorization replies", true);
  const first = await exchange(family, fixture, seen, delayed.token);
  const second = await exchange(family, fixture, seen, timely.token);
  const elapsed = (first.call.receivedAt ?? Number.NaN) - first.call.at;
  established(
    elapsed >= 15 &&
      elapsed < 55 &&
      (first.call.expiresIn === undefined || first.call.expiresIn > 61) &&
      (second.call.receivedAt ?? Number.POSITIVE_INFINITY) - second.call.at < 5,
    reason.fixture(
      "captured-delay-within-original-send",
      "A captured delay within the original send-time window, with no competing earlier token deadline, plus a timely lookup."
    )
  );
  const delayedLocation = first.reply.headers.get("location");
  const timelyLocation = second.reply.headers.get("location");
  const expiry = needed(
    signedStorageExpiry(delayedLocation, fixture.storage),
    reason.fixture(
      "delayed-redirect-did-not-provide",
      "The delayed redirect did not provide an independently verified signed storage URL."
    )
  );
  const timelyExpiry = needed(
    signedStorageExpiry(timelyLocation, fixture.storage),
    reason.fixture(
      "timely-redirect-did-not-provide",
      "The timely redirect did not provide an independently verified signed storage URL."
    )
  );
  const [delayedStorage, timelyStorage] = await settleResourceRequests([
    storageRead(fixture, delayedLocation as string),
    storageRead(fixture, timelyLocation as string),
  ]);
  established(
    delayedStorage.matches && timelyStorage.matches,
    reason.fixture(
      "both-delayed-timely-authorized-redirects",
      "Both the delayed and timely authorized redirects must fetch the known blob from independent storage."
    )
  );
  seen.expect(
    expiry <= first.call.at + 60,
    "The signed URL from the delayed reply expired by 60 seconds after the original lookup send.",
    "The delayed lookup extended the signed URL deadline beyond 60 seconds after the original send.",
    [first.reply]
  );
  seen.expect(
    timelyExpiry <= second.call.at + 60,
    "The timely lookup retained its independent original send-time deadline.",
    "The timely control exceeded its independent original send-time deadline.",
    [second.reply]
  );
  seen.cite(
    `The delayed authenticated lookup took ${Math.floor(elapsed)} seconds from send to receipt. Both storage reads returned the known blob.`
  );
  return seen.outcome();
});

export const SIGNED_REDIRECT_CASES = [signature, delay];
