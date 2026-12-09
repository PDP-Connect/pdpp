// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type {
  EvidenceProfileAudience,
  EvidenceProfileContext,
  EvidenceProfileFixture,
  EvidenceProfileItem,
  EvidenceProfileSubmission,
  EvidenceProfileVerification,
  TargetEvidenceProfileFixture,
} from "../harness/evidence-profile-fixture.ts";
import { EVIDENCE_PROFILE_V1 } from "../harness/evidence-profile-fixture.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import { createProfileAttester } from "./profile-evidence-attester.ts";
import { profileEvidenceVerifier } from "./profile-evidence-verifier.ts";
import { input, object } from "./resource-family-kit.ts";

type Json = Readonly<Record<string, unknown>>;

interface AttestOptions {
  readonly audience?: EvidenceProfileAudience;
  readonly recordId?: string;
  readonly revision?: string;
  readonly signedValue?: string;
  readonly unpublishedKey?: true;
  readonly withheldValue?: string;
}

type SourceClaims = Partial<Omit<EvidenceProfileItem<unknown>, "proof">> & { readonly id: string };
type TargetProfile = TargetEvidenceProfileFixture["profile"];
type Verify = (
  context: EvidenceProfileContext,
  item: Json,
  mapping?: Json,
  mappingPublicKey?: string
) => Promise<EvidenceProfileVerification>;

export interface ProfileEvidenceControls {
  readonly attest: (id: string, item: SourceClaims, options?: AttestOptions) => EvidenceProfileSubmission<unknown>;
  readonly clientType: string;
  readonly composition?: {
    readonly findMapping: (items: readonly Json[], sourceId: string) => Json | undefined;
    readonly replaceIdentifier: (mapping: Json, identifier: string) => Json;
  };
  readonly ownerType?: string;
  readonly submit: (id: string, items: readonly EvidenceProfileSubmission<unknown>[]) => Promise<boolean>;
  readonly types: Readonly<Record<string, { readonly ownerReads: boolean }>>;
  readonly verify: (
    context: EvidenceProfileContext,
    item: Json,
    mapping?: Json
  ) => Promise<EvidenceProfileVerification>;
}

export function verifiesChain(result: EvidenceProfileVerification, composed: boolean): boolean {
  return result.source === true && (!composed || (result.reference === true && result.identifier === true));
}

async function register(fixture: EvidenceProfileFixture | TargetEvidenceProfileFixture, publicKey: string) {
  if (!(await fixture.registerAttester(publicKey))) {
    throw new MissingFamilyInput("The target's acknowledged registration of the independent source attester", {
      owner: "target",
    });
  }
}

export async function openProfileControls(
  fixture: EvidenceProfileFixture | TargetEvidenceProfileFixture,
  value: string
): Promise<ProfileEvidenceControls> {
  if ("profile" in fixture) {
    return openTargetProfile(fixture, value);
  }
  const pinned = createHash("sha256")
    .update(readFileSync(new URL("../../spec/evidence-profile-fixture-v1.md", import.meta.url)))
    .digest("hex");
  if (fixture.profileSha256 !== EVIDENCE_PROFILE_V1.sha256 || pinned !== EVIDENCE_PROFILE_V1.sha256) {
    throw new MissingFamilyInput(
      "A supported evidence fixture or a named independent verifier for the target profile",
      { owner: "target" }
    );
  }
  const attester = createProfileAttester();
  const verify = await profileEvidenceVerifier(attester.publicKey, fixture.mappingPublicKey).catch(() => undefined);
  const check = input(verify, "An independently readable Ed25519 mapping key for the pinned evidence profile");
  await register(fixture, attester.publicKey);
  const { client, owner } = EVIDENCE_PROFILE_V1;
  return {
    clientType: client,
    ownerType: owner,
    types: { [client]: { ownerReads: false }, [owner]: { ownerReads: true } },
    composition: {
      findMapping: (items, sourceId) => items.find(({ id }) => id === `map-${sourceId}`),
      replaceIdentifier: (mapping, record) => ({ ...mapping, proof: { ...object(mapping.proof), record } }),
    },
    attest(id, item, options = {}) {
      return attester.attest({
        id,
        item,
        value,
        stream: fixture.stream,
        audience: options.audience ?? fixture.client.audience,
        ...(options.signedValue !== undefined && { signedValue: options.signedValue }),
        proof: {
          ...(options.recordId !== undefined && { record: options.recordId }),
          ...(options.revision !== undefined && { edition: options.revision }),
          ...(options.withheldValue !== undefined && { note: options.withheldValue }),
          ...(options.unpublishedKey && { key: "unpublished" }),
        },
      });
    },
    // This fixture opens only the pinned signer above.
    submit: (id, items) => fixture.submitEvidence(id, items as readonly EvidenceProfileSubmission[]),
    verify: (context, source, mapping = {}) =>
      check({ data: context.data }, context.audience, context.stream, context.recordId, source, mapping),
  };
}

async function openTargetProfile(
  fixture: TargetEvidenceProfileFixture,
  value: string
): Promise<ProfileEvidenceControls> {
  const { profile, stream } = fixture;
  const { clientType, ownerType, types, composition, verifier } = profile;
  if (
    !(profile.name.trim() && verifier.name.trim() && Object.hasOwn(types, clientType)) ||
    (ownerType === undefined
      ? Object.values(types).some(({ ownerReads }) => ownerReads)
      : !(Object.hasOwn(types, ownerType) && types[ownerType]?.ownerReads))
  ) {
    throw new MissingFamilyInput(
      "A named target evidence profile and independent verifier with declared fixture types",
      { owner: "target" }
    );
  }

  const attester = profile.createAttester();
  const verify: Verify = async (context, item, mapping, mappingPublicKey) => {
    try {
      return await verifier.verify(
        structuredClone({
          ...context,
          item,
          sourcePublicKey: attester.publicKey,
          ...(mapping && { mapping }),
          ...(mappingPublicKey !== undefined && { mappingPublicKey }),
        })
      );
    } catch (cause) {
      throw new MissingFamilyInput(`A result from independent verifier "${verifier.name}" for the target profile`, {
        cause,
        owner: "target",
      });
    }
  };
  const attestFor = (
    context: EvidenceProfileContext,
    claims: SourceClaims,
    options: AttestOptions
  ): EvidenceProfileSubmission<unknown> => {
    const item = {
      type: clientType,
      attester: attester.attester ?? { role: "source", id: "source" },
      covers: ["/title"],
      ...claims,
    };
    const { withheldValue, unpublishedKey, revision } = options;
    const proof = attester.sign(
      structuredClone({
        ...context,
        item,
        ...(revision !== undefined && { revision }),
        ...(unpublishedKey && { unpublishedKey }),
        ...(withheldValue !== undefined && { withheldValue }),
      })
    );
    if (proof === undefined) {
      throw new MissingFamilyInput("A profile challenge that the independent source attester can encode", {
        owner: "target",
      });
    }
    return { audience: context.audience, item: { ...item, proof } };
  };

  const { audience } = fixture.client;
  await qualifyVerifier(profile, stream, audience, attestFor, verify);
  await register(fixture, attester.publicKey);

  return {
    clientType,
    ...(ownerType !== undefined && { ownerType }),
    types,
    ...(composition && { composition }),
    attest(id, item, options = {}) {
      const context = {
        stream,
        recordId: options.recordId ?? id,
        audience: options.audience ?? audience,
        data: { id, title: options.signedValue ?? value, body: value },
      };
      return attestFor(context, item, options);
    },
    submit: fixture.submitEvidence,
    verify: (context, item, mapping) => verify(context, item, mapping, composition?.mappingPublicKey),
  };
}

async function qualifyVerifier(
  { composition, verifier }: TargetProfile,
  stream: string,
  audience: EvidenceProfileAudience,
  attest: (
    context: EvidenceProfileContext,
    claims: SourceClaims,
    options: AttestOptions
  ) => EvidenceProfileSubmission<unknown>,
  verify: Verify
) {
  const recordId = randomUUID();
  const context = { stream, audience, recordId, data: { id: recordId, title: randomUUID() } };
  const { item: genuine } = attest(context, { id: "genuine" }, {});
  const mappingSigner = composition?.createMapper();
  const mapping = mappingSigner?.sign(context, genuine);
  const check = (at: EvidenceProfileContext, item: Json, mapper = mapping) =>
    verify(at, item, mapper, mappingSigner?.publicKey);
  const composed = composition !== undefined;
  const requireVector = (condition: boolean, vector: string) => {
    if (!condition) {
      throw new MissingFamilyInput(
        `Independent verifier "${verifier.name}" failed qualification on the ${vector} vector`,
        { owner: "target" }
      );
    }
  };
  if (composition && (!(mapping && mappingSigner) || mappingSigner.publicKey === composition.mappingPublicKey)) {
    throw new MissingFamilyInput("An independently signed mapping vector with a disposable mapping key", {
      owner: "target",
    });
  }
  const first = await check(context, { ...genuine });
  requireVector(verifiesChain(first, composed) && (!composed || first.identifierSignature === true), "genuine item");
  const changedValue = { ...context, data: { ...context.data, title: randomUUID() } };
  requireVector((await check(changedValue, { ...genuine })).source === false, "mutated covered value");
  const wrongAudience = { ...context, audience: { ...audience, instance: randomUUID() } };
  const foreign = await check(wrongAudience, { ...genuine });
  requireVector(
    composed
      ? foreign.source === false || foreign.reference === false || foreign.identifier === false
      : foreign.source === false,
    "wrong audience"
  );
  const alternateId = randomUUID();
  const alternateContext = composed
    ? context
    : { ...context, recordId: alternateId, data: { ...context.data, id: alternateId } };
  const { item: alternate } = attest(alternateContext, { id: "genuine" }, { revision: randomUUID() });
  const ownMap = mappingSigner?.sign(alternateContext, alternate);
  requireVector(
    verifiesChain(await check(alternateContext, { ...alternate }, ownMap), composed),
    "independently issued replacement"
  );
  const substituted = await check(context, { ...alternate });
  requireVector(
    composed ? substituted.source === true && substituted.reference === false : substituted.source === false,
    "substituted item"
  );
  if (composition && mapping) {
    const changedIdentifier = composition.replaceIdentifier(mapping, randomUUID());
    const renamed = await check(context, { ...genuine }, changedIdentifier);
    requireVector(renamed.identifierSignature === false && renamed.reference === true, "edited mapping identifier");
  }
}
