/** Typo-tolerant login search. A campus has a few thousand logins: one pass is instant. */

export const normalize = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Edits to turn `a` into the closest prefix of `b` (a swap of neighbours is one), capped at `max + 1`. */
function prefixDistance(a: string, b: string, max: number): number {
  let before: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      let cost = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, before[j - 2]! + 1);
      next.push(cost);
    }
    if (Math.min(...next) > max) return max + 1;
    before = row;
    row = next;
  }
  return Math.min(...row);
}

/** Matching logins, best first: exact, prefix, substring, then with typos. */
export function search(query: string, logins: readonly string[]): string[] {
  const q = normalize(query);
  if (!q) return [...logins];
  const typos = q.length < 3 ? 0 : q.length < 6 ? 1 : 2;
  const found: [number, string][] = [];
  for (const login of logins) {
    let score: number;
    const at = login.indexOf(q);
    if (login === q) score = 0;
    else if (at === 0) score = 1;
    else if (at > 0) score = 2;
    else {
      const distance = typos ? prefixDistance(q, login, typos) : 1;
      if (distance > typos) continue;
      score = 2 + distance;
    }
    found.push([score, login]);
  }
  return found.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1])).map((f) => f[1]);
}
