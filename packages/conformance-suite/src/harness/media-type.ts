// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Media-type validity for Core clause 4.8-1.

/**
 * IANA's registered top-level media types (RFC 6838 Section 4.2), plus the
 * `x-` experimental tree RFC 6838 Section 3.4 permits.
 *
 * Clause 4.8-1 says a record's `blob_ref.mime_type` "MUST be a valid IANA
 * media type". Validity here is structural — a registered top-level type, a `/`, and a subtype whose
 * characters RFC 6838 Section 4.2 allows. The suite deliberately does NOT
 * check the subtype against the live IANA registry: the registry changes
 * without a spec revision, so a suite that rejected an unregistered-but-well-
 * formed subtype would fail records that are valid tomorrow. What it
 * catches is the failure the clause is written against — a value that is not a
 * media type at all.
 */
const IANA_TOP_LEVEL_TYPES: ReadonlySet<string> = new Set([
  "application",
  "audio",
  "example",
  "font",
  "haptics",
  "image",
  "message",
  "model",
  "multipart",
  "text",
  "video",
]);

/** RFC 6838 Section 4.2 `restricted-name`: an alphanumeric start, then a bounded set. */
const MEDIA_SUBTYPE = /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,126}$/u;

/** The `x-` experimental tree: `x-` followed by an RFC 6838 `restricted-name` token. */
const EXPERIMENTAL_TYPE = /^x-[a-z0-9][a-z0-9!#$&^_.+-]{0,124}$/u;

const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u;
const QUOTED_STRING = /^"(?:[\t !#-[\]-~\u0080-\u00ff]|\\[\t -~\u0080-\u00ff])*"$/u;
const PARAMETER =
  /^[ \t]*;[ \t]*(?<name>[^\s;=]+)[ \t]*=[ \t]*(?<value>"(?:[\t !#-[\]-~\u0080-\u00ff]|\\[\t -~\u0080-\u00ff])*"|[^\s;]+)(?<rest>[\s\S]*)$/u;

function validParameters(value: string): boolean {
  if (value === "") {
    return true;
  }
  let rest = value;
  while (rest.length > 0) {
    const match = PARAMETER.exec(rest)?.groups;
    if (!(match && TOKEN.test(match.name ?? ""))) {
      return false;
    }
    const parameterValue = match.value ?? "";
    if (!(TOKEN.test(parameterValue) || QUOTED_STRING.test(parameterValue))) {
      return false;
    }
    rest = match.rest ?? "";
  }
  return true;
}

/** Whether `value` is structurally a valid IANA media type (clause 4.8-1). */
export function isValidMediaType(value: string): boolean {
  const slash = value.indexOf("/");
  if (slash < 0) {
    return false;
  }
  const type = value.slice(0, slash);
  const subtype = value.slice(slash + 1);
  const lower = type.toLowerCase();
  const registered = IANA_TOP_LEVEL_TYPES.has(lower) || EXPERIMENTAL_TYPE.test(lower);
  // The subtype may carry parameters (`;charset=utf-8`); only the subtype
  // itself is name-checked, since the clause governs the media type's identity.
  const separator = subtype.indexOf(";");
  const bare = separator < 0 ? subtype : subtype.slice(0, separator);
  const parameters = separator < 0 ? "" : subtype.slice(separator);
  return registered && MEDIA_SUBTYPE.test(bare) && validParameters(parameters);
}
