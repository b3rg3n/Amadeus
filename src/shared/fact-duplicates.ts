type Fact = { key: string; value: string };
const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

export function similarFacts<T extends Fact>(rows: T[]) {
  const facts = rows.filter(r => r.key.trim() && r.value.trim()).map(row => {
    const name = normalize(row.key);
    return { row, name, value: normalize(row.value), words: new Set(name.match(/[\p{L}\p{N}]+/gu)) };
  });
  const pairs: [T, T][] = [];
  for (let i = 0; i < facts.length; i++) {
    const a = facts[i];
    for (let j = i + 1; j < facts.length; j++) {
      const b = facts[j];
      let common = 0;
      for (const word of a.words) if (b.words.has(word)) common++;
      if (a.name === b.name || (a.value.length >= 12 && a.value === b.value) ||
        (common >= 2 && 2 * common >= 0.8 * (a.words.size + b.words.size))) {
        pairs.push([a.row, b.row]);
        if (pairs.length === 20) return pairs;
      }
    }
  }
  return pairs;
}

export function combinedValue(a: Fact, b: Fact) {
  return a.value === b.value ? a.value : `${a.value}\n${b.value}`;
}
