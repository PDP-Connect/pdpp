// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * A declared decoder for what the owner is shown. It is data: the owner-view URL and, per fact the
 * cases judge, a path into the product's own JSON answer. The suite fetches the answer itself, keeps
 * the raw capture as evidence, resolves the paths, and judges the decoded facts against Core.
 *
 * Core requires the owner-visible facts, not one body shape, so the suite does not fix member names
 * here. A declared path that resolves to nothing fails that fact (unless the fact is declared
 * `optional` because Core lets the product omit it). No declaration for a URL whose answer is not
 * the built-in shape is Not run, naming `ownerLifecycleView`.
 *
 * Path syntax: dot-separated member names and array indexes ("lifecycle.erasure.latest_stage",
 * "stages.exceptions.0.retained_until"). The empty path is the answer itself.
 * `choices` may point at an object: its member names are the choices offered.
 */
export type FactPath =
  | string
  | {
      readonly path: string;
      readonly optional?: true;
      readonly map?: Readonly<Record<string, string>>;
      /** With `map`: a value the map does not name counts as absent, so the fact is read from `otherwise` instead. */
      readonly mappedOnly?: true;
      readonly otherwise?: string;
    };

export interface OwnerViewCollection {
  /** Path to the array (or object whose values are the entries) holding one entry per grant or report. */
  readonly path: string;
  /** Output member name -> path inside each entry. A dotted output name ("keep.purpose") nests. */
  readonly facts: Readonly<Record<string, FactPath>>;
  /**
   * Requests the product lists beside the grants, not on them: the answer's list at `path` holds entries, each with an
   * array `members` of objects whose `id` is a grant id. A grant named there has `stage` "pending".
   */
  readonly pendingIn?: { readonly path: string; readonly members: string; readonly id: string };
}

export interface OwnerViewDeclaration {
  /** URL of the owner view, without query string. Origin and path must match the captured request; a `*` path segment matches any one segment. */
  readonly url: string;
  /** Facts about the whole answer, e.g. `complete`, `firstReturnedAt`, `instruction.accepted_at`. */
  readonly top?: Readonly<Record<string, FactPath>>;
  /** Decoded as `grants` (owner views) or `reports` (stored history). */
  readonly grants?: OwnerViewCollection;
  readonly reports?: OwnerViewCollection;
}

/** The suite's built-in declaration: the product answers { grants: [{ grantId, stage, ... }] } itself. */
export const BUILT_IN_OWNER_VIEW = "built-in { grants: [{ grantId, … }] } and { reports: […] } shapes" as const;

const reservedPart = new Set(["__proto__", "prototype", "constructor"]);

function pathParts(path: string, allowRoot: boolean): readonly string[] | undefined {
  if (path === "") return allowRoot ? [] : undefined;
  const parts = path.split(".");
  return parts.every((part) => part !== "" && !reservedPart.has(part) &&
    (!/^\d+$/u.test(part) || part === "0" || !part.startsWith("0"))) ? parts : undefined;
}

function overlaps(a: readonly string[], b: readonly string[]): boolean {
  const shared = Math.min(a.length, b.length);
  return a.slice(0, shared).every((part, index) => part === b[index]);
}

/**
 * One captured source (or a subtree of it) cannot supply multiple independent facts.
 *
 * One shape is not a second use of the same data: `choices` read as the member NAMES of an object (decodeFact turns a
 * plain object into its keys) while other facts read member VALUES strictly inside that object. The names and the
 * values are different data, so the object's keys count once (as the choices) and each value counts once (as its own
 * fact). Nothing wider: another fact on the object itself, a `choices` source that is an array or a scalar in the
 * captured answer (its value would then be bound as a whole), or two facts on one member value stay refused.
 * `roots` are the captured values the facts' paths are read from (the answer, or each collection entry).
 */
function uniqueBindings(
  fields: Readonly<Record<string, FactPath>>,
  collectionPaths: readonly (readonly string[])[],
  roots: readonly unknown[]
): boolean {
  const bound: { readonly name: string; readonly source: readonly string[] }[] = [];
  const destinations: (readonly string[])[] = [];
  for (const [name, field] of Object.entries(fields)) {
    const from = typeof field === "string" ? field : field?.path;
    const source = typeof from === "string" ? pathParts(from, true) : undefined;
    const destination = pathParts(name, false);
    if (!source || !destination || collectionPaths.some((other) => overlaps(source, other)) ||
        destinations.some((other) => overlaps(destination, other))) return false;
    bound.push({ name, source });
    destinations.push(destination);
  }
  const offersKeysOnly = (keys: { readonly name: string; readonly source: readonly string[] }, member: readonly string[]) =>
    keys.name === "choices" && keys.source.length < member.length && overlaps(keys.source, member) &&
    roots.every((root) => {
      const found = resolvePath(root, keys.source.join("."));
      return found === MISSING || (found !== null && typeof found === "object" && !Array.isArray(found));
    });
  return bound.every((a, index) => bound.slice(index + 1).every((b) =>
    !overlaps(a.source, b.source) || offersKeysOnly(a, b.source) || offersKeysOnly(b, a.source)));
}

function entriesOf(found: unknown): readonly unknown[] {
  if (Array.isArray(found)) return found;
  return found !== null && typeof found === "object" ? Object.values(found) : [];
}

function declarationHasUniqueBindings(declaration: OwnerViewDeclaration, raw: unknown): boolean {
  const paths: (readonly string[])[] = [];
  for (const [label, collection] of [["grants", declaration.grants], ["reports", declaration.reports]] as const) {
    if (!collection) continue;
    const path = pathParts(collection.path, true);
    if (!path || paths.some((other) => overlaps(path, other))) return false;
    if (!uniqueBindings(collection.facts, [], entriesOf(resolvePath(raw, collection.path))) ||
        Object.keys(declaration.top ?? {}).some((key) => key === label || key.startsWith(label + "."))) return false;
    paths.push(path);
  }
  return uniqueBindings(declaration.top ?? {}, paths, [raw]);
}

const MISSING = Symbol("missing");

export function resolvePath(value: unknown, path: string): unknown {
  let current = value;
  for (const part of path === "" ? [] : path.split(".")) {
    if (Array.isArray(current) && /^\d+$/.test(part)) {
      current = current[Number(part)];
    } else if (current !== null && typeof current === "object" && Object.hasOwn(current, part)) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return MISSING;
    }
  }
  return current === undefined ? MISSING : current;
}

function setNested(target: Record<string, unknown>, dotted: string, value: unknown) {
  const parts = dotted.split(".");
  let at = target;
  for (const part of parts.slice(0, -1)) {
    const next = at[part];
    at = typeof next === "object" && next !== null ? (next as Record<string, unknown>) : (at[part] = {});
  }
  at[parts.at(-1) ?? dotted] = value;
}

function decodeFact(
  source: unknown,
  name: string,
  spec: FactPath,
  out: Record<string, unknown>,
  missing: string[],
  where: string
) {
  const { path, optional, map, mappedOnly, otherwise } =
    typeof spec === "string" ? { path: spec, optional: undefined, map: undefined, mappedOnly: undefined, otherwise: undefined } : spec;
  let value = resolvePath(source, path);
  // A value the map does not name is no answer of this path: the fact is read from `otherwise`, as the product wrote it.
  const named = typeof value === "string" && map !== undefined && Object.hasOwn(map, value);
  const read = mappedOnly === true && !named;
  if (read) {
    value = otherwise === undefined ? MISSING : resolvePath(source, otherwise);
  }
  // JSON null in an optional member says the same as an absent member: the product has no value to show.
  if (value === MISSING || (value === null && optional === true)) {
    if (!optional) {
      missing.push(`${where}${name} (path "${path}")`);
    }
    return;
  }
  if (name === "choices" && value !== null && typeof value === "object" && !Array.isArray(value)) {
    value = Object.keys(value);
  }
  if (map && typeof value === "string" && !read) {
    value = Object.hasOwn(map, value) ? map[value] : value;
  }
  setNested(out, name, value);
}

function pendingGrantIds(raw: unknown, spec: OwnerViewCollection["pendingIn"]): ReadonlySet<string> {
  if (!spec) return new Set();
  const ids = entriesOf(resolvePath(raw, spec.path)).flatMap((entry) =>
    entriesOf(resolvePath(entry, spec.members)).map((member) => resolvePath(member, spec.id))
  );
  return new Set(ids.filter((id): id is string => typeof id === "string"));
}

function decodeCollection(raw: unknown, spec: OwnerViewCollection, missing: string[], label: string) {
  const found = resolvePath(raw, spec.path);
  if (found === MISSING) {
    missing.push(`${label} (path "${spec.path}")`);
    return [];
  }
  const entries = Array.isArray(found)
    ? found
    : found !== null && typeof found === "object"
      ? Object.values(found)
      : [];
  const pending = pendingGrantIds(raw, spec.pendingIn);
  return entries.map((entry, index) => {
    const row: Record<string, unknown> = {};
    for (const [name, fact] of Object.entries(spec.facts)) {
      decodeFact(entry, name, fact, row, missing, `${label}[${index}].`);
    }
    if (typeof row.grantId === "string" && pending.has(row.grantId)) row.stage = "pending";
    return row;
  });
}

export interface DecodedOwnerView {
  readonly json: Readonly<Record<string, unknown>>;
  /** Declared facts whose path found nothing in the product's answer. Each fails the case that judges it. */
  readonly missing: readonly string[];
  /** The declaration structurally reused a source or overlapped mapped facts. */
  readonly invalidBinding?: true;
}

export function decodeOwnerView(declaration: OwnerViewDeclaration, raw: unknown): DecodedOwnerView {
  if (!declarationHasUniqueBindings(declaration, raw)) {
    return { json: {}, missing: [], invalidBinding: true };
  }
  const missing: string[] = [];
  const json: Record<string, unknown> = {};
  for (const [name, fact] of Object.entries(declaration.top ?? {})) {
    decodeFact(raw, name, fact, json, missing, "");
  }
  if (declaration.grants) {
    json.grants = decodeCollection(raw, declaration.grants, missing, "grants");
  }
  if (declaration.reports) {
    json.reports = decodeCollection(raw, declaration.reports, missing, "reports");
  }
  return { json, missing };
}

const withoutQuery = (url: string) => {
  const parsed = URL.parse(url);
  return parsed ? `${parsed.origin}${parsed.pathname}` : undefined;
};

export function declarationFor(
  declarations: readonly OwnerViewDeclaration[] | undefined,
  requestUrl: string | undefined
): OwnerViewDeclaration | undefined {
  const actual = requestUrl && withoutQuery(requestUrl);
  if (!actual) return undefined;
  // A `*` segment stands for one segment of the address (the grant a route names).
  const parts = actual.split("/");
  return declarations?.find(({ url }) => {
    const wanted = withoutQuery(url)?.split("/");
    return wanted?.length === parts.length && wanted.every((part, index) => part === parts[index] || (part === "*" && parts[index] !== ""));
  });
}
