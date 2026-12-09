// Every panel rebuild re-reads the same action names, traits and descriptions, and normalizing them
// (slugs, HTML to text) was over a tenth of a rebuild. The normalizers are pure string -> string, so
// remember their results. The cache is bounded: past the limit it starts over rather than grow
// with every description a long session sees.
export function memoizeString(normalize, { limit = 20000 } = {}) {
  const cache = new Map();
  const memoized = (value) => {
    const key = String(value ?? "");
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const result = normalize(key);
    if (cache.size >= limit) cache.clear();
    cache.set(key, result);
    return result;
  };
  memoized.cacheSize = () => cache.size;
  return memoized;
}
