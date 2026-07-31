/**
 * Intra-line word diff.
 *
 * A line-level diff says "this line changed"; on a long line that leaves you
 * hunting for the actual edit. Pairing each deletion with its matching addition
 * and highlighting only the differing tokens is what makes a one-character
 * change in a long expression visible at a glance.
 */

export interface Segment {
  kind: "same" | "removed" | "added";
  text: string;
}

/** Split on whitespace and punctuation boundaries so tokens align on real words. */
function tokenize(line: string): string[] {
  return line.match(/[A-Za-z0-9_$]+|\s+|[^A-Za-z0-9_$\s]/g) ?? [];
}

/** Longest common subsequence table over tokens. Lines are short, so O(n·m) is fine. */
function lcsLengths(a: string[], b: string[]): number[][] {
  const table: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  return table;
}

/** Above this token count the pairing is not worth the work, and the DP gets slow. */
const MAX_TOKENS = 400;

export interface WordDiff {
  removed: Segment[];
  added: Segment[];
}

export function wordDiff(before: string, after: string): WordDiff {
  const a = tokenize(before);
  const b = tokenize(after);

  if (a.length > MAX_TOKENS || b.length > MAX_TOKENS) {
    return { removed: [{ kind: "removed", text: before }], added: [{ kind: "added", text: after }] };
  }

  const table = lcsLengths(a, b);
  const removed: Segment[] = [];
  const added: Segment[] = [];

  const push = (list: Segment[], kind: Segment["kind"], text: string): void => {
    const last = list[list.length - 1];
    if (last && last.kind === kind) last.text += text;
    else list.push({ kind, text });
  };

  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push(removed, "same", a[i]!);
      push(added, "same", b[j]!);
      i++;
      j++;
    } else if (table[i + 1]![j]! >= table[i]![j + 1]!) {
      push(removed, "removed", a[i]!);
      i++;
    } else {
      push(added, "added", b[j]!);
      j++;
    }
  }
  while (i < a.length) push(removed, "removed", a[i++]!);
  while (j < b.length) push(added, "added", b[j++]!);

  return { removed, added };
}

/**
 * Pair deletions with additions inside a hunk so word-level highlighting has
 * something to compare. Only balanced runs are paired: when a run replaces two
 * lines with five, matching them up positionally invents changes that are not
 * there, so those are left as plain line changes.
 */
export function pairChangedLines<T extends { kind: string }>(
  lines: T[],
): Map<number, number> {
  const pairs = new Map<number, number>();
  let index = 0;
  while (index < lines.length) {
    if (lines[index]?.kind !== "del") {
      index++;
      continue;
    }
    let deletions = index;
    while (lines[deletions]?.kind === "del") deletions++;
    let additions = deletions;
    while (lines[additions]?.kind === "add") additions++;

    const deleteCount = deletions - index;
    const addCount = additions - deletions;
    if (deleteCount === addCount) {
      for (let offset = 0; offset < deleteCount; offset++) {
        pairs.set(index + offset, deletions + offset);
      }
    }
    index = additions > index ? additions : index + 1;
  }
  return pairs;
}
