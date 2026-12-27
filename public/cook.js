// Finds the times in a recipe step, such as "simmer for 8 to 10 minutes", so each can be a timer.
{
  const F = { '½': .5, '¼': .25, '¾': .75, '⅓': 1 / 3, '⅔': 2 / 3 }, NUM = '\\d+\\s+\\d+/\\d+|\\d+/\\d+|\\d+\\s*[½¼¾⅓⅔]|[½¼¾⅓⅔]|\\d+(?:\\.\\d+)?', UNIT = '(hours?|hrs?|minutes?|mins?|seconds?|secs?)\\b';
  const val = s => { const f = s.match(/[½¼¾⅓⅔]/); if (f) return (parseInt(s) || 0) + F[f[0]]; return s.trim().split(/\s+/).reduce((t, p) => { const [a, b] = p.split('/'); return t + (b ? a / b : +a); }, 0); };
  const per = u => /^h/i.test(u) ? 3600 : /^m/i.test(u) ? 60 : 1;
  const RE = new RegExp(`(?:(${NUM})(?:\\s*(?:-|–|—|to|or)\\s*(${NUM}))?[\\s-]*${UNIT}(?:\\s*(?:and\\s*)?(${NUM})\\s*(minutes?|mins?)\\b)?|\\b(half an hour|an hour and a half|an hour)\\b)`, 'gi');
  globalThis.clockText = s => { s = Math.max(0, Math.ceil(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), p = n => String(n).padStart(2, '0'); return h ? `${h}:${p(m)}:${p(s % 60)}` : `${m}:${p(s % 60)}`; };
  globalThis.findTimes = step => {
    const out = [];
    for (const m of String(step).matchAll(RE)) {
      // "8 to 10 minutes" rings at 8, when it's time to start checking.
      const secs = Math.round(m[6] ? { 'half an hour': 1800, 'an hour': 3600, 'an hour and a half': 5400 }[m[6].toLowerCase()] : val(m[1]) * per(m[3]) + (m[4] ? val(m[4]) * 60 : 0));
      if (secs >= 5 && secs <= 86400 && !out.some(x => x.secs === secs)) out.push({ secs, text: m[0].replace(/\s+/g, ' ').trim() });
    }
    return out.slice(0, 4);
  };
  // Which ingredients a step uses, going by the main word of each one.
  const one = w => w.replace(/(?<=[a-z]{2})ies$/, 'y').replace(/(?<=(?:sh|ch|x|ss|o))es$/, '').replace(/(?<=[a-z]{2}[^s])s$/, '');
  globalThis.usedIn = (step, lines) => { const has = new Set(String(step).toLowerCase().split(/[^a-zé]+/).map(one)); return lines.filter(l => !/:\s*$/.test(l)).filter(l => { const w = splitIng(l)[1].toLowerCase().replace(/\([^)]*\)/g, ' ').split(/,|\bfor\b|\bto taste\b/)[0].split(/[^a-zé]+/).filter(x => x.length > 2 && !/^(fresh|large|small|medium|and|or|the|chopped|minced|diced|sliced|cloves?|halves|pieces|optional)$/.test(x)); return w.length && has.has(one(w.at(-1))); }); };
}
