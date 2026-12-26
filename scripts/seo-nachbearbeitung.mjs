// SEO-Nachbearbeitung der fertigen HTML-Seiten (Auftrag 44957b-B4a, 26.12.2026).
// Wird von scripts/build.mjs in schreibe() aufgerufen und kann mit `node scripts/seo-nachbearbeitung.mjs` auf die
// bereits gebaute Ausgabe angewendet werden. Idempotent.
//  1. Title hoechstens 60 Zeichen: Suffix entfaellt, wenn er den Title ueber 60 bringt; ist der Title auch ohne Suffix
//     zu lang oder endet auf «…», wird an der Wortgrenze ohne «…» gekuerzt.
//  2. Description ueber 160 Zeichen oder mit «…» am Ende: auf hoechstens 155 kuerzen, zuerst am Satzende, sonst an der
//     Wortgrenze ohne Fuellwort am Ende (3erreview 26.12.2026).
//  3. Indexierbare Seiten mit Description bekommen <meta name="robots" content="max-snippet:-1, max-image-preview:large, max-video-preview:-1">.
export const SEO_CFG = { suffixe: [' | Flow Dojo, powerautomate.ninja', ' | Flow Dojo'], technikPraefix: '', technikPfad: /^(?:(?:en|fr|it)\/)?techniken\/[^/]+\/index\.html$/ };
const ROBOTS = '<meta name="robots" content="max-snippet:-1, max-image-preview:large, max-video-preview:-1">';
const dec = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&nbsp;/g, '\u00a0').replace(/&amp;/g, '&');
const enc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FUELL = new Set('a an the and or of for to in on at by with from via as is are your you only after und oder für mit von zu im am auf aus bei ohne über der die das den dem des ein eine einen einem einer dein deine nur et ou de du des le la les un une pour avec sur dans en au aux sous forme e o di del della il lo gli un una per con su nel nella al ai'.split(' '));
function wortgrenze(s, max) {
  s = s.replace(/…$/, '').trimEnd();
  if (s.length <= max) return s;
  const chars = Array.from(s);
  let c = chars.slice(0, max).join('');
  const satz = Math.max(c.lastIndexOf('. '), c.lastIndexOf('! '), c.lastIndexOf('? '));
  if (satz >= max * 0.6) return c.slice(0, satz + 1);
  if (!/\s/.test(chars[max] || ' ')) c = c.replace(/\s+\S*$/, '');
  for (let i = 0; i < 3; i++) {
    c = c.replace(/[\s,;:(–-]+$/, '');
    const w = c.split(/\s+/);
    if (w.length > 3 && FUELL.has(w[w.length - 1].toLowerCase())) c = w.slice(0, -1).join(' ');
  }
  return c.replace(/[\s,;:(–-]+$/, '');
}
function ersetzeMeta(html, attr, alt, neu) {
  return html.split(`${attr}="${enc(alt)}">`).join(`${attr}="${enc(neu)}">`);
}
export function seoNachbearbeitung(html, rel = '') {
  rel = rel.replace(/\\/g, '/');
  const noindex = /<meta name="robots" content="[^"]*noindex/.test(html);
  // 1. Title
  const tm = html.match(/<title>([^<]*)<\/title>/);
  if (tm) {
    const alt = dec(tm[1]);
    let neu = alt;
    const suffix = SEO_CFG.suffixe.find((x) => neu.endsWith(x)) || '';
    const basis = suffix ? neu.slice(0, -suffix.length) : neu;
    let mitPraefix = false;
    if (SEO_CFG.technikPraefix && SEO_CFG.technikPfad.test(rel) && !noindex && !basis.startsWith(SEO_CFG.technikPraefix)) {
      const b = SEO_CFG.technikPraefix + basis;
      neu = suffix && b.length + suffix.length <= 60 ? b + suffix : b;
      mitPraefix = true;
    } else if (suffix && neu.length > 60) neu = basis;
    if (neu.length > 60 || neu.endsWith('…')) neu = wortgrenze(neu, 60);
    if (neu !== alt) {
      html = html.replace(tm[0], `<title>${enc(neu)}</title>`);
      if (!mitPraefix) for (const a of ['<meta property="og:title" content', '<meta name="twitter:title" content']) html = ersetzeMeta(html, a, alt, neu);
    }
  }
  // 2. Description
  const dm = html.match(/<meta name="description" content="([^"]*)">/);
  if (dm) {
    const alt = dec(dm[1]);
    if (alt.length > 160 || alt.endsWith('…')) {
      const neu = wortgrenze(alt, 155);
      html = html.replace(dm[0], `<meta name="description" content="${enc(neu)}">`);
      for (const a of ['<meta property="og:description" content', '<meta name="twitter:description" content']) html = ersetzeMeta(html, a, alt, neu);
    }
    // 3. Robots
    if (!/<meta name="robots"/.test(html) && !/http-equiv="refresh"/.test(html)) html = html.replace(/(<meta name="description" content="[^"]*">)/, `$1\n${ROBOTS}`);
  }
  return html;
}
// Lauf ueber die gebaute Ausgabe: node scripts/seo-nachbearbeitung.mjs [--pruefen]
import { fileURLToPath } from 'node:url';
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const fs = await import('node:fs'), path = await import('node:path');
  const wurzel = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const nurPruefen = process.argv.includes('--pruefen');
  let n = 0;
  const lauf = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (['.git', 'node_modules', 'scripts', 'data', 'templates', '_site'].includes(e.name) && d === wurzel) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== '.git') lauf(p); } else if (e.name.endsWith('.html')) {
      const h = fs.readFileSync(p, 'utf8'), a = seoNachbearbeitung(h, path.relative(wurzel, p));
      if (a !== h) { n++; if (!nurPruefen) fs.writeFileSync(p, a); }
    } } };
  lauf(wurzel);
  console.log(`${nurPruefen ? 'Zu ändern' : 'Geändert'}: ${n} Seiten`);
}
