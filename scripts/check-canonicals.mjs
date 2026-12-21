// Prueft nach dem Build alle HTML-Dateien im Ausgabeordner auf Canonical, Robots und hreflang.
// Regeln (GSC 21.12.2026: Seiten als «Duplikat, Google hat die Startseite gewaehlt»):
// - Jede indexierbare Seite hat genau EINEN <link rel="canonical"> im <head>, und er zeigt auf sich selbst.
// - hreflang-Links einer indexierbaren Seite zeigen auf Sprachvarianten, nie auf eine fremde Seite derselben Sprache;
//   der hreflang-Eintrag der Seite selbst zeigt auf sie selbst.
// - Weiterleitungsseiten (meta refresh) sind noindex.
// - Noindex-Seiten ohne Weiterleitung haben, wenn ueberhaupt, einen Canonical auf sich selbst.
// - Jede URL in sitemap.xml ist eine indexierbare Seite mit Canonical auf sich selbst.
// Aufruf: node scripts/check-canonicals.mjs [Ausgabeordner, im Repo-Wurzelordner: .] [--warn]
//   --warn: Fehler werden nur als Warnung gemeldet (Exit-Code 0). Umgebungsvariable CANONICAL_CHECK=warn wirkt gleich.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith('--')) ?? 'out';
const WARN_ONLY = args.includes('--warn') || process.env.CANONICAL_CHECK === 'warn';
const SITE = 'https://powerautomate.ninja';
const SKIP_DIRS = new Set(['_next', 'assets', 'content', 'media', 'node_modules', 'data', 'scripts', 'templates', '_recherche', '_site', '.git', '.github']);

const errors = [];
const warnings = [];
let indexable = 0;
let stubs = 0;
let noindex = 0;
const selfCanonicalPages = new Set();
const pageHreflang = [];

function walk(dir, files = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(full, files);
    } else if (name.endsWith('.html')) {
      files.push(full);
    }
  }
  return files;
}

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? (m[2] ?? m[3] ?? m[4] ?? '') : null;
}

function tags(html, re) {
  return [...html.matchAll(re)].map((m) => ({ tag: m[0], index: m.index }));
}

// Vergleichsform: Host ohne www, ohne index.html, ohne .html, ohne Schlusstrich (ausser Startseite).
function norm(u) {
  if (!u) return u;
  let x = u.trim().replace(/^http:\/\//i, 'https://').replace(/^https:\/\/www\./i, 'https://');
  x = x.replace(/[?#].*$/, '').replace(/\/index\.html$/i, '/').replace(/\.html$/i, '');
  const root = x.match(/^(https:\/\/[^/]+)\/?$/);
  if (root) return `${root[1]}/`;
  return x.replace(/\/+$/, '');
}

function urlFor(file) {
  const rel = relative(OUT, file).split(sep).join('/');
  if (rel === 'index.html') return `${SITE}/`;
  if (rel.endsWith('/index.html')) return `${SITE}/${rel.slice(0, -'/index.html'.length)}/`;
  return `${SITE}/${rel.slice(0, -'.html'.length)}`;
}

for (const file of walk(OUT)) {
  const rel = relative(OUT, file).split(sep).join('/');
  if (rel === '404.html' || /^[a-f0-9]{20,}\.html$/.test(rel) || /^google[a-z0-9]+\.html$/.test(rel)) continue;
  const html = readFileSync(file, 'utf8');
  const headEnd = html.search(/<\/head>/i);
  const url = urlFor(file);
  const linkTags = tags(html, /<link\b[^>]*>/gi);
  const canon = linkTags.filter((t) => /^canonical$/i.test(attr(t.tag, 'rel') ?? ''));
  const hreflang = linkTags.filter((t) => attr(t.tag, 'hreflang') !== null);
  const metas = tags(html, /<meta\b[^>]*>/gi);
  const robots = metas.filter((t) => /^(robots|googlebot)$/i.test(attr(t.tag, 'name') ?? '')).map((t) => attr(t.tag, 'content') ?? '');
  const refresh = metas.some((t) => /^refresh$/i.test(attr(t.tag, 'http-equiv') ?? ''));
  const isNoindex = robots.some((c) => /noindex/i.test(c));
  const inHead = (t) => headEnd === -1 || t.index < headEnd;
  const canonHrefs = canon.map((t) => attr(t.tag, 'href'));

  if (refresh) {
    stubs++;
    if (!isNoindex) errors.push(`${rel}: Weiterleitung ohne noindex`);
    if (canon.length > 1) errors.push(`${rel}: Weiterleitung mit ${canon.length} Canonicals`);
    continue;
  }

  if (isNoindex) {
    noindex++;
    if (canon.length > 1) errors.push(`${rel}: noindex-Seite mit ${canon.length} Canonicals`);
    if (canon.length === 1 && norm(canonHrefs[0]) !== norm(url)) {
      warnings.push(`${rel}: noindex-Seite, Canonical ${canonHrefs[0]} statt ${url}`);
    }
    continue;
  }

  indexable++;
  if (canon.length === 0) {
    errors.push(`${rel}: indexierbar, aber kein Canonical (Google waehlt selbst, oft die Startseite)`);
    continue;
  }
  if (canon.length > 1) errors.push(`${rel}: ${canon.length} Canonicals: ${canonHrefs.join(', ')}`);
  for (const t of canon) if (!inHead(t)) errors.push(`${rel}: Canonical steht im <body> (Google ignoriert ihn)`);
  const c0 = canonHrefs[0];
  if (norm(c0) !== norm(url)) {
    if (process.platform === 'win32' && norm(c0)?.toLowerCase() === norm(url).toLowerCase()) {
      // Windows: Datei einer Seite mit anderer Gross-/Kleinschreibung hat diese hier ueberschrieben.
      warnings.push(`${rel}: Canonical ${c0} unterscheidet sich nur in Gross-/Kleinschreibung (nur Windows, auf Linux-CI pruefen)`);
    } else {
      errors.push(`${rel}: Canonical ${c0} statt ${url}`);
    }
  } else if (canon.length === 1 && inHead(canon[0])) {
    selfCanonicalPages.add(norm(url));
    if (c0 !== url && norm(url) !== norm(`${SITE}/`)) warnings.push(`${rel}: Canonical ${c0} weicht nur in Schreibweise (www/Schlusstrich/.html) von ${url} ab`);
  }
  // hreflang: jede Sprachvariante muss auf eine Seite zeigen, die selbst indexierbar ist (spaeter geprueft);
  // der Eintrag, der auf die eigene Seite zeigt, ist erlaubt. x-default darf auf die Startseite zeigen.
  for (const t of hreflang) {
    if (!inHead(t)) errors.push(`${rel}: hreflang im <body>`);
  }
  pageHreflang.push({ rel, url, hrefs: hreflang.map((t) => ({ lang: attr(t.tag, 'hreflang'), href: attr(t.tag, 'href') })) });
}

// hreflang-Ziele muessen indexierbare Seiten mit Self-Canonical sein, und die Seite muss sich selbst nennen.
function checkHreflang() {
  for (const p of pageHreflang) {
    if (p.hrefs.length === 0) continue;
    const targets = p.hrefs.filter((h) => h.lang?.toLowerCase() !== 'x-default');
    if (!targets.some((h) => norm(h.href) === norm(p.url))) {
      errors.push(`${p.rel}: hreflang enthaelt die Seite selbst nicht (${targets.map((h) => `${h.lang}=${h.href}`).join(', ')})`);
    }
    for (const h of targets) {
      if (!selfCanonicalPages.has(norm(h.href))) errors.push(`${p.rel}: hreflang ${h.lang} zeigt auf ${h.href}, das ist keine indexierbare Seite mit Self-Canonical`);
    }
  }
}

// true, wenn die Datei zur URL nur mit anderer Gross-/Kleinschreibung auf der Platte liegt.
function caseCollision(loc) {
  const parts = new URL(loc).pathname.split('/').filter(Boolean);
  const name = `${parts.pop()}.html`;
  const dir = join(OUT, ...parts);
  if (!existsSync(dir)) return false;
  const names = readdirSync(dir);
  return !names.includes(name) && names.some((n) => n.toLowerCase() === name.toLowerCase());
}

const sitemapFile = join(OUT, 'sitemap.xml');
let sitemapCount = 0;
if (existsSync(sitemapFile)) {
  const locs = [...readFileSync(sitemapFile, 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
  sitemapCount = locs.length;
  const lower = new Map([...selfCanonicalPages].map((u) => [u.toLowerCase(), u]));
  for (const loc of locs) {
    if (selfCanonicalPages.has(norm(loc))) continue;
    if (process.platform === 'win32' && !lower.has(norm(loc).toLowerCase()) && caseCollision(loc)) {
      warnings.push(`sitemap.xml: ${loc} lokal von einer Datei mit anderer Gross-/Kleinschreibung ueberschrieben (nur Windows, auf Linux-CI pruefen)`);
      continue;
    }
    errors.push(`sitemap.xml: ${loc} ist keine indexierbare Seite mit Canonical auf sich selbst`);
  }
} else {
  warnings.push(`${OUT}/sitemap.xml fehlt`);
}

// hreflang erst nach der Seitenliste pruefen (Ziele muessen bekannt sein).
checkHreflang();

for (const w of warnings) console.warn(`WARNUNG ${w}`);
for (const e of errors) console[WARN_ONLY ? 'warn' : 'error'](`${WARN_ONLY ? 'WARNUNG(Fehler)' : 'FEHLER'} ${e}`);
console.log(`Canonical-Pruefung${WARN_ONLY ? ' (nur warnend)' : ''}: ${indexable} indexierbar (${selfCanonicalPages.size} ok), ${noindex} noindex, ${stubs} Weiterleitungen, ${sitemapCount} Sitemap-URLs, ${errors.length} Fehler, ${warnings.length} Warnungen`);
process.exit(errors.length && !WARN_ONLY ? 1 : 0);
