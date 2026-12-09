// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// biome-ignore-all lint/suspicious/noBitwiseOperators: BigInt masks represent sets of physical keyword positions.

import type { CitationLines, KeywordFamily, NormativeBlock, SpecSentence } from "./spec-scan.ts";
import { clauseFragments, keywordSpans, occurrences } from "./spec-scan.ts";

interface CitationPosition {
  readonly block: number;
  readonly end: number;
  readonly mask: bigint;
  readonly start: number;
}

interface ScopedQuote {
  readonly locations: readonly CitationLines[];
  readonly text: string;
}

function quoteChoices(
  blocks: readonly NormativeBlock[],
  quote: ScopedQuote,
  keywords: readonly (readonly CitationPosition[])[]
): readonly bigint[] {
  const fragments = clauseFragments(quote.text).map((fragment, index) => {
    const location = quote.locations[index];
    if (!location) {
      return [];
    }
    return blocks.flatMap(({ lines, text }, block) => {
      if (!lines.some(({ line }) => line === location.first)) {
        return [];
      }
      const lineAt = (offset: number) => lines.findLast((line) => line.offset <= offset)?.line;
      return occurrences(text, fragment).flatMap((start) => {
        const end = start + fragment.length;
        if (lineAt(start) !== location.first || lineAt(end - 1) !== location.last) {
          return [];
        }
        const mask = (keywords[block] ?? []).reduce(
          (covered, keyword) => (start <= keyword.start && keyword.end <= end ? covered | keyword.mask : covered),
          0n
        );
        return [{ block, start, end, mask }];
      });
    });
  });
  const [first = [], ...rest] = fragments;
  let placements = first;
  for (const candidates of rest) {
    const next: CitationPosition[] = [];
    for (const candidate of candidates) {
      const masks = new Set<bigint>();
      for (const previous of placements) {
        if (
          previous.block < candidate.block ||
          (previous.block === candidate.block && previous.end <= candidate.start)
        ) {
          masks.add(previous.mask | candidate.mask);
        }
      }
      for (const mask of masks) {
        next.push({ ...candidate, mask });
      }
    }
    placements = next;
  }
  return [...new Set(placements.map(({ mask }) => mask))].filter((mask) => mask !== 0n);
}

/** Augmenting-path matching lets each single-keyword citation pick one occurrence,
 * without enumerating the permutations of indistinguishable matches. */
function matchSingles(choices: readonly (readonly bigint[])[], fixed: bigint): bigint {
  const assigned = new Map<bigint, readonly bigint[]>();
  function assign(options: readonly bigint[], visited: Set<bigint>): boolean {
    for (const option of options) {
      if ((option & fixed) !== 0n || visited.has(option)) {
        continue;
      }
      visited.add(option);
      const prior = assigned.get(option);
      if (prior === undefined || assign(prior, visited)) {
        assigned.set(option, options);
        return true;
      }
    }
    return false;
  }
  for (const options of choices) {
    assign(options, new Set());
  }
  return [...assigned.keys()].reduce((mask, bit) => mask | bit, fixed);
}

function popcount(mask: bigint): number {
  let count = 0;
  let remaining = mask;
  while (remaining !== 0n) {
    remaining &= remaining - 1n;
    count += 1;
  }
  return count;
}

interface ChoiceGroup {
  readonly choices: readonly (readonly bigint[])[];
  readonly reachable: bigint;
}

/** Independent groups cannot compete for a keyword. Keep their searches separate. */
function choiceGroups(choices: readonly (readonly bigint[])[]): readonly ChoiceGroup[] {
  let groups: ChoiceGroup[] = [];
  for (const options of choices) {
    const reachable = options.reduce((mask, option) => mask | option, 0n);
    if (reachable === 0n) {
      continue;
    }
    const merged: (readonly bigint[])[] = [options];
    let all = reachable;
    groups = groups.filter((group) => {
      if ((group.reachable & reachable) === 0n) {
        return true;
      }
      all |= group.reachable;
      merged.push(...group.choices);
      return false;
    });
    groups.push({ choices: merged, reachable: all });
  }
  return groups;
}

/** Branch on competing multi-keyword positions and leave single-keyword choices
 * to matching. Memoize equal intermediate sets reached by different choices. */
function bestGroupCoverage({ choices, reachable }: ChoiceGroup): bigint {
  const singles = choices.filter((options) => options.every((mask) => (mask & (mask - 1n)) === 0n));
  const mixed = choices.filter((options) => options.some((mask) => (mask & (mask - 1n)) !== 0n));
  let best = matchSingles(singles, 0n);
  let bestCount = popcount(best);
  const seen = mixed.map(() => new Set<bigint>());
  function visit(index: number, covered: bigint): void {
    if (best === reachable || seen[index]?.has(covered)) {
      return;
    }
    seen[index]?.add(covered);
    const options = mixed[index];
    if (options) {
      for (const mask of options) {
        visit(index + 1, covered | mask);
      }
      return;
    }
    const candidate = matchSingles(singles, covered);
    const count = popcount(candidate);
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  visit(0, 0n);
  return best;
}

function bestCoverage(choices: readonly (readonly bigint[])[]): bigint {
  let fixed = 0n;
  for (const options of choices) {
    if (options.length === 1) {
      fixed |= options[0] ?? 0n;
    }
  }
  const unresolved = choices
    .filter((options) => options.length > 1)
    .map((options) => [...new Set(options.map((mask) => mask & ~fixed))].filter((mask) => mask !== 0n));
  return choiceGroups(unresolved).reduce((mask, group) => mask | bestGroupCoverage(group), fixed);
}

/** One clause may cite one ordered realization of its fragments. Each keyword
 * must be covered by a citation at its actual position in the section. */
export function uncitedSentences(
  blocks: readonly NormativeBlock[],
  quotes: readonly ScopedQuote[],
  family: KeywordFamily,
  excluded: (sentence: SpecSentence) => boolean
): readonly SpecSentence[] {
  let next = 0n;
  const sentenceMasks: { readonly sentence: SpecSentence; readonly mask: bigint }[] = [];
  const keywords = blocks.map(({ sentences }, block) =>
    sentences.flatMap(({ sentence, offset }) => {
      if (excluded(sentence)) {
        return [];
      }
      const positions = keywordSpans(sentence.text, family).map(([start, end]) => {
        const mask = 1n << next;
        next += 1n;
        return { block, start: offset + start, end: offset + end, mask };
      });
      if (positions.length > 0) {
        sentenceMasks.push({ sentence, mask: positions.reduce((mask, position) => mask | position.mask, 0n) });
      }
      return positions;
    })
  );
  const covered = bestCoverage(quotes.map((quote) => quoteChoices(blocks, quote, keywords)));
  return sentenceMasks.filter(({ mask }) => (mask & covered) !== mask).map(({ sentence }) => sentence);
}
