// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * JSON.parse keeps only the last of two identical keys, so a parsed declaration cannot show that a language map
 * repeated one (Core 856). This reads the served text, key by key, and reports the pointer of every language map
 * that carries the same key twice. The text has already parsed, so it is well-formed JSON.
 */

const LANGUAGE_MAP_POINTERS = [
  /^\/display\/name$/u,
  /^\/selection_presets\/\d+\/label$/u,
  /^\/streams\/\d+\/(?:description|display\/label|display\/detail)$/u,
  /^\/streams\/\d+\/display\/fields\/(?:[^/]|~[01])*\/(?:label|meaning)$/u,
  /^\/streams\/\d+\/views\/\d+\/label$/u,
];

const WHITESPACE = /[ \t\n\r]/u;
const STRING_TOKEN = /"(?:[^"\\]|\\.)*"/uy;
const SCALAR_TOKEN = /[^\s,\]}]+/uy;

function escapePointer(segment: string): string {
  return segment.replaceAll("~", "~0").replaceAll("/", "~1");
}

export function repeatedLanguageKeyPointers(text: string): string[] {
  const found: string[] = [];
  let at = 0;
  const skip = () => {
    while (at < text.length && WHITESPACE.test(text.charAt(at))) {
      at += 1;
    }
  };
  const token = (pattern: RegExp): string => {
    pattern.lastIndex = at;
    const match = pattern.exec(text);
    at += match?.[0].length ?? 0;
    return match?.[0] ?? "";
  };
  /** Read comma-separated members up to `close`, handing each to `member`. */
  const members = (close: string, member: () => void): void => {
    at += 1;
    skip();
    while (text.charAt(at) !== close && at < text.length) {
      member();
      skip();
      if (text.charAt(at) === ",") {
        at += 1;
        skip();
      }
    }
    at += 1;
  };
  const value = (pointer: string): void => {
    skip();
    const first = text.charAt(at);
    if (first === "{") {
      const seen = new Set<string>();
      let repeated = false;
      members("}", () => {
        const key = JSON.parse(token(STRING_TOKEN)) as string;
        repeated ||= seen.has(key);
        seen.add(key);
        skip();
        at += 1; // ":"
        value(`${pointer}/${escapePointer(key)}`);
      });
      if (repeated && LANGUAGE_MAP_POINTERS.some((pattern) => pattern.test(pointer))) {
        found.push(pointer);
      }
    } else if (first === "[") {
      let index = 0;
      members("]", () => {
        value(`${pointer}/${index}`);
        index += 1;
      });
    } else {
      token(first === '"' ? STRING_TOKEN : SCALAR_TOKEN);
    }
  };
  value("");
  return found;
}
