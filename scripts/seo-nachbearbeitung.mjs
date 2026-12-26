// SEO-Nachbearbeitung der fertigen HTML-Seiten (Auftrag 44957b-B4a, 26.12.2026).
// Wird von scripts/build.mjs in schreibe() aufgerufen und kann mit `node scripts/seo-nachbearbeitung.mjs` auf die
// bereits gebaute Ausgabe angewendet werden. Idempotent.
//  1. Title hoechstens 60 Zeichen: Suffix entfaellt, wenn er den Title ueber 60 bringt; ist der Title auch ohne Suffix
//     zu lang oder endet auf «…», wird an der Wortgrenze ohne «…» gekuerzt.
//  2. Description hoechstens 160 Zeichen: sonst an der Wortgrenze auf hoechstens 155 kuerzen, ohne «…».
//  3. Indexierbare Seiten mit Description bekommen <meta name="robots" content="max-snippet:-1, max-image-preview:large, max-video-preview:-1">.
export const SEO_CFG = { suffixe: [' | Flow Dojo, powerautomate.ninja', ' | Flow Dojo'], technikPraefix: '', technikPfad: /^(?:(?:en|fr|it)\/)?techniken\/[^/]+\/index\.html$/ };
const ROBOTS = '<meta name="robots" content="max-snippet:-1, max-image-preview:large, max-video-preview:-1">';
const dec = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const enc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function wortgrenze(s, max) {
  s = s.replace(/…$/, '').trimEnd();
  if (s.length <= max) return s;
  let c = s.slice(0, max);
  if (!/\s/.test(s[max])) c = c.replace(/\s+\S*$/, '');
  return c.replace(/[\s,;:]+$/, '');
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
    if (alt.length > 160) {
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
