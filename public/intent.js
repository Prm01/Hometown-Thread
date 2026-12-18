/* Shared by the browser and the Node server: turns a plain-language query
   ("black shirt size M under 1500") into structured search filters. */
(function (root) {
  const TYPES = { tshirt: /\b(t-?shirts?|tees?)\b/, shirt: /\bshirts?\b/, kurta: /\b(kurtas?|kurtis?|kurta pyjama)\b/, saree: /\b(sarees?|saris?)\b/, lehenga: /\b(lehengas?|lehnga|ghagra)\b/, sherwani: /\bsherwanis?\b/, jeans: /\b(jeans|denims?)\b/, dress: /\b(dress(es)?|anarkali|gown|suit)\b/, frock: /\bfrocks?\b/ };
  const FAMS = { black: /\bblack\b/, white: /\b(white|ivory|cream|off-white)\b/, blue: /\b(blue|navy|sky)\b/, red: /\b(red|maroon|wine)\b/, pink: /\b(pink|blush|rose|peach)\b/, yellow: /\b(yellow|mustard|gold|golden|haldi)\b/, green: /\b(green|teal|olive)\b/ };
  const TN = { shirt: 'Shirt', tshirt: 'T-shirt', kurta: 'Kurta', saree: 'Saree', lehenga: 'Lehenga', sherwani: 'Sherwani', jeans: 'Jeans', dress: 'Dress / suit', frock: 'Frock' };
  const STOP = ['for', 'the', 'and', 'near', 'nearby', 'show', 'find', 'want', 'need', 'looking', 'some', 'with', 'size', 'under', 'something', 'please', 'any', 'store', 'stores', 'shop', 'me', 'in', 'a', 'to', 'my', 'have', 'you', 'do', 'is', 'it', 'of', 'on', 'day', 'wear'];
  const inr = n => '₹' + Math.round(n).toLocaleString('en-IN');

  function parseQ(q) {
    let t = ' ' + String(q || '').toLowerCase() + ' ';
    const r = { types: [], fam: null, size: null, max: null, cats: [], occ: null, words: [] };
    for (const k in TYPES) if (TYPES[k].test(t)) { r.types.push(k); t = t.replace(TYPES[k], ' '); }
    for (const k in FAMS) if (FAMS[k].test(t)) { r.fam = k; t = t.replace(FAMS[k], ' '); }
    let m = t.match(/\bsize\s*(xxl|xl|xs|s|m|l|\d{2})\b/) || t.match(/\b(xxl|xl)\b/);
    if (m) { r.size = m[1].toUpperCase(); t = t.replace(m[0], ' '); }
    m = t.match(/\b(small|medium|large)\b/);
    if (!r.size && m) { r.size = { small: 'S', medium: 'M', large: 'L' }[m[1]]; t = t.replace(m[0], ' '); }
    m = t.match(/(?:under|below|less than|upto|up to|within|max|<)\s*(?:rs\.?|₹|inr)?\s*([\d,]+)\s*(k)?/);
    if (m) { r.max = +m[1].replace(/,/g, '') * (m[2] ? 1000 : 1); t = t.replace(m[0], ' '); }
    if (/\b(wedding|shaadi|sangeet|festive|festival|diwali|puja|haldi|mehendi|reception)\b/.test(t)) { r.occ = 'wedding'; r.cats.push('ethnic'); }
    else if (/\b(office|formal|interview|meeting|work)\b/.test(t)) { r.occ = 'office'; if (!r.types.length) r.types.push('shirt'); }
    else if (/\bparty\b/.test(t)) { r.occ = 'party'; if (!r.types.length) r.types.push('dress', 'lehenga', 'frock', 'shirt'); }
    else if (/\b(college|casual|daily)\b/.test(t)) { r.occ = 'casual'; if (!r.types.length) r.types.push('tshirt', 'jeans', 'shirt', 'kurta'); }
    if (/\b(kids?|child|children|son|daughter|baby|girls?|boys?)\b/.test(t)) r.cats.push('kids');
    else if (/\b(women|womens|ladies|her|wife|mom|mother|sister)\b/.test(t)) r.cats.push('women');
    else if (/\b(men|mens|man|him|husband|dad|father|brother|groom)\b/.test(t)) r.cats.push('men');
    r.words = t.replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.includes(w));
    return r;
  }

  function matches(p, r, opt, storeName) {
    opt = opt || {};
    const any = r.types.length || r.fam || r.cats.length || r.max || r.size;
    if (r.types.length && !r.types.includes(p.type)) return false;
    if (r.fam && p.fam !== r.fam) return false;
    if (r.cats.length && !r.cats.every(c => p.cats.includes(c))) return false;
    if (r.max && p.price > r.max) return false;
    if (r.size && !opt.ignoreSize && !(p.stock[r.size] > 0)) return false;
    if (!any && r.words.length) {
      const h = (p.name + ' ' + (storeName || '') + ' ' + p.fam + ' ' + p.cats.join(' ') + ' ' + p.type).toLowerCase();
      return r.words.some(w => h.includes(w) || h.includes(w.replace(/s$/, '')));
    }
    return true;
  }

  function intentChips(r) {
    const c = [];
    if (r.fam) c.push(r.fam[0].toUpperCase() + r.fam.slice(1));
    r.types.slice(0, 2).forEach(t => c.push(TN[t]));
    if (r.size) c.push('Size ' + r.size);
    if (r.max) c.push('Under ' + inr(r.max));
    if (r.occ) c.push({ wedding: 'Festive / wedding', office: 'Office wear', party: 'Party', casual: 'Casual' }[r.occ]);
    r.cats.filter(x => x !== 'ethnic' || !r.occ).forEach(x => c.push(x[0].toUpperCase() + x.slice(1)));
    return c;
  }

  /* colour family from a hex colour, used when a store adds a product */
  function famOf(hex) {
    const n = parseInt(String(hex).slice(1), 16), r = n >> 16, g = n >> 8 & 255, b = n & 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    return mx < 60 ? 'black' : mn > 200 ? 'white' : r >= g && r >= b ? (g > 140 && b > 140 ? 'pink' : g > r * 0.7 ? 'yellow' : 'red') : g >= b ? 'green' : 'blue';
  }

  const api = { TYPES, FAMS, TN, parseQ, matches, intentChips, famOf, inr };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Intent = api;
})(this);
