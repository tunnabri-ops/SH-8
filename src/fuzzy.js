'use strict';

// Small subsequence fuzzy scorer for the command-palette style search:
// "wb1" should find "web-1", exact and prefix matches rank first.

function score(query, target) {
  const q = String(query).toLowerCase();
  const t = String(target).toLowerCase();
  if (!q) return 0;
  if (t === q) return 1000;
  if (t.startsWith(q)) return 800 - (t.length - q.length);
  const idx = t.indexOf(q);
  if (idx >= 0) return 600 - idx;
  let qi = 0;
  let points = 0;
  let streak = 0;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      qi++;
      streak++;
      points += 10 + streak * 2;
      if (ti === 0 || '-_/. '.includes(t[ti - 1])) points += 15;
    } else {
      streak = 0;
    }
  }
  return qi === q.length ? points : -1;
}

function search(items, query, fields) {
  if (!query) return items.slice();
  return items
    .map((item) => {
      let best = -1;
      for (const field of fields) {
        const value = item[field];
        const values = Array.isArray(value) ? value : [value];
        for (const v of values) {
          if (v == null) continue;
          best = Math.max(best, score(query, v));
        }
      }
      return { item, best };
    })
    .filter((r) => r.best >= 0)
    .sort((a, b) => b.best - a.best)
    .map((r) => r.item);
}

module.exports = { score, search };
