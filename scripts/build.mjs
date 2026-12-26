#!/usr/bin/env node
/*
  Power Platform Dojo (Power Automate): Generator und Validierung. Node 18 oder neuer, keine Abhaengigkeiten.

  node scripts/build.mjs --testphase     Testphase: jede Seite noindex, kein Banner (Standard bis zum Livegang)
  node scripts/build.mjs --produktion    Livegang: Index-Regeln aus dem Bauplan, Sitemap nur indexierbare Seiten
  node scripts/build.mjs --pruefen       nur Validierung, schreibt nichts
  Zusatz: --datum=JJJJ-MM-TT             Build-Datum (Standard: heute, lokale Zeit)
          --tipp-quelle <pfad>           Ordner _posts des Tipp-Repos fuer die Pruefung der Ausdruecke
                                         (Standard: tipp_quelle aus site.config.json)

  Alle Seitenwerte stehen in site.config.json, alle Zahlen zu Limits in data/limits.json,
  alle Inhalte in data/techniken.json. Seitenrahmen in templates/partials, CSS-Quelle in templates/css.
*/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seoNachbearbeitung } from './seo-nachbearbeitung.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'site.config.json'), 'utf8'));
const BASE_URL = CFG.base_url;
const BASIS_PFAD = new URL(BASE_URL).pathname;
const KURZ_BASIS = BASE_URL.replace(/^https?:\/\//, '').replace(/\/$/, '');
const NAME = CFG.name;
const ZUSATZ = CFG.zusatz;
const TITEL_SUFFIX = 'Flow Dojo';
const GENERATOR = '<meta name="generator" content="Power Platform Dojo build">';

const ARGS = process.argv.slice(2);
const MODUS = ARGS.includes('--produktion') ? 'produktion' : ARGS.includes('--pruefen') ? 'pruefen' : 'testphase';
const TESTPHASE = MODUS !== 'produktion';
const DATUM = (ARGS.find(a => a.startsWith('--datum=')) || '').slice(8) || lokalesDatum(new Date());
const TIPP_QUELLE = path.resolve(ROOT, (() => { const i = ARGS.indexOf('--tipp-quelle'); return i > -1 ? ARGS[i + 1] : CFG.tipp_quelle; })());
const MIN_WOERTER_INDEX = 240; // nur noch Kennzahl im Build-Protokoll. Freigabe aller Inhalte durch Marcel 16.10.2026: im Livegang ist jede Seite indexierbar (ausser 404).

const fehlerListe = [], warnListe = [], geschrieben = [];
const fehler = (m) => { if (!fehlerListe.includes(m)) fehlerListe.push(m); };
const warnung = (m) => { if (!warnListe.includes(m)) warnListe.push(m); };

/* Sprachen: Deutsch unter /, Englisch unter /en/, jede weitere Sprache unter /<code>/. Alle Builder laufen je Sprache einmal,
   L ist die aktuelle Sprache. Pfade in den Buildern sind relativ zur Sprachwurzel.
   T('deutsch', 'english') waehlt den Text. Deutsch und Englisch stehen im Code, jede weitere Sprache kommt nur aus Daten:
   data/i18n/<code>.json mit meta, links, limits, ui (Schluessel = deutscher Text), js, guertel und techniken.
   Texte mit wechselnden Werten laufen ueber TF('… {name} …', '… {name} …', { name }), damit der Schluessel fest bleibt.
   Fehlt eine Uebersetzung, bricht der Build ab. --ui-fehlend=<datei> schreibt die fehlenden Schluessel (mit Englisch) als JSON. */
const I18N_DIR = path.join(ROOT, 'data/i18n');
const WEITERE = fs.existsSync(I18N_DIR) ? fs.readdirSync(I18N_DIR).filter(f => /^[a-z]{2}\.json$/.test(f)).map(f => f.slice(0, 2)).sort() : [];
const I18N = Object.fromEntries(WEITERE.map(c => [c, JSON.parse(fs.readFileSync(path.join(I18N_DIR, `${c}.json`), 'utf8'))]));
const SPRACHEN = ['de', 'en', ...WEITERE];
// Reihenfolge in der Sprachwahl wie powerplatformdojo.com: Landessprachen, dann Englisch
const SPRACHWAHL = ['de', ...WEITERE, 'en'];
const META = {
  de: { html: 'de-CH', og: 'de_CH', name: 'Deutsch', kurz: 'DE', wahl_label: 'Sprache' },
  en: { html: 'en', og: 'en_US', name: 'English', kurz: 'EN', wahl_label: 'Language' },
  ...Object.fromEntries(WEITERE.map(c => [c, I18N[c].meta || {}]))
};
let L = 'de';
const UI_FEHLT = {}, UI_GENUTZT = {};
function uebersetze(de, en) {
  (UI_GENUTZT[L] ||= new Set()).add(de);
  const v = ((I18N[L] || {}).ui || {})[de];
  if (typeof v === 'string' && v) return v;
  (UI_FEHLT[L] ||= {})[de] = en;
  return en;
}
const T = (de, en) => (L === 'de' ? de : L === 'en' ? en : uebersetze(de, en));
const TF = (de, en, werte) => T(de, en).replace(/\{(\w+)\}/g, (m, k) => (k in werte ? String(werte[k]) : m));
const pfxVon = (s) => (s === 'de' ? '' : `${s}/`);
const PFX = () => pfxVon(L);
const BL = () => BASE_URL + PFX();
const LANG_HTML = () => META[L].html;
// Sprachabhaengige Links: Deutsch und Englisch aus site.config.json, weitere Sprachen aus data/i18n/<code>.json (links)
const LINK = (schluessel, de, en) => (L === 'de' ? de : L === 'en' ? en : ((I18N[L] || {}).links || {})[schluessel] || en);
// Datum: Deutsch TT.MM.JJJJ, Englisch ISO, weitere Sprachen ausgeschrieben in der Landessprache (Intl)
const DATUM_ANZEIGE = (iso) => !iso ? '' : L === 'de' ? datumCH(iso) : L === 'en' ? iso
  : new Intl.DateTimeFormat(META[L].html, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso + 'T00:00:00Z'));
// Pruefregeln je Sprache (Wortgrenzen). Franzoesisch und Italienisch brauchen fuer denselben Inhalt mehr Woerter.
const REGELN = () => ({ antwort_max: 12, kurztext: [80, 150], ...((META[L] || {}).pruefregeln || {}) });

/* Hilfen */
function lokalesDatum(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function lies(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }
function gibtEs(rel) { return fs.existsSync(path.join(ROOT, rel)); }
function esc(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function istIso(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); }
function datumCH(iso) { if (!iso) return ''; const [y, m, d] = iso.split('-'); return `${d}.${m}.${y}`; }
function tageZwischen(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5); }
function woerter(s) { return String(s || '').trim().split(/\s+/).filter(Boolean).length; }
function schreibe(rel, inhalt) {
  if (MODUS === 'pruefen') return;
  if (/\.html$/.test(rel)) inhalt = seoNachbearbeitung(inhalt, rel);
  const ziel = path.join(ROOT, rel);
  fs.mkdirSync(path.dirname(ziel), { recursive: true });
  fs.writeFileSync(ziel, inhalt);
  geschrieben.push(rel.replace(/\\/g, '/'));
}
function praefix(rel) { const tiefe = rel.split('/').length - 1; return tiefe ? '../'.repeat(tiefe) : ''; }
function jsonLd(obj) { return `<script type="application/ld+json">\n${JSON.stringify(obj, null, 2).replace(/</g, '\\u003c')}\n</script>`; }
const utm = (stelle) => `utm_source=${encodeURIComponent(CFG.utm_source)}&utm_medium=${encodeURIComponent(CFG.utm_medium)}&utm_content=${encodeURIComponent(stelle)}`;
const mitUtm = (url, stelle) => `${url}${url.includes('?') ? '&' : '?'}${utm(stelle)}`;
const kursUrl = (stelle) => mitUtm(CFG.kurs_url, stelle);
// Verlinkung der Dojos und der Academy (Fusszeile, Ueber-Seite)
const ACADEMY_DOJO = () => `${CFG.academy_url}?utm_source=${encodeURIComponent(CFG.utm_source)}&utm_medium=${encodeURIComponent(CFG.utm_medium)}&utm_campaign=dojo&utm_content=footer`;
const COPILOT_DOJO = () => LINK('copilot_dojo', CFG.weitere_dojos.copilot, CFG.weitere_dojos.copilot_en);
const POWERPLATFORM_DOJO = () => LINK('powerplatform_dojo', CFG.powerplatform_dojo.de, CFG.powerplatform_dojo.en);
const POWERPLATFORM_LERNPFADE = () => LINK('lernpfade', CFG.powerplatform_dojo.lernpfade, CFG.powerplatform_dojo.lernpfade_en || CFG.powerplatform_dojo.lernpfade);
const POWERPLATFORM_MENTORING = () => LINK('mentoring', CFG.powerplatform_dojo.mentoring, CFG.powerplatform_dojo.mentoring_en || CFG.powerplatform_dojo.mentoring);
const SENSEI_HINWEIS = () => TF(
  'Gürtel geschafft? Gib dein Wissen weiter und werde Sensei im Dojo Mentoring: 3 Monate, gratis, 1:1. <a href="{mentoring}" rel="noopener">Zum Dojo Mentoring</a>.',
  'Belt earned? Pass it on and become a Sensei in Dojo Mentoring: 3 months, free, 1:1. <a href="{mentoring}" rel="noopener">Join Dojo Mentoring</a>.',
  { mentoring: esc(POWERPLATFORM_MENTORING()) }
);

/* Mini-Templates wie copilot-ninja: {{feld}} escaped, {{{feld}}} roh, {{> partial}} */
const partialCache = {};
function partial(name) {
  // Sprachfassung templates/partials/<name>.en.html, wenn vorhanden
  const key = `${name}.${L}`;
  if (!partialCache[key]) {
    // .svg-Partials (tusch.svg) sind sprachneutral
    const datei = gibtEs(`templates/partials/${name}.svg`) ? `templates/partials/${name}.svg`
      : L !== 'de' && gibtEs(`templates/partials/${name}.${L}.html`) ? `templates/partials/${name}.${L}.html`
      : L !== 'de' && WEITERE.includes(L) && gibtEs(`templates/partials/${name}.en.html`) ? (fehler(`Partial fehlt: templates/partials/${name}.${L}.html`), `templates/partials/${name}.en.html`)
      : `templates/partials/${name}.html`;
    if (!gibtEs(datei)) { fehler(`Partial fehlt: ${datei}`); return ''; }
    partialCache[key] = lies(datei).replace(/\s+$/, '');
  }
  return partialCache[key];
}
function render(tpl, ctx, quelle) {
  return tpl.replace(/\{\{>\s*([\w-]+)\s*\}\}/g, (_, n) => render(partial(n), ctx, n)).replace(/\{\{\{(\w+)\}\}\}|\{\{(\w+)\}\}/g, (_, roh, feld) => {
    const n = roh || feld;
    if (!(n in ctx)) { warnung(`${quelle}: Variable «${n}» fehlt`); return ''; }
    return roh ? String(ctx[n] ?? '') : esc(ctx[n]);
  });
}

/* Daten */
const daten = JSON.parse(lies('data/techniken.json'));
const EN = gibtEs('data/en.json') ? JSON.parse(lies('data/en.json')) : { guertel: [], techniken: {} };
const LIMITS = JSON.parse(lies('data/limits.json'));
const FARBEN = ['weiss', 'gelb', 'orange', 'gruen', 'blau', 'braun', 'schwarz'];
const GNAMEN = ['Weisser Gürtel', 'Gelber Gürtel', 'Oranger Gürtel', 'Grüner Gürtel', 'Blauer Gürtel', 'Brauner Gürtel', 'Schwarzer Gürtel'];
const GKURZ = ['Weiss', 'Gelb', 'Orange', 'Grün', 'Blau', 'Braun', 'Schwarz'];
const GAKK = ['den weissen Gürtel', 'den gelben Gürtel', 'den orangen Gürtel', 'den grünen Gürtel', 'den blauen Gürtel', 'den braunen Gürtel', 'den schwarzen Gürtel'];
const BAND_HEX = ['#FBFAF5', '#E2B100', '#E36A00', '#2E8B57', '#2F6FB5', '#7A4A2B', '#111111'];
const PRUEF_JE_GUERTEL = 2; // Gürtelprüfung: zwei Fragen je Gürtel von Weiss bis Schwarz, die zwei schwarzen sind die Meisterprüfung (Entscheid 16.10.2026, Schwarz seit 14.11.2026)

/* Platzhalter {limit:schluessel} aus data/limits.json einsetzen (Englisch: text_en) */
function setzeLimits(text, wo) {
  return String(text).replace(/\{limit:([a-z_]+)\}/g, (_, k) => {
    const l = LIMITS.limits[k];
    if (!l) { fehler(`${wo}: unbekanntes Limit «${k}»`); return ''; }
    if (!String(l.learn_url || '').startsWith('https://learn.microsoft.com/')) fehler(`limits.json ${k}: learn_url fehlt`);
    if (L === 'de') return l.text;
    if (L === 'en') { if (!l.text_en) fehler(`limits.json ${k}: text_en fehlt`); return l.text_en; }
    const v = ((I18N[L] || {}).limits || {})[k];
    if (!v) fehler(`data/i18n/${L}.json: limits.${k} fehlt`);
    return v || l.text_en;
  });
}
function mitLimits(obj, wo) {
  if (typeof obj === 'string') return setzeLimits(obj, wo);
  if (Array.isArray(obj)) return obj.map(x => mitLimits(x, wo));
  if (obj && typeof obj === 'object') return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, mitLimits(v, wo)]));
  return obj;
}

/* Sprachsicht: dieselben Felder (titel_de, kurztext_de ...) mit Texten der aktuellen Sprache.
   Englisch aus data/en.json, Schluessel = schluessel. Fortschritt (localStorage) gilt sprachuebergreifend ueber schluessel. */
let ALLE, SEITEN, POOL, NACH_KEY, GUERTEL;
const SPRACHDATEN = () => (L === 'en' ? EN : I18N[L] || { guertel: [], techniken: {} });
const SPRACHDATEI = () => (L === 'en' ? 'data/en.json' : `data/i18n/${L}.json`);
function technikSicht(t) {
  if (L === 'de') return t;
  const e = (SPRACHDATEN().techniken || {})[t.schluessel];
  if (!e) { if (t.pool || t.seite) fehler(`Tipp ${t.schluessel}: Fassung ${L} fehlt in ${SPRACHDATEI()}`); return null; }
  const q = e.quiz || {};
  if (t.pool && (!q.frage || !Array.isArray(q.antworten) || q.antworten.length !== 3)) fehler(`Tipp ${t.schluessel}: Quiz ${L} unvollständig`);
  if (t.seite && !e.titel) fehler(`Tipp ${t.schluessel}: Seite ${L} ohne Titel in ${SPRACHDATEI()}`);
  const v = { ...t, lernziel: e.lernziel || '', thema: e.thema || t.thema, suchbegriffe: e.suchbegriffe || [],
    quiz: { ...t.quiz, frage: q.frage || '', antworten: q.antworten || [], erklaerungen: q.erklaerungen || [] } };
  if (t.seite) Object.assign(v, { titel_de: e.titel, kurztext_de: e.kurztext, wann_ja: e.wann_ja, wann_nein: e.wann_nein, fehler: e.fehler });
  return v;
}
function setzeSprache(sprache) {
  L = sprache;
  ALLE = daten.techniken.map(technikSicht).filter(Boolean).map(t => mitLimits(t, `Tipp ${t.schluessel} (${L})`));
  SEITEN = ALLE.filter(t => t.seite).sort((a, b) => a.guertel - b.guertel || (a.tipp_nr || 0) - (b.tipp_nr || 0));
  POOL = ALLE.filter(t => t.pool);
  NACH_KEY = Object.fromEntries(ALLE.map(t => [t.schluessel, t]));
  GUERTEL = FARBEN.map((farbe, i) => {
    const basis = { nr: i + 1, farbe, name: GNAMEN[i], kurz: GKURZ[i], akk: GAKK[i], hex: BAND_HEX[i], leitwort: '', kannst_du: '', erreicht_satz: '', ...((daten.guertel || []).find(g => g.nr === i + 1) || {}) };
    if (L === 'de') return basis;
    const e = (SPRACHDATEN().guertel || []).find(g => g.nr === i + 1);
    if (!e) { fehler(`Gürtel ${i + 1}: Fassung ${L} fehlt in ${SPRACHDATEI()}`); return basis; }
    return { ...basis, ...e, farbe, hex: BAND_HEX[i] };
  });
}
const urlTechnik = (t) => `${BL()}techniken/${t.slug}/`;
const tippLabel = (t) => t.tipp_nr ? `PowerPlatformTip #${t.tipp_nr}` : T('Artikel auf powerplatformtip.com', 'Article on powerplatformtip.com');
const BUCHST = ['A', 'B', 'C'];

/* Validierung */
const VERBOTEN = [[/[\u2013\u2014]/, 'Gedankenstrich'], [/\u00df/, 'Eszett'], [/\p{Extended_Pictographic}/u, 'Emoji'], [/ - /, '« - » als Gedankenstrich'], [/nicht getestet|laut Doku|not tested|according to the docs|non testée?s?|selon la doc|non testat[oaie]|secondo la documentazione/i, 'Testhinweis'], [/Power Automate Ninja|powerautomate[\s-]ninja/i, 'Marke als Name']];
function texte(wert, pfad, aus = []) {
  if (typeof wert === 'string') aus.push([pfad, wert]);
  else if (Array.isArray(wert)) wert.forEach((v, i) => texte(v, `${pfad}[${i}]`, aus));
  else if (wert && typeof wert === 'object') Object.entries(wert).forEach(([k, v]) => { if (!/url|beleg|tipp_titel|schluessel|slug|ausdruck/.test(k)) texte(v, `${pfad}.${k}`, aus); });
  return aus;
}
const tippDateien = fs.existsSync(TIPP_QUELLE) ? fs.readdirSync(TIPP_QUELLE) : null;
if (!tippDateien) warnung(`Tipp-Quelle ${TIPP_QUELLE} fehlt: Ausdrücke werden nicht gegen die Tipps geprüft`);
function eigeneWoerter(t) {
  return woerter(t.kurztext_de) + woerter(t.quiz.frage) + t.quiz.antworten.reduce((s, a) => s + woerter(a), 0) + t.quiz.erklaerungen.reduce((s, a) => s + woerter(a), 0) + woerter(t.wann_ja) + woerter(t.wann_nein) + woerter(t.fehler);
}
function validiere() {
  const slugs = new Set();
  for (const g of GUERTEL) texte(g, `guertel ${g.farbe}`).forEach(([p, s]) => VERBOTEN.forEach(([re, w]) => re.test(s) && fehler(`${p}: enthält ${w}`)));
  for (const t of POOL) {
    const wo = `Tipp ${t.schluessel} (${L})`;
    const q = t.quiz || {};
    if (!q.frage || !Array.isArray(q.antworten) || q.antworten.length !== 3 || !Number.isInteger(q.richtig_index) || q.richtig_index < 0 || q.richtig_index > 2) fehler(`${wo}: Quiz unvollständig (Frage, drei Antworten, richtig_index)`);
    if (!Number.isInteger(t.guertel) || t.guertel < 1 || t.guertel > 7) fehler(`${wo}: guertel 1 bis 7`);
    texte({ quiz: t.quiz }, wo).forEach(([p, s]) => VERBOTEN.forEach(([re, w]) => re.test(s) && fehler(`${p}: enthält ${w}`)));
    if (!t.seite && Array.isArray(q.antworten)) {
      q.antworten.forEach((a, i) => { if (woerter(a) > REGELN().antwort_max) fehler(`${wo}: Antwort ${BUCHST[i]} über ${REGELN().antwort_max} Wörter`); });
      const l = q.antworten.map(a => a.length), andere = l.filter((_, i) => i !== q.richtig_index);
      if (l[q.richtig_index] > Math.max(...andere) * 1.4 && l[q.richtig_index] - Math.max(...andere) > 12) warnung(`${wo}: richtige Antwort deutlich länger als die falschen (${l.join('/')} Zeichen)`);
      if (!(q.erklaerungen || [])[q.richtig_index]) warnung(`${wo}: Prüfungsfrage ohne Erklärung`);
    }
  }
  for (const t of SEITEN) {
    const wo = `Tipp ${t.schluessel} (${L})`;
    for (const f of ['slug', 'titel_de', 'kurztext_de', 'wann_ja', 'wann_nein', 'fehler', 'lizenz', 'learn_url', 'learn_titel']) if (!t[f]) fehler(`${wo}: Pflichtfeld «${f}» fehlt`);
    if (t.slug) { if (slugs.has(t.slug)) fehler(`${wo}: slug doppelt`); slugs.add(t.slug); if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(t.slug)) fehler(`${wo}: slug nur [a-z0-9-]`); }
    if (!t.pool) fehler(`${wo}: Seite ohne Pool-Frage`);
    if ((t.quiz.erklaerungen || []).length !== 3) fehler(`${wo}: drei Erklärungen nötig`);
    t.quiz.antworten.forEach((a, i) => { if (woerter(a) > REGELN().antwort_max) fehler(`${wo}: Antwort ${BUCHST[i]} über ${REGELN().antwort_max} Wörter`); });
    const laengen = t.quiz.antworten.map(a => a.length);
    if (Math.max(...laengen) > Math.min(...laengen) * 1.6) warnung(`${wo}: Antworten ungleich lang (${laengen.join('/')} Zeichen)`);
    const w = woerter(t.kurztext_de);
    const [wMin, wMax] = REGELN().kurztext;
    if (w < wMin || w > wMax) fehler(`${wo}: Kurztext ${w} Wörter, erlaubt ${wMin} bis ${wMax}`);
    if (t.lizenz !== 'standard' && t.lizenz !== 'premium') fehler(`${wo}: lizenz nur standard oder premium`);
    const belege = t.lizenz_belege || [];
    if (!belege.length || !belege.every(b => String(b.url).startsWith('https://learn.microsoft.com/'))) fehler(`${wo}: Lizenz ohne Beleg bei Microsoft Learn`);
    if (!String(t.learn_url).startsWith('https://learn.microsoft.com/')) fehler(`${wo}: learn_url muss auf learn.microsoft.com zeigen`);
    texte(t, wo).forEach(([p, s]) => VERBOTEN.forEach(([re, w2]) => re.test(s) && fehler(`${p}: enthält ${w2}`)));
    if (t.ausdruck && tippDateien) {
      const datei = tippDateien.find(f => new RegExp(`powerplatformtip-${t.tipp_nr}-`, 'i').test(f));
      if (!datei) fehler(`${wo}: Tipp-Datei in ${TIPP_QUELLE} nicht gefunden`);
      else if (!fs.readFileSync(path.join(TIPP_QUELLE, datei), 'utf8').includes(t.ausdruck)) fehler(`${wo}: Ausdruck «${t.ausdruck}» steht nicht wörtlich im Tipp (${datei})`);
    }
    t._woerter = eigeneWoerter(t);
  }
  for (const k of daten.tag_reihenfolge || []) if (!NACH_KEY[k] || !NACH_KEY[k].seite) fehler(`tag_reihenfolge: «${k}» hat keine Seite`);
}

/* Bausteine */
const ICONS = {
  suche: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/></svg>',
  sonne: '<svg class="icon-sonne" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></svg>',
  mond: '<svg class="icon-mond" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/></svg>',
  menue: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 6h18M3 12h18M3 18h12"/></svg>',
  zu: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 5l14 14M19 5L5 19"/></svg>',
  loeschen: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8"/><path d="M9.5 9.5l5 5M14.5 9.5l-5 5"/></svg>'
};
// Gurtknoten als Zeichen der Seite (keine Microsoft-Farben, keine Produktsymbole)
const KNOTEN_PFADE = '<path class="band" d="M2 11h28v7H2z"/><path class="band" d="M12.5 17.5L8 29h5.2l3-6.4M19.5 17.5L24 29h-5.2l-3-6.4"/><rect class="knoten-k" x="11.5" y="8.5" width="9" height="12" rx="2.2"/>';
// Tusch, die Figur des Dojo (aus copilot.ninja, templates/partials/tusch.svg). Posen: ruhe, zeigen, spaehen
const tusch = (pose, extra = '') => `<span class="tusch tusch--${pose}${extra ? ' ' + extra : ''}" aria-hidden="true">${partial('tusch')}</span>`;
// Kopf mit Tusch daneben (Pruefung, Mein Dojo): Figur links, Text rechts
const dojoKopf = (inhalt, nr = 0) => `<div class="dojo-kopf"${nr ? ` data-guertel-nr="${nr}"` : ''}>${tusch('ruhe')}<div class="dojo-kopf__text">${inhalt}</div></div>`;
const bandPunkt = (n) => `<span class="band-punkt" data-guertel-nr="${n}" aria-hidden="true"></span>`;
const guertelTag = (n) => `<span class="guertel-tag" data-guertel-nr="${n}">${bandPunkt(n)}${esc(GUERTEL[n - 1].name)}</span>`;
function lizenzBadge(t) {
  if (t.lizenz === 'premium') return '<span class="badge badge--premium">Premium</span>';
  return '<span class="badge badge--standard">Standard</span>';
}
const LIZENZ_SATZ = () => ({
  standard: T('Diese Technik nutzt Standard-Connectoren. Microsoft-365-Nutzungsrechte decken Standard-Connectoren ab. Prüfe die Rechte für deinen gesamten Flow.', 'This technique uses standard connectors. Microsoft 365 usage rights cover standard connectors. Check the rights for your whole flow.'),
  premium: T('Für Premium-Connectoren oder -Funktionen brauchst du passende Nutzungsrechte, etwa aus Power Automate Premium, Process, Power Apps oder Dynamics 365. Prüfe vorhandene Lizenzen im Lizenz-Check.', 'Premium connectors or features require suitable usage rights, for example from Power Automate Premium, Process, Power Apps or Dynamics 365. Check existing licenses in the license check.')
});
const mailtoFehler = (t) => `mailto:${CFG.kontakt}?subject=${encodeURIComponent(TF('{name}: Fehler in Frage {nr}', '{name}: error in question {nr}', { name: NAME, nr: t.tipp_nr || t.schluessel }))}&body=${encodeURIComponent(T('Frage', 'Question') + `: ${t.quiz.frage}\n\n` + T('Was stimmt nicht?', 'What is wrong?') + '\n\n')}`;
function linkedinUrl(text) { return `https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(text)}`; }
function teilenText(t) {
  return `${T('Quizfrage für alle, die Flows bauen', 'Quiz question for everyone who builds flows')}: ${t.quiz.frage}\n\n${t.quiz.antworten.map((a, i) => `${BUCHST[i]}) ${a}`).join('\n')}\n\n${TF('Auflösung mit Erklärung im {name}', 'Answer with explanation in the {name}', { name: NAME })}: ${urlTechnik(t)}`;
}
function karte(t, r) {
  const such = [t.titel_de, t.thema, ...(t.suchbegriffe || []), String(t.tipp_nr || '')].join(' ').toLowerCase();
  return `<li class="karte" data-technik="${esc(t.schluessel)}" data-guertel-nr="${t.guertel}" data-thema="${esc(t.thema)}" data-lizenz="${t.lizenz}" data-such="${esc(such)}">
<span class="klein">${T('Tipp', 'Tip')} ${t.tipp_nr}</span>
<h3><a href="${r}techniken/${t.slug}/">${esc(t.titel_de)}</a></h3>
<p>${esc(t.lernziel || '')}</p>
<div class="karte__meta">${lizenzBadge(t)}<span>${esc(t.thema)}</span><span class="karte__status" data-status hidden></span></div>
</li>`;
}
function abzeichenSvg(n, klasse = '') { return `<svg class="${klasse}" viewBox="0 0 32 32" data-guertel-nr="${n}" aria-hidden="true" focusable="false">${KNOTEN_PFADE}</svg>`; }

/* Lizenz-Check: vier Fragen, Quellen nur Microsoft Learn (Stand im Kopf von data/limits.json) */
const LQ = () => [
  { id: 'q1', frage: T('Mit welchen Datenquellen arbeitet dein Flow?', 'Which data sources does your flow work with?'), hinweis: T('SharePoint, Office 365 Outlook, Microsoft Teams und Excel Online (Business) sind Standard-Connectoren.', 'SharePoint, Office 365 Outlook, Microsoft Teams and Excel Online (Business) are standard connectors.'), optionen: [
    { v: 'm365', text: T('Nur SharePoint, Outlook, Teams oder Excel', 'Only SharePoint, Outlook, Teams or Excel'), wirkung: 'standard' },
    { v: 'andere', text: T('Auch andere Systeme oder Fachanwendungen', 'Other systems or business applications too'), wirkung: 'pruefen', punkt: T('Connectoren zu anderen Systemen: Ob sie Standard oder Premium sind, zeigt die Liste der Premium-Connectoren.', 'Connectors to other systems: the list of premium connectors shows whether they are standard or premium.') },
    { v: 'unklar', text: T('Weiss ich noch nicht', 'I do not know yet'), wirkung: 'pruefen', punkt: T('Datenquellen klären und in der Liste der Premium-Connectoren nachsehen.', 'Clarify the data sources and check them in the list of premium connectors.') }] },
  { id: 'q2', frage: T('Ruft dein Flow eine Web-Schnittstelle direkt auf, mit der Aktion HTTP, einem Custom Connector oder «HTTP with Microsoft Entra ID»?', 'Does your flow call a web API directly, with the HTTP action, a custom connector or "HTTP with Microsoft Entra ID"?'), hinweis: '', optionen: [
    { v: 'nein', text: T('Nein', 'No'), wirkung: 'standard' },
    { v: 'ja', text: T('Ja', 'Yes'), wirkung: 'premium', punkt: T('Aktion HTTP, Custom Connector oder HTTP with Microsoft Entra ID', 'HTTP action, custom connector or HTTP with Microsoft Entra ID') },
    { v: 'unklar', text: T('Weiss ich noch nicht', 'I do not know yet'), wirkung: 'pruefen', punkt: T('Aufruf der Web-Schnittstelle klären: Die Aktion HTTP, Custom Connectors und HTTP with Microsoft Entra ID sind Premium.', 'Clarify how the web API is called: the HTTP action, custom connectors and HTTP with Microsoft Entra ID are premium.') }] },
  { id: 'q3', frage: T('Liest oder schreibt dein Flow Daten in Dataverse?', 'Does your flow read or write data in Dataverse?'), hinweis: '', optionen: [
    { v: 'nein', text: T('Nein', 'No'), wirkung: 'standard' },
    { v: 'ja', text: T('Ja', 'Yes'), wirkung: 'premium', punkt: 'Microsoft Dataverse' }] },
  { id: 'q4', frage: T('Soll dein Cloud Flow einen Desktop Flow auf einem Rechner starten?', 'Should your cloud flow start a desktop flow on a machine?'), hinweis: '', optionen: [
    { v: 'nein', text: T('Nein', 'No'), wirkung: 'standard' },
    { v: 'ja', text: T('Ja', 'Yes'), wirkung: 'premium', punkt: T('Desktop Flows aus einem Cloud Flow (RPA)', 'Desktop flows started from a cloud flow (RPA)') }] }
];
const LQUELLEN = () => [
  { url: 'https://learn.microsoft.com/en-us/power-platform/admin/power-automate-licensing/faqs', titel: 'Power Automate licensing FAQ' },
  { url: 'https://learn.microsoft.com/en-us/power-platform/admin/power-automate-licensing/deep-dive-on-specific-license', titel: 'Deep dive on specific licenses' },
  { url: 'https://learn.microsoft.com/en-us/connectors/connector-reference/connector-reference-standard-connectors', titel: 'List of all Standard tier connectors' },
  { url: 'https://learn.microsoft.com/en-us/connectors/connector-reference/connector-reference-premium-connectors', titel: 'List of all Premium tier connectors' },
  { url: 'https://learn.microsoft.com/en-us/connectors/commondataserviceforapps/', titel: T('Microsoft Dataverse, Connector-Referenz', 'Microsoft Dataverse connector reference') },
  { url: 'https://learn.microsoft.com/en-us/connectors/webcontents/', titel: T('HTTP with Microsoft Entra ID (preauthorized), Connector-Referenz', 'HTTP with Microsoft Entra ID (preauthorized) connector reference') }
];

/* Seitentitel 30 bis 60 Zeichen, gemessen am Text vor dem Escapen. Passt das Suffix nicht mehr in 60 Zeichen, entfaellt es.
   Sehr kurze Titel (Rechtstexte) bekommen den Namen der Seite dazu. H1 und Inhalt bleiben ausgeschrieben. */
function kurzerTitel(titel) {
  const suffix = ' | ' + TITEL_SUFFIX;
  const suffixLang = suffix + ', powerautomate.ninja';
  const basis = titel.endsWith(suffix) ? titel.slice(0, -suffix.length) : titel;
  if (basis.length + suffix.length <= 60) return basis.length + suffix.length < 30 && basis.length + suffixLang.length <= 60 ? basis + suffixLang : basis + suffix;
  if (basis.length <= 60) return basis;
  return basis.slice(0, 59).replace(/\s+\S*$/, '') + '…';
}


/* Rahmen */
const NAV = { wand: 'techniken', technik: 'techniken', pruefung: 'pruefung', premium: 'premium', dojo: 'dojo' };
const alleSeiten = []; // [pfad ohne Sprachpraefix] je Sprache, fuer hreflang und Sitemap
function seite(relL, p) {
  // relL: Pfad relativ zur Sprachwurzel (index.html, techniken/x/index.html, 404.html)
  p.titel = kurzerTitel(p.titel);
  const rel = PFX() + relL;
  const r = p.absolut ? BASIS_PFAD : praefix(rel); // Wurzel der Website (Assets)
  const lr = r + PFX(); // Wurzel der aktuellen Sprache (Seiten)
  const pfad = relL.replace(/(^|\/)index\.html$/, '$1');
  const cur = (n) => NAV[p.seite] === n ? (/^(wand|pruefung|premium|dojo)$/.test(p.seite) ? ' aria-current="page"' : ' aria-current="true"') : '';
  const ctx = {
    r, lr, name: NAME, marke_tusch: tusch('ruhe'),
    icon_suche: ICONS.suche, icon_sonne: ICONS.sonne, icon_mond: ICONS.mond, icon_menue: ICONS.menue, icon_zu: ICONS.zu, icon_loeschen: ICONS.loeschen,
    cur_techniken: cur('techniken'), cur_pruefung: cur('pruefung'), cur_premium: cur('premium'), cur_dojo: cur('dojo'),
    js_extra: (p.js || []).map(s => `<script src="${r}assets/js/${s}" defer></script>`).join('\n'),
    js_sprache: L === 'de' || L === 'en' ? '' : `<script src="${r}assets/js/i18n-${L}.js" defer></script>`,
    tipp_fuss: mitUtm('https://www.powerplatformtip.com/', 'fusszeile'), academy_fuss: mitUtm(CFG.academy_url, 'fusszeile'), academy_dojo: ACADEMY_DOJO(), copilot_dojo: COPILOT_DOJO(),
    powerplatform_dojo: POWERPLATFORM_DOJO(), powerplatform_lernpfade: POWERPLATFORM_LERNPFADE(), powerplatform_mentoring: POWERPLATFORM_MENTORING(),
    sprachwahl: sprachwahlHtml(r, pfad),
    sprachen_fuss: p.seite === '404' ? '' : sprachenFussHtml(r, pfad)
  };
  const noindex = TESTPHASE || p.noindex || ['heute', 'dojo'].includes(p.seite);
  const bild = p.ogBild || `${BASE_URL}${L === 'de' ? 'og-image.png' : `assets/img/${L}/og-image.png`}`;
  const canonical = p.absolut ? '' : (p.canonical === false ? '' : BL() + pfad);
  const meta = [GENERATOR, `<title>${esc(p.titel)}</title>`, `<meta name="description" content="${esc(p.beschreibung)}">`];
  if (noindex) meta.push('<meta name="robots" content="noindex">');
  if (TESTPHASE) meta.push('<meta name="dojo-build" content="testphase">');
  if (canonical) {
    meta.push(`<link rel="canonical" href="${canonical}">`,
      ...SPRACHEN.map(s => `<link rel="alternate" hreflang="${s}" href="${BASE_URL}${pfxVon(s)}${pfad}">`), `<link rel="alternate" hreflang="x-default" href="${BASE_URL}${pfad}">`);
  }
  meta.push(`<meta property="og:type" content="${p.ogTyp || 'website'}">`, `<meta property="og:site_name" content="${esc(NAME)}">`, `<meta property="og:locale" content="${META[L].og}">`, ...SPRACHEN.filter(s => s !== L).map(s => `<meta property="og:locale:alternate" content="${META[s].og}">`),
    `<meta property="og:title" content="${esc(p.ogTitel || p.titel)}">`, `<meta property="og:description" content="${esc(p.beschreibung)}">`);
  if (canonical) meta.push(`<meta property="og:url" content="${canonical}">`);
  meta.push(`<meta property="og:image" content="${bild}">`, '<meta property="og:image:width" content="1200">', '<meta property="og:image:height" content="630">', '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${esc(p.ogTitel || p.titel)}">`, `<meta name="twitter:description" content="${esc(p.beschreibung)}">`, `<meta name="twitter:image" content="${bild}">`);
  if (p.jsonld) meta.push(jsonLd({ '@context': 'https://schema.org', '@graph': p.jsonld }));
  const html = `<!doctype html>
<html lang="${LANG_HTML()}" data-seite="${p.seite}" data-r="${r}" data-lr="${lr}">
<head>
<meta charset="utf-8">
${render(partial('head'), ctx, 'head')}
${meta.join('\n')}
</head>
<body>
${render(partial('kopf'), ctx, 'kopf')}
${p.haupt.trim()}
${render(partial('fuss'), ctx, 'fuss')}
</body>
</html>
`;
  schreibe(rel, typografie(html));
}
/* Sprachwahl im Kopf: alle Sprachen, aktuelle mit aria-current. Ohne JavaScript als <details>. */
// Sichtbare Links auf die Entsprechung dieser Seite in den anderen Sprachen (Fusszeile, ohne JS und ohne aufgeklapptes Menue)
function sprachenFussHtml(r, pfad) {
  const links = SPRACHWAHL.filter(s => s !== L).map(s => `<a href="${r}${pfxVon(s)}${pfad}" hreflang="${s}" lang="${s}">${esc(META[s].name)}</a>`).join(', ');
  return `<div class="fuss__dojos fuss__sprachen">
      <p>${esc(META[L].wahl_label)}: ${links}</p>
    </div>`;
}
function sprachwahlHtml(r, pfad) {
  const m = META[L];
  return `<details class="sprachwahl" data-sprachwahl><summary class="knopf-icon sprache" aria-label="${esc(`${m.wahl_label}: ${m.name}`)}"><span aria-hidden="true">${m.kurz}</span></summary>
<ul class="sprachwahl__liste">${SPRACHWAHL.map(s => `<li><a href="${r}${pfxVon(s)}${pfad}" hreflang="${s}" lang="${s}" data-sprache="${s}"${s === L ? ' aria-current="true"' : ''}>${esc(META[s].name)}</a></li>`).join('')}</ul></details>`;
}
/* Typografie je Sprache (meta.typografie in data/i18n/<code>.json). Franzoesisch: geschuetztes Leerzeichen vor : ; ? !
   auch dort, wo der Code Zeichen anhaengt («Ceinture blanche : Prise en main»). Nur sichtbarer Text, nicht in script, code, pre, kbd, Attributen. */
function typografie(html) {
  if ((META[L] || {}).typografie !== 'fr') return html;
  let aus = 0;
  return html.split(/(<[^>]+>)/).map(teil => {
    if (teil.startsWith('<')) { const m = teil.match(/^<(\/?)(script|code|pre|kbd|style)\b/i); if (m) aus += m[1] ? -1 : 1; return teil; }
    return aus > 0 ? teil : teil.replace(/([^\s\u00a0])[ ]?([:;?!])(?=[\s<]|$)/g, '$1\u00a0$2');
  }).join('');
}
const LD_ORG = { '@type': 'Organization', '@id': 'https://kmupower.com/#organization', name: 'KMUpower', legalName: 'Marcel Lehmann (Handelsname KMUpower)', url: 'https://kmupower.com/', logo: { '@type': 'ImageObject', url: 'https://kmupower.com/assets/logos/LOGO_KMUpower_high.webp' } };
const LD_WEBSITE = () => ({ '@type': 'WebSite', '@id': `${BL()}#website`, name: NAME, url: BL(), inLanguage: LANG_HTML(), description: T('Fragen, Erklärungen und Gürtelweg für Flows in Power Automate, auf Deutsch. Unabhängige Website ohne Verbindung zu Microsoft.', 'Questions, explanations and a belt path for flows in Power Automate. Independent website, not affiliated with Microsoft.'), publisher: { '@id': LD_ORG['@id'] } });
const krumen = (teile) => ({ '@type': 'BreadcrumbList', itemListElement: teile.map(([name, url], i) => ({ '@type': 'ListItem', position: i + 1, name, item: url })) });
const krumenHtml = (r, teile) => `<nav class="krumen" aria-label="${T('Brotkrumen', 'Breadcrumb')}"><ol><li><a href="${r}">${T('Start', 'Home')}</a></li>${teile.map(([name, href], i) => `<li><a href="${href}"${i === teile.length - 1 ? ' aria-current="page"' : ''}>${esc(name)}</a></li>`).join('')}</ol></nav>`;

/* Technik des Tages: Rotation nach Datum. Startseite nur Standard, Weiss bis Orange (Bauplan Abschnitt 2). */
const FUER_START = (t) => t && t.lizenz === 'standard' && t.guertel <= 3;
function heuteTechnik(nurStart) {
  const folge = (daten.tag_reihenfolge || []).map(k => NACH_KEY[k]).filter(t => t && t.seite && (!nurStart || FUER_START(t)));
  if (!folge.length) return null;
  const n = ((tageZwischen(daten.tag_start || DATUM, DATUM) % folge.length) + folge.length) % folge.length;
  return folge[n];
}
function quizKarte(t, r, ebene, mitLink = true) {
  const huelle = ebene === 'p' ? 'div' : 'article'; // article braucht eine Ueberschrift (W3C), die Startseite zeigt die Frage als Absatz
  return `<${huelle} class="tdt" data-guertel-nr="${t.guertel}" data-heute-karte>
<ul class="metazeile"><li>${guertelTag(t.guertel)}</li><li data-heute-badge>${lizenzBadge(t)}</li></ul>
<${ebene} class="tdt__frage" data-heute-frage>${esc(t.quiz.frage)}</${ebene}>
<ul class="antworten antworten--drei" data-heute-antworten>${t.quiz.antworten.map((a, i) => `<li><a class="antwort" href="${r}techniken/${t.slug}/?antwort=${i}#quiz"><span class="antwort__b" aria-hidden="true">${BUCHST[i]}</span><span>${esc(a)}</span></a></li>`).join('')}</ul>
${mitLink ? `<p class="klein">${T('Tippe auf eine Antwort, die Auflösung steht auf der Technik-Seite', 'Tap an answer, the solution is on the technique page')}: <a href="${r}techniken/${t.slug}/" data-heute-link>${esc(t.titel_de)}</a></p>` : ''}
</${huelle}>`;
}

/* Seiten */
function guertelpfadHtml(r) {
  const zeile = (g) => {
    const tk = SEITEN.filter(t => t.guertel === g.nr).length;
    const fr = POOL.filter(t => t.guertel === g.nr).length;
    const ziel = !tk;
    const zahl = `${ANZ_TECHNIKEN(tk)}, ${ANZ_FRAGEN(fr)}`;
    const name = ziel ? `<span class="pfadzeile__name">${esc(g.name)}: ${esc(g.leitwort)}</span>` : `<a class="pfadzeile__name" href="${r}guertel/${g.farbe}/">${esc(g.name)}: ${esc(g.leitwort)}</a>`;
    return `<li class="pfadzeile${ziel ? ' pfadzeile--ziel' : ''}" data-guertel-nr="${g.nr}"><span class="pfadzeile__band" aria-hidden="true"></span>${name}<span class="pfadzeile__zahl">${zahl}</span><p class="pfadzeile__kann">${esc(g.kannst_du)}</p></li>`;
  };
  return `<ol class="pfadzeilen">${GUERTEL.slice(0, 3).map(zeile).join('\n')}</ol>
<p class="schwelle"><strong>${T('Die Schwelle.', 'The threshold.')}</strong> ${T('Ab Grün wird es technisch: unsaubere Daten, parallele Schleifen, Aufrufe an SharePoint und Microsoft Graph.', 'From green on it gets technical: messy data, parallel loops, calls to SharePoint and Microsoft Graph.')}</p>
<ol class="pfadzeilen" start="4">${GUERTEL.slice(3).map(zeile).join('\n')}</ol>`;
}
// Anzahl mit Wort (Einzahl/Mehrzahl), eigener Schluessel, weil «Techniken» allein auch als Titel vorkommt
// Beide Formen werden immer uebersetzt, damit fehlende Einzahl/Mehrzahl sofort auffaellt
const ANZ_TECHNIKEN = (n) => [TF('{n} Technik', '{n} technique', { n }), TF('{n} Techniken', '{n} techniques', { n })][n === 1 ? 0 : 1];
const ANZ_FRAGEN = (n) => [TF('{n} Frage', '{n} question', { n }), TF('{n} Fragen', '{n} questions', { n })][n === 1 ? 0 : 1];
const PRUEF_ANZAHL = () => GUERTEL.reduce((s, g) => s + Math.min(PRUEF_JE_GUERTEL, POOL.filter(t => t.guertel === g.nr).length), 0);

function baueStart() {
  const t = heuteTechnik(true);
  const lq = LQ(), q1 = lq[0];
  const haupt = `<main id="main">
<section class="wrap hero" aria-labelledby="h1">
  <div class="hero__band" aria-hidden="true">${GUERTEL.map(g => `<span data-guertel-nr="${g.nr}"></span>`).join('')}</div>
  <span class="label">${esc(`${NAME} · ${ZUSATZ}`)}</span>
  <h1 id="h1">${T('Welcher <span class="strich">Flow-Gürtel</span> bist du?', 'Which <span class="strich">flow belt</span> are you?')}</h1>
  <p class="lead">${TF('{n} Fragen, rund vier Minuten. Danach weisst du, was du als Nächstes lernst.', '{n} questions, about four minutes. Then you know what to learn next.', { n: PRUEF_ANZAHL() })}</p>
  <div class="knopf-reihe"><a class="knopf knopf--primaer" href="pruefung/">${T('Gürtelprüfung starten', 'Start the belt exam')}</a><a class="knopf" href="premium/">${T('Reicht meine Lizenz?', 'Is my license enough?')}</a></div>
  <span class="hero__tusch">${tusch('ruhe')}</span>
</section>
<section class="block" aria-labelledby="h-lizenz"><div class="wrap sektion--eng">
  <div class="lcheck">
    <h2 id="h-lizenz">${T('Reicht die Lizenz aus Microsoft 365 für deinen Flow?', 'Is the license from Microsoft 365 enough for your flow?')}</h2>
    <p class="lcheck__frage">${esc(q1.frage)}</p>
    <ul class="antworten antworten--drei">${q1.optionen.map((o, i) => `<li><a class="antwort" href="premium/?q1=${o.v}#q2"><span class="antwort__b" aria-hidden="true">${BUCHST[i]}</span><span>${esc(o.text)}</span></a></li>`).join('')}</ul>
    <p class="klein">${T('Vier Fragen als erste Einschätzung, mit Quellen bei Microsoft Learn. Prüfe auch deine vorhandenen Lizenzen.', 'Four questions for an initial assessment, with sources on Microsoft Learn. Check your existing licenses too.')}</p>
  </div>
</div></section>
<section class="block" aria-labelledby="h-weiter-dojo"><div class="wrap sektion--eng">
  <h2 id="h-weiter-dojo">${T('Weiter im Dojo', 'More in the Dojo')}</h2>
  <ul class="weiter-dojo-liste">
    <li><a href="${esc(POWERPLATFORM_LERNPFADE())}" rel="noopener">${T('Lernpfade: in 7 Wochen zur eigenen App', 'Learning paths: build your own app in 7 weeks')}</a></li>
    <li><a href="${esc(POWERPLATFORM_MENTORING())}" rel="noopener">${T('Dojo Mentoring: 1:1 mit einem Sensei, 3 Monate, gratis', 'Dojo mentoring: 1:1 with a sensei, 3 months, free')}</a></li>
    <li><a href="${esc(COPILOT_DOJO())}" rel="noopener">${T('Weitere Disziplin: Copilot Ninja', 'Further discipline: Copilot Ninja')}</a></li>
  </ul>
  <p class="klein">${T('Gratis Live-Workshops und bezahlte Kurse findest du in der <a href="https://www.powerplatformacademy.online/" rel="noopener">Power Platform Academy</a>.', 'You can find free live workshops and paid courses at the <a href="https://www.powerplatformacademy.online/" rel="noopener">Power Platform Academy</a>.')}</p>
</div></section>
<section class="block" aria-labelledby="h-tdt"><div class="wrap sektion--eng">
  <span class="label">${T('Technik des Tages', 'Technique of the day')}</span>
  <h2 id="h-tdt">${T('Kennst du die Antwort?', 'Do you know the answer?')}</h2>
  ${t ? quizKarte(t, '', 'p') : `<p class="leer-hinweis">${T('Die erste Technik des Tages folgt.', 'The first technique of the day is coming soon.')}</p>`}
</div></section>
<section class="block" aria-labelledby="h-pfad"><div class="wrap sektion--eng">
  <h2 id="h-pfad">${T('Sieben Gürtel, vom ersten Test bis zur Architektur', 'Seven belts, from the first test to architecture')}</h2>
  ${guertelpfadHtml('')}
  <p class="knopf-reihe"><a class="knopf" href="techniken/">${T('Alle Techniken ansehen', 'See all techniques')}</a></p>
</div></section>
<section class="block" aria-label="${T('Absender', 'About the author')}"><div class="wrap sektion--eng">
  <div class="absender-block">${tusch('zeigen')}<p class="absender">${T('Von Marcel Lehmann, KMUpower. Die Fragen stammen aus den wöchentlichen Tipps auf powerplatformtip.com. Wer Flows mit Begleitung lernen will', 'By Marcel Lehmann, KMUpower. The questions come from the weekly tips on powerplatformtip.com. If you want to learn flows with guidance')}: <a href="${esc(kursUrl('start'))}" rel="noopener">${esc(KURS_NAME())}</a>${AUF_DEUTSCH()}. ${T('Dasselbe Dojo für Microsoft Copilot Chat und Copilot Studio', 'The same dojo for Microsoft Copilot Chat and Copilot Studio')}: <a href="${esc(COPILOT_DOJO())}" rel="noopener">copilot.ninja</a>.</p></div>
</div></section>
</main>`;
  seite('index.html', {
    seite: 'start', titel: T(CFG.titel_start, CFG.titel_start_en), haupt,
    beschreibung: T('Welcher Flow-Gürtel bist du? Gürtelprüfung, Lizenz-Check und Techniken mit Erklärung für Flows in Power Automate, auf Deutsch.', 'Which flow belt are you? Belt exam, license check and techniques with explanations for flows in Power Automate.'),
    ogTitel: T('Welcher Flow-Gürtel bist du?', 'Which flow belt are you?'), jsonld: [LD_WEBSITE(), LD_ORG]
  });
}
const AUF_DEUTSCH = () => (L === 'de' ? '' : ' ' + T('(auf Deutsch)', '(in German)'));
const KURS_NAME = () => TF('{kurs} der Power Platform Academy', 'Power Automate live course of the Power Platform Academy', { kurs: CFG.kurs_name });
// Kursstatus wie auf der Kursseite der Academy (17.10.2026: «Auf die Warteliste», «Neue Termine folgen in Kürze»), Feld kurs_status in
// site.config.json. Steuert jede Kurszeile (Technik-Seiten, Gürtelprüfung). Sobald Termine buchbar sind: "termine". Gleiche Regel in copilot-ninja.
const KURS_LINK_NAME = () => T(CFG.kurs_name, 'Power Automate live course');
// Seit 22.12.2026: Status und Termine kommen aus der Kursquelle (startDate im JSON-LD der Academy-Kursseite), nicht mehr nur aus
// site.config.json. Gibt es einen kuenftigen Start, gilt "termine". Die Warteliste aus der Konfiguration gilt nur, wenn die Quelle
// gelesen wurde und keinen kuenftigen Start nennt. Ist die Quelle nicht erreichbar, steht der neutrale Satz (stimmt immer).
// Die Gürtelprüfung waehlt den naechsten Start erst im Browser (pool.json kurs.starts), damit der Satz nach dem Start nicht veraltet.
const KURS_STARTS = await (async () => {
  try {
    const r = await fetch(CFG.kurs_url, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const html = await r.text();
    return [...new Set([...html.matchAll(/"startDate"\s*:\s*"(\d{4}-\d{2}-\d{2})/g)].map(m => m[1]))].sort();
  } catch (e) { console.warn(`Kursquelle nicht lesbar (${CFG.kurs_url}): ${e.message}. Neutraler Kurssatz.`); return null; }
})();
const KURS_HEUTE = new Date().toISOString().slice(0, 10);
// Naechster Gratis-Workshop fuer das Pruefungsergebnis (Dojo-Plan 22.12.2026, Massnahme 4): Quelle workshops.json der Academy,
// beim Bauen gelesen. Nur kuenftige Live-Termine mit Preis 0. Der Browser waehlt den naechsten Termin erst beim Anzeigen (pool.json
// workshops), damit nach einem Termin der folgende erscheint. Quelle nicht erreichbar: keine Workshop-Zeile, die Kurszeile bleibt.
const WORKSHOPS_URL = CFG.workshops_url || 'https://www.powerplatformacademy.online/workshops.json';
const WORKSHOPS = await (async () => {
  try {
    const r = await fetch(WORKSHOPS_URL, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    const liste = [];
    for (const w of j.workshops || []) {
      if (w.status !== 'upcoming' || w.priceLiveChf !== 0 || !/^https:\/\/www\.powerplatformacademy\.online\//.test(w.url || '')) continue;
      for (const t of w.dates || []) if (t.isoDate && t.isoDate >= KURS_HEUTE) liste.push({ datum: t.isoDate, titel_de: (w.title || {}).de || '', titel_en: (w.title || {}).en || (w.title || {}).de || '', url: w.url, dauer: w.durationMinutes || 30 });
    }
    return liste.filter(w => w.titel_de).sort((a, b) => a.datum.localeCompare(b.datum)); // alle kuenftigen Termine: gebaut wird nur beim Push
  } catch (e) { console.warn(`Workshop-Quelle nicht lesbar (${WORKSHOPS_URL}): ${e.message}. Keine Workshop-Zeile.`); return []; }
})();
const KURS_KUENFTIG = (KURS_STARTS || []).filter(d => d >= KURS_HEUTE);
const KURS_STATUS = KURS_KUENFTIG.length ? 'termine' : KURS_STARTS === null ? 'unbekannt' : CFG.kurs_status;
const kursStatusSatz = () => KURS_STATUS === 'warteliste'
  ? T('Die nächsten Termine stehen noch nicht fest, auf der Kursseite setzt du dich auf die Warteliste.', 'The next dates are not set yet, you can join the waiting list on the course page.')
  : T('Termine und Anmeldung findest du auf der Kursseite.', 'Dates and registration are on the course page.');
// Kurszeile der gemeinsamen Dojo-Vorlage (UX-Review 17.10.2026, Q12): gleicher Satzbau wie copilot.ninja, unter «Nächste Technik»
function kursZeile(stelle) {
  const link = `<a href="${esc(kursUrl(stelle))}" rel="noopener">${esc(KURS_LINK_NAME())}</a>`;
  return `<p class="kurs-zeile" data-kurs-status="${esc(KURS_STATUS)}">${TF('Lieber mit Begleitung weiter? Der {link} der Power Platform Academy läuft über vier Wochen. ', 'Prefer to continue with guidance? The {link} (in German) at the Power Platform Academy runs over four weeks. ', { link })}${kursStatusSatz()}</p>`;
}

function filterHtml() {
  const themen = [...new Set(SEITEN.map(t => t.thema))].sort((a, b) => a.localeCompare(b, L));
  const chip = (f, v, text, k = '') => `<button type="button" class="chip" data-f="${f}" data-v="${esc(v)}" aria-pressed="false">${k}${esc(text)}</button>`;
  return `<div class="filter" data-filter data-nur-js>
<label class="sr-only" for="wand-suche">${T('Techniken durchsuchen', 'Search techniques')}</label>
<input class="suchfeld" id="wand-suche" type="search" placeholder="${T('Suchen: JSON, Approval, SharePoint', 'Search: JSON, approval, SharePoint')}" data-wand-suche autocomplete="off">
<fieldset><legend>${T('Gürtel', 'Belt')}</legend><div class="chips">${GUERTEL.map(g => chip('guertel-nr', g.nr, g.kurz, bandPunkt(g.nr))).join('')}</div></fieldset>
<fieldset><legend>${T('Thema', 'Topic')}</legend><div class="chips">${themen.map(th => chip('thema', th, th)).join('')}</div></fieldset>
<fieldset><legend>${T('Lizenz', 'License')}</legend><div class="chips">${chip('lizenz', 'standard', 'Standard')}${chip('lizenz', 'premium', 'Premium')}</div></fieldset>
<fieldset><legend>${T('Dein Stand', 'Your progress')}</legend><div class="chips">${chip('stand', 'offen', T('Noch offen', 'Not yet practiced'))}${chip('stand', 'geuebt', T('Geübt', 'Practiced'))}</div></fieldset>
<p class="zaehler" data-filter-zaehler role="status" aria-live="polite"></p>
</div>`;
}
function baueWand() {
  const r = '../';
  const abschnitte = GUERTEL.map(g => {
    const drin = SEITEN.filter(t => t.guertel === g.nr);
    return `<section class="guertel-abschnitt sektion--eng" id="${g.farbe}" aria-labelledby="h-${g.farbe}" data-guertel-nr="${g.nr}">
<h2 id="h-${g.farbe}">${bandPunkt(g.nr)}${esc(g.name)}: ${esc(g.leitwort)}</h2>
<p class="klein">${esc(g.kannst_du)}</p>
${drin.length ? `<ul class="karten">${drin.map(t => karte(t, r)).join('\n')}</ul>` : `<p class="leer-hinweis">${T('Weitere Techniken folgen mit der nächsten Welle.', 'More techniques follow with the next wave.')}</p>`}
</section>`;
  }).join('\n');
  const haupt = `<main id="main"><div class="wrap">
${krumenHtml(r, [[T('Techniken', 'Techniques'), './']])}
<div class="sektion--eng">
<span class="label">${T('Technik-Wand', 'Technique wall')}</span>
<h1 id="h1">${T('Alle Techniken', 'All techniques')}</h1>
<p class="lead">${TF('{n} Techniken mit Quizfrage, Erklärung und Ausdruck. Jede verweist auf den ganzen Tipp mit Screenshots auf powerplatformtip.com.', '{n} techniques with a quiz question, explanation and expression. Each one links to the full tip with screenshots on powerplatformtip.com.', { n: SEITEN.length })}</p>
${filterHtml()}
</div>
${abschnitte}
</div></main>`;
  seite('techniken/index.html', {
    seite: 'wand', titel: T('Alle Techniken für Flows nach Gürtel', 'All techniques for flows by belt') + ` | ${TITEL_SUFFIX}`, haupt,
    beschreibung: TF('{n} Techniken für Flows in Power Automate, nach Gürtel geordnet. Jede mit Quizfrage, Erklärung auf Deutsch und Link zum ganzen Tipp.', '{n} techniques for flows in Power Automate, ordered by belt. Each with a quiz question, explanation and a link to the full tip.', { n: SEITEN.length }),
    jsonld: [LD_WEBSITE(), LD_ORG, { '@type': 'CollectionPage', name: T('Alle Techniken', 'All techniques'), url: `${BL()}techniken/`, inLanguage: LANG_HTML(), mainEntity: { '@type': 'ItemList', itemListElement: SEITEN.map((t, i) => ({ '@type': 'ListItem', position: i + 1, url: urlTechnik(t), name: t.titel_de })) } }, krumen([[T('Start', 'Home'), BL()], [T('Techniken', 'Techniques'), `${BL()}techniken/`]])]
  });
}

function baueTechnik(t, i) {
  const r = '../../';
  const g = GUERTEL[t.guertel - 1];
  const url = urlTechnik(t);
  const vor = SEITEN[i - 1], nach = SEITEN[i + 1];
  const q = t.quiz;
  const kurs = kursZeile(`technik-${t.tipp_nr}`);
  const indexierbar = !TESTPHASE;
  const belege = (t.lizenz_belege || []).map(b => `<a href="${esc(b.url)}" rel="noopener">${esc(b.titel)}</a>`).join(', ');
  const haupt = `<main id="main"><div class="wrap">
${krumenHtml(r, [[T('Techniken', 'Techniques'), '../'], [t.titel_de, './']])}
<article class="tk" data-technik="${esc(t.schluessel)}" data-guertel-nr="${t.guertel}">
<header class="tk__kopf">
<ul class="metazeile"><li>${guertelTag(t.guertel)}</li><li>${lizenzBadge(t)}</li><li class="tk__nr">${T('Tipp', 'Tip')} ${t.tipp_nr}</li></ul>
<h1 id="h1">${esc(t.titel_de)}</h1>
</header>
<section class="quiz" id="quiz" data-quiz data-richtig="${q.richtig_index}" data-guertel-nr="${t.guertel}" aria-labelledby="h-quiz">
<h2 id="h-quiz" class="label">${T('Quizfrage', 'Quiz question')}</h2>
<p class="quiz__frage">${esc(q.frage)}</p>
<ul class="antworten" data-nur-js>${q.antworten.map((a, k) => `<li><button type="button" class="antwort" data-antwort="${k}"><span class="antwort__b" aria-hidden="true">${BUCHST[k]}</span><span>${esc(a)}</span></button></li>`).join('')}</ul>
<p class="quiz__status" data-quiz-status role="status" aria-live="polite"></p>
<div class="aufloesung-block" data-aufloesung>
<h3>${T('Auflösung', 'Solution')}</h3>
<ol class="aufloesung">${q.antworten.map((a, k) => `<li class="${k === q.richtig_index ? 'richtig' : 'falsch'}"><b>${BUCHST[k]}) ${esc(a)}</b>${esc(q.erklaerungen[k])}</li>`).join('')}</ol>
</div>
</section>
<section class="abschnitt" aria-labelledby="h-worum"><h2 id="h-worum">${T('Worum es geht', 'What it is about')}</h2><p>${esc(t.kurztext_de)}</p></section>
${t.ausdruck ? `<section class="abschnitt" aria-labelledby="h-ausdruck"><h2 id="h-ausdruck">${T('Der Ausdruck aus dem Tipp', 'The expression from the tip')}</h2><div class="code-block"><pre id="ausdruck"><code>${esc(t.ausdruck)}</code></pre><button type="button" class="knopf knopf--klein" data-kopieren="ausdruck" data-nur-js>${T('Kopieren', 'Copy')}</button></div></section>` : ''}
<section class="abschnitt" aria-labelledby="h-wann"><h2 id="h-wann">${T('Wann einsetzen, wann nicht', 'When to use it, when not')}</h2><div class="zwei"><div class="karte-text"><h3>${T('Einsetzen', 'Use it')}</h3><p>${esc(t.wann_ja)}</p></div><div class="karte-text"><h3>${T('Lieber nicht', 'Better not')}</h3><p>${esc(t.wann_nein)}</p></div></div></section>
<section class="abschnitt" aria-labelledby="h-fehler"><h2 id="h-fehler">${T('Häufigster Fehler', 'Most common mistake')}</h2><p>${esc(t.fehler)}</p></section>
<section class="abschnitt" aria-labelledby="h-lizenz"><h2 id="h-lizenz">${T('Lizenz', 'License')}</h2><p>${lizenzBadge(t)} ${esc(LIZENZ_SATZ()[t.lizenz])} ${T('Beleg bei Microsoft Learn', 'Source on Microsoft Learn')}: ${belege}. ${T('Für deinen ganzen Flow', 'For your whole flow')}: <a href="${r}premium/">${T('Lizenz-Check', 'License check')}</a>.</p></section>
<section class="abschnitt" aria-label="${T('Ganzer Tipp', 'Full tip')}"><a class="tipp-knopf" href="${esc(mitUtm(t.tipp_url, `technik-${t.tipp_nr}`))}" rel="noopener"><strong>${T('Ganzer Tipp mit Screenshots auf powerplatformtip.com', 'Full tip on powerplatformtip.com')}</strong><span>${esc(tippLabel(t))}${T(', auf Englisch', ', with screenshots')}</span></a></section>
<section class="abschnitt" aria-label="${T('Dein Stand', 'Your progress')}">
<button type="button" class="knopf" data-geuebt="${esc(t.schluessel)}" aria-pressed="false" data-nur-js>${T('Als geübt markieren', 'Mark as practiced')}</button>
<p class="status-zeile" data-geuebt-status role="status" aria-live="polite"></p>
</section>
<section class="abschnitt" aria-labelledby="h-teilen"><h2 id="h-teilen">${T('Teilen', 'Share')}</h2>
<div class="knopf-reihe"><a class="knopf knopf--klein" href="${esc(linkedinUrl(teilenText(t)))}" rel="noopener">${T('Als Quizfrage auf LinkedIn teilen', 'Share as a quiz question on LinkedIn')}</a><button type="button" class="knopf knopf--klein" data-kopieren-text="${esc(teilenText(t)).replace(/\n/g, '&#10;')}" data-nur-js>${T('Text kopieren', 'Copy text')}</button><a class="knopf knopf--leise knopf--klein" href="${esc(mailtoFehler(t))}">${T('Fehler in dieser Frage melden', 'Report an error in this question')}</a></div>
<p class="klein">${T('Kurzadresse', 'Short link')}: ${esc(KURZ_BASIS)}/${PFX()}${t.tipp_nr}</p>
</section>
<p class="quelle">${T('Quelle', 'Source')}: <a href="${esc(mitUtm(t.tipp_url, `quelle-${t.tipp_nr}`))}" rel="noopener">${esc(tippLabel(t))}</a>, Microsoft Learn: <a href="${esc(t.learn_url)}" rel="noopener">${esc(t.learn_titel)}</a>.</p>
<nav class="blaettern" aria-label="${T('Weitere Techniken', 'More techniques')}">${vor ? `<a href="${r}techniken/${vor.slug}/" rel="prev"><span>${T('Vorherige Technik', 'Previous technique')}</span>${esc(vor.titel_de)}</a>` : `<a href="${r}techniken/"><span>${T('Zurück', 'Back')}</span>${T('Zur Technik-Wand', 'To the technique wall')}</a>`}${nach ? `<a href="${r}techniken/${nach.slug}/" rel="next"><span>${T('Nächste Technik', 'Next technique')}</span>${esc(nach.titel_de)}</a>` : `<a href="${r}pruefung/" rel="next"><span>${T('Geschafft', 'Done')}</span>${T('Zur Gürtelprüfung', 'To the belt exam')}</a>`}</nav>
${kurs}
</article>
</div></main>`;
  seite(`techniken/${t.slug}/index.html`, {
    seite: 'technik', titel: `${t.titel_de} | ${TITEL_SUFFIX}`, haupt, noindex: !indexierbar, ogTyp: 'article',
    ogBild: `${BASE_URL}assets/img/${PFX()}guertel-${g.farbe}.png`,
    beschreibung: TF('{titel}: Quizfrage mit Auflösung, kurze Erklärung auf Deutsch und der Link zum ganzen Tipp auf powerplatformtip.com.', '{titel}: quiz question with solution, a short explanation and the link to the full tip on powerplatformtip.com.', { titel: t.titel_de }).slice(0, 160),
    jsonld: [LD_WEBSITE(), LD_ORG, { '@type': 'LearningResource', '@id': `${url}#technik`, name: t.titel_de, url, inLanguage: LANG_HTML(), learningResourceType: 'Quiz', educationalLevel: g.name, isBasedOn: t.tipp_url, citation: [t.learn_url, ...(t.lizenz_belege || []).map(b => b.url)], publisher: { '@id': LD_ORG['@id'] }, isPartOf: { '@id': `${BL()}#website` }, hasPart: { '@id': `${url}#quiz` } },
      { '@type': 'Quiz', '@id': `${url}#quiz`, name: `${T('Quizfrage', 'Quiz question')}: ${t.titel_de}`, inLanguage: LANG_HTML(), educationalLevel: g.name, about: { '@type': 'Thing', name: 'Power Automate' }, isBasedOn: t.tipp_url,
        hasPart: [{ '@type': 'Question', eduQuestionType: 'Multiple choice', learningResourceType: 'Practice problem', name: q.frage, text: q.frage,
          acceptedAnswer: { '@type': 'Answer', position: q.richtig_index, text: q.antworten[q.richtig_index], answerExplanation: { '@type': 'Comment', text: q.erklaerungen[q.richtig_index] } },
          suggestedAnswer: q.antworten.map((a, k) => k === q.richtig_index ? null : { '@type': 'Answer', position: k, text: a, answerExplanation: { '@type': 'Comment', text: q.erklaerungen[k] } }).filter(Boolean) }] },
      krumen([[T('Start', 'Home'), BL()], [T('Techniken', 'Techniques'), `${BL()}techniken/`], [t.titel_de, url]])]
  });
  return indexierbar;
}

function baueHeute() {
  const t = heuteTechnik(true); // dieselbe Rotation wie die Startseite (Marcel 24.10.2026, 369)
  const haupt = `<main id="main"><div class="wrap sektion--eng">
<span class="label">${T('Technik des Tages', 'Technique of the day')}</span>
<h1 id="h1">${T('Die Frage von heute', "Today's question")}</h1>
<p class="lead">${T('Jeden Tag eine Frage aus dem Dojo, für alle am selben Tag dieselbe. Antwort antippen, die Auflösung steht auf der Technik-Seite.', 'One question from the dojo every day, the same for everyone on the same day. Tap an answer, the solution is on the technique page.')}</p>
<div data-heute data-heute-alle>${t ? quizKarte(t, '../', 'h2') : `<p class="leer-hinweis">${T('Die erste Technik des Tages folgt.', 'The first technique of the day is coming soon.')}</p>`}</div>
<p class="knopf-reihe"><a class="knopf" href="../kalender/montag.ics" download>${T('Jeden Montag eine Frage im Kalender', 'A question in your calendar every Monday')}</a><a class="knopf knopf--leise" href="../techniken/">${T('Alle Techniken', 'All techniques')}</a></p>
</div></main>`;
  seite('heute/index.html', { seite: 'heute', titel: T('Technik des Tages', 'Technique of the day') + ` | ${TITEL_SUFFIX}`, haupt, beschreibung: T('Jeden Tag eine Quizfrage zu Flows in Power Automate, mit Auflösung und Erklärung.', 'A quiz question about flows in Power Automate every day, with solution and explanation.') });
}

function bauePruefung() {
  const n = PRUEF_ANZAHL();
  const haupt = `<main id="main"><div class="wrap sektion--eng pruef">
${krumenHtml('../', [[T('Gürtelprüfung', 'Belt exam'), './']])}
${dojoKopf(`<span class="label">${T('Selbsttest', 'Self-assessment')}</span>
<h1 id="h1">${T('Gürtelprüfung', 'Belt exam')}</h1>
<p class="lead">${TF('{n} Fragen von Weiss bis Schwarz, zwei je Gürtel. Die letzten zwei sind die Meisterprüfung. Zwei falsche Antworten in einem Gürtel beenden die Prüfung.', '{n} questions from white to black, two per belt. The last two are the master exam. Two wrong answers in one belt end the exam.', { n })}</p>`)}
<div data-pruefung data-anzahl="${n}">
<p class="knopf-reihe"><button type="button" class="knopf knopf--primaer" data-pruefung-start data-nur-js>${T('Prüfung starten', 'Start the exam')}</button></p>
<p class="klein" data-nur-js>${TF('Die Fragen kommen zufällig aus {n} Fragen zu den Tipps. Deine Antworten bleiben in deinem Browser. Gezählt wird nur, mit welcher Gürtelfarbe eine Prüfung endet, anonym und ohne Cookies.', 'The questions are drawn at random from {n} questions on the tips. Your answers stay in your browser. We only count the belt colour an exam ends with, anonymously and without cookies.', { n: POOL.length })}</p>
<p class="leer-hinweis" data-ohne-js>${T('Die Gürtelprüfung braucht JavaScript. Alle Fragen mit Auflösung findest du auch auf den', 'The belt exam needs JavaScript. You also find questions with solutions on the')} <a href="../techniken/">${T('Technik-Seiten', 'technique pages')}</a>.</p>
</div>
<section class="abschnitt" aria-labelledby="h-regeln"><h2 id="h-regeln">${T('So wird gewertet', 'How it is scored')}</h2>
<ul class="arrow-list">${T('<li>Ein Gürtel gilt als bestanden, wenn alle seine Fragen richtig sind.</li><li>Dein Ergebnis ist der höchste Gürtel, bis zu dem alle Gürtel bestanden sind.</li><li>Zwei falsche Antworten im selben Gürtel beenden die Prüfung.</li><li>Die Fragen zum schwarzen Gürtel bilden die Meisterprüfung. Schwarz bekommst du nur, wenn du auch alle Gürtel bis Braun bestanden hast.</li><li>Nach jeder Frage führt ein Link zum Tipp, aus dem sie stammt.</li>', '<li>You pass a belt when all of its questions are correct.</li><li>Your result is the highest belt up to which you passed every belt.</li><li>Two wrong answers in the same belt end the exam.</li><li>The black belt questions form the master exam. You only get black if you have also passed every belt up to brown.</li><li>After each question, a link takes you to the tip it comes from.</li>')}</ul>
</section>
</div></main>`;
  seite('pruefung/index.html', {
    seite: 'pruefung', titel: T('Gürtelprüfung für Flows', 'Belt exam for flows') + ` | ${TITEL_SUFFIX}`, haupt, js: ['pruefung.js'],
    beschreibung: TF('Welcher Flow-Gürtel bist du? {n} Fragen zu Flows in Power Automate, von Weiss bis Schwarz, mit Ergebnisbild zum Teilen.', 'Which flow belt are you? {n} questions about flows in Power Automate, from white to black, with a result image to share.', { n }),
    ogTitel: T('Welcher Flow-Gürtel bist du?', 'Which flow belt are you?'), jsonld: [LD_WEBSITE(), LD_ORG, krumen([[T('Start', 'Home'), BL()], [T('Gürtelprüfung', 'Belt exam'), `${BL()}pruefung/`]])]
  });
}

function bauePremium() {
  const standard = SEITEN.filter(t => t.lizenz === 'standard');
  const lq = LQ();
  const fragen = lq.map((q, qi) => `<fieldset class="lfrage" id="${q.id}">
<legend>${qi + 1}. ${esc(q.frage)}</legend>
${q.hinweis ? `<p class="klein">${esc(q.hinweis)}</p>` : ''}
${q.optionen.map(o => `<label class="wahl"><input type="radio" name="${q.id}" value="${o.v}" data-wirkung="${o.wirkung}" data-punkt="${esc(o.punkt || '')}"><span>${esc(o.text)}</span></label>`).join('\n')}
</fieldset>`).join('\n');
  const stand = DATUM_ANZEIGE(LIMITS.stand);
  const haupt = `<main id="main"><div class="wrap sektion--eng pruef">
${krumenHtml('../', [[T('Lizenz-Check', 'License check'), './']])}
<span class="label">${TF('Lizenz-Check, Stand {stand}', 'License check, as of {stand}', { stand })}</span>
<h1 id="h1">${T('Reicht meine Lizenz?', 'Is my license enough?')}</h1>
<p class="lead">${T('Vier Fragen zu deinem Flow als erste Einschätzung. Welche Lizenz hast du schon? Auch vorhandene Nutzungsrechte und der Kontext des Flows zählen.', 'Four questions about your flow for an initial assessment. Which license do you already have? Existing usage rights and the context of the flow matter too.')}</p>
<p class="lizenz-hinweis">${T('Keine Lizenzberatung. Lizenzen und Preise können sich seit der Veröffentlichung geändert haben. Die Angaben sind ein Anhaltspunkt.', 'Not licensing advice. Licences and prices may have changed since publication. The information is a guide only.')}</p>
<div class="urteil pruefen" data-urteil role="status" aria-live="polite">${T('Beantworte die vier Fragen, das Urteil erscheint hier.', 'Answer the four questions and the verdict appears here.')}</div>
<ul class="arrow-list" data-urteil-liste></ul>
<form data-lizenz-check>
${fragen}
</form>
<section class="abschnitt" aria-labelledby="h-grundlage"><h2 id="h-grundlage">${T('Worauf das Urteil beruht', 'What the verdict is based on')}</h2>
<ul class="arrow-list">
${T(`<li>Microsoft-365-Lizenzen mit Power-Automate-Nutzungsrechten decken nur Standard-Connectoren ab.</li>
<li>Premium-Connectoren oder -Funktionen brauchen je nach Fall Power Automate Premium (pro Person), Power Automate Process (pro Flow oder Flow-Gruppe; ersetzt den Per-Flow-Plan, der am 1. Februar 2024 aus der Preisliste genommen wurde), Power Apps Premium oder Nutzungsrechte aus anderen Lizenzen.</li>
<li>Bei Flows in einer Power App oder im Kontext einer Dynamics-365-Anwendung können entsprechende Nutzungsrechte reichen. Prüfe den konkreten Kontext und die vorhandenen Lizenzen.</li>
<li>Nutzt ein Flow Premium-Connectoren, braucht bei automatisierten und geplanten Flows der Besitzer die Lizenz, bei Instant Flows jede Person, die ihn startet. Statt aller Personen lässt sich der Flow mit Process lizenzieren.</li>
<li>Welche Lizenz hast du schon? Prüfe die Zuweisung in deinem Tenant oder frage deine IT oder deinen Microsoft-Partner.</li>`, `<li>Microsoft 365 licenses with Power Automate usage rights cover standard connectors only.</li>
<li>Premium connectors or features may require Power Automate Premium (per user), Power Automate Process (per flow or flow group; replaces the per-flow plan that was removed from the price list on 1 February 2024), Power Apps Premium or usage rights from other licenses, depending on the case.</li>
<li>Flows within a Power App or in the context of a Dynamics 365 application may be covered by those usage rights. Check the specific context and existing licenses.</li>
<li>If a flow uses premium connectors, the owner needs the license for automated and scheduled flows, and every person who starts it needs one for instant flows. Instead of licensing every person, you can license the flow with Process.</li>
<li>Which license do you already have? Check assignments in your tenant or ask your IT team or Microsoft partner.</li>`)}
</ul>
<p class="klein">${TF('Quellen, Stand {stand}', 'Sources, as of {stand}', { stand })}: ${LQUELLEN().map(q => `<a href="${q.url}" rel="noopener">${esc(q.titel)}</a>`).join(', ')}.</p>
</section>
<section class="abschnitt" aria-labelledby="h-standard"><h2 id="h-standard">${T('Diese Techniken laufen mit Standard', 'These techniques run with Standard')}</h2>
<ul class="dojo-liste">${standard.map(t => `<li data-guertel-nr="${t.guertel}">${bandPunkt(t.guertel)}<a href="../techniken/${t.slug}/">${esc(t.titel_de)}</a></li>`).join('')}</ul>
</section>
</div></main>`;
  seite('premium/index.html', {
    seite: 'premium', titel: T('Reicht meine Lizenz für Flows? Lizenz-Check', 'Is my license enough for flows? License check') + ` | ${TITEL_SUFFIX}`, haupt, js: ['premium.js'],
    beschreibung: T('Lizenz-Check für deinen Flow: erste Einschätzung zu Standard, Premium und vorhandenen Nutzungsrechten. Mit Quellen bei Microsoft Learn.', 'License check for your flow: an initial assessment of standard, premium and existing usage rights. With sources on Microsoft Learn.'),
    jsonld: [LD_WEBSITE(), LD_ORG, krumen([[T('Start', 'Home'), BL()], [T('Lizenz-Check', 'License check'), `${BL()}premium/`]])]
  });
}

function baueGuertel(g) {
  const r = '../../';
  const drin = SEITEN.filter(t => t.guertel === g.nr);
  const fr = POOL.filter(t => t.guertel === g.nr).length;
  const naechster = GUERTEL[g.nr];
  const haupt = `<main id="main" data-guertel-seite="${g.nr}"><div class="wrap sektion--eng">
${krumenHtml(r, [[T('Gürtelweg', 'Belt path'), '../../techniken/'], [g.name, './']])}
<div class="ergebnis__abzeichen guertel-kopf">${abzeichenSvg(g.nr)}<span class="guertel-kopf__tusch" data-guertel-nr="${g.nr}">${tusch('ruhe')}</span><div><span class="label">${TF('Stufe {nr} von 7', 'Level {nr} of 7', { nr: g.nr })}</span><h1 id="h1">${esc(g.name)}: ${esc(g.leitwort)}</h1></div></div>
<p class="lead">${esc(g.erreicht_satz)}</p>
<section class="abschnitt" aria-labelledby="h-kann"><h2 id="h-kann">${T('Das kannst du mit diesem Gürtel', 'What you can do with this belt')}</h2><p>${esc(g.kannst_du)}</p>
<p class="klein">${g.nr === 7 ? TF('{tk} mit eigener Seite, {fr} in der Meisterprüfung.', '{tk} with their own page, {fr} in the master exam.', { tk: ANZ_TECHNIKEN(drin.length), fr: ANZ_FRAGEN(fr) }) : TF('{tk} mit eigener Seite, {fr} in der Gürtelprüfung.', '{tk} with their own page, {fr} in the belt exam.', { tk: ANZ_TECHNIKEN(drin.length), fr: ANZ_FRAGEN(fr) })}</p>
</section>
${drin.length ? `<ul class="karten">${drin.map(t => karte(t, r)).join('\n')}</ul>` : ''}
<p class="knopf-reihe"><a class="knopf knopf--primaer" href="${r}pruefung/">${T('Gürtelprüfung starten', 'Start the belt exam')}</a>${naechster ? `<a class="knopf" href="${r}guertel/${naechster.farbe}/">${esc(TF('Weiter zum {g}', 'On to the {g}', { g: GURT_IM_SATZ(naechster) }))}</a>` : ''}</p>
<p class="sensei-hinweis klein" data-sensei-hinweis hidden>${SENSEI_HINWEIS()}</p>
</div></main>`;
  seite(`guertel/${g.farbe}/index.html`, {
    seite: 'guertel', titel: `${g.name}: ${g.leitwort} | ${TITEL_SUFFIX}`, haupt,
    ogBild: `${BASE_URL}assets/img/${PFX()}guertel-${g.farbe}.png`, ogTitel: `${g.name} | ${TITEL_SUFFIX}`,
    beschreibung: `${g.name}: ${g.kannst_du}`.slice(0, 160),
    jsonld: [LD_WEBSITE(), LD_ORG, krumen([[T('Start', 'Home'), BL()], [g.name, `${BL()}guertel/${g.farbe}/`]])]
  });
}

function baueDojo() {
  const liste = GUERTEL.map(g => {
    const drin = SEITEN.filter(t => t.guertel === g.nr);
    if (!drin.length) return '';
    return `<section class="abschnitt" aria-labelledby="dl-${g.farbe}" data-guertel-nr="${g.nr}"><h2 id="dl-${g.farbe}">${bandPunkt(g.nr)} ${esc(g.name)}</h2>
<ul class="dojo-liste">${drin.map(t => `<li data-technik="${esc(t.schluessel)}"><a href="../techniken/${t.slug}/">${esc(t.titel_de)}</a><span class="status" data-status-text>${T('offen', 'open')}</span></li>`).join('')}</ul></section>`;
  }).join('\n');
  const haupt = `<main id="main"><div class="wrap sektion--eng pruef">
${dojoKopf(`<span class="label">${T('Dein Fortschritt', 'Your progress')}</span>
<h1 id="h1">${T('Mein Dojo', 'My dojo')}</h1>
<p class="lead" data-dojo-stand>${T('Hier siehst du, welche Techniken du geübt hast und welchen Gürtel du in der Prüfung erreicht hast. Dein Stand ist nur in deinem Browser gespeichert.', 'Here you see which techniques you have practiced and which belt you reached in the exam. Your progress is stored only in your browser.')}</p>`)}
<p class="knopf-reihe"><a class="knopf knopf--primaer" href="../pruefung/">${T('Gürtelprüfung', 'Belt exam')}</a><a class="knopf" href="../heute/">${T('Technik des Tages', 'Technique of the day')}</a></p>
${liste}
<section class="abschnitt" aria-labelledby="h-loeschen"><h2 id="h-loeschen">${T('Daten löschen', 'Delete data')}</h2><p>${T('Dein Fortschritt liegt nur im lokalen Speicher dieses Browsers. Mit einem Klick ist er weg.', 'Your progress is only stored in the local storage of this browser. One click and it is gone.')}</p><p><button type="button" class="knopf knopf--leise" data-dojo-loeschen data-nur-js>${T('Alles löschen', 'Delete everything')}</button></p><p class="status-zeile" data-dojo-meldung role="status" aria-live="polite"></p></section>
</div></main>`;
  seite('dojo/index.html', { seite: 'dojo', titel: T('Mein Dojo', 'My dojo') + ` | ${TITEL_SUFFIX}`, haupt, beschreibung: T('Dein Fortschritt im Power Platform Dojo: geübte Techniken und dein Gürtel aus der Prüfung.', 'Your progress in the Power Platform Dojo: practiced techniques and your belt from the exam.') });
}

const WERTE_RECHT = () => ({ dojo: esc(POWERPLATFORM_DOJO()), copilot: esc(COPILOT_DOJO()), lernpfade: esc(POWERPLATFORM_LERNPFADE()), mentoring: esc(POWERPLATFORM_MENTORING()), kontakt: CFG.kontakt });
function baueRecht() {
  const r = '../';
  const ueber = `<main id="main"><div class="wrap">
${krumenHtml(r, [[T('Über', 'About'), './']])}
<div class="prose sektion--eng">
${TF(`<h1 id="h1">Über das Dojo</h1>
<p class="lead">Das Power Platform Dojo für Power Automate prüft und erklärt auf Deutsch, was die Tipps auf powerplatformtip.com zeigen. Eine Frage nach der anderen, vom ersten Test bis zur Architektur.</p>
<h2>Wie es funktioniert</h2>
<ul class="arrow-list">
<li>Jede Technik beginnt mit einer Quizfrage. Erst raten, dann lesen: So bleibt mehr hängen als beim reinen Lesen.</li>
<li>Die Auflösung erklärt jede Antwort, auch die falschen. Danach folgen eine kurze Erklärung, der Ausdruck aus dem Tipp, wann du die Technik einsetzt und der häufigste Fehler.</li>
<li>Die Schritt-für-Schritt-Anleitung mit Screenshots steht im Tipp auf powerplatformtip.com, auf Englisch. Jede Technik verlinkt dorthin.</li>
<li>Die Gürtelprüfung ordnet dich ein. Der Lizenz-Check gibt eine erste Einschätzung und verweist auf die Prüfung vorhandener Nutzungsrechte.</li>
</ul>
<h2>Woher die Inhalte kommen</h2>
<p>Alle Fragen stammen aus den Tipps auf powerplatformtip.com, fast alle aus den wöchentlichen #PowerPlatformTips von Marcel Lehmann, einzelne aus dort vorgestellten Community-Beiträgen. Ins Dojo kommen nur Tipps, die nach der letzten Durchsicht aktuell sind. Lizenzangaben und Zahlen zu Limits stützen sich auf Microsoft Learn, mit Link auf jeder Seite. Ist eine Erklärung hier falsch, wird zuerst der Tipp korrigiert und danach das Dojo.</p>
<p>Aufrufe werden ohne Cookies gezählt, gespeichert werden nur Summen ohne Personenbezug. Die Anfrage enthält den Seitenpfad und Seitentitel, aber keine Query-Zeichenfolge und kein Fragment. Einzelheiten stehen im <a href="../datenschutz/">Datenschutz</a>.</p>
<h2>Was das Dojo nicht ist</h2>
<p>Kein Angebot von Microsoft, keine Zertifizierung und keine Lizenzberatung im Einzelfall. Die Gürtel sind eine Lernhilfe dieser Seite.</p>
<h2>Power Platform Dojo</h2>
<p>Power Platform Dojo findest du auf <a href="{dojo}" rel="noopener">powerplatformdojo.com</a>. Weitere Disziplinen: <a href="{copilot}" rel="noopener">copilot.ninja</a>, <a href="{lernpfade}" rel="noopener">Lernpfade</a> und <a href="{mentoring}" rel="noopener">Dojo Mentoring</a>.</p>
<h2>Fehler gefunden?</h2>
<p>Auf jeder Technik-Seite gibt es den Link «Fehler in dieser Frage melden». Oder schreib direkt an <a href="mailto:{kontakt}">{kontakt}</a>.</p>
<p>Wer Flows mit Begleitung lernen will: `, `<h1 id="h1">About the dojo</h1>
<p class="lead">The Power Platform Dojo for Power Automate tests and explains what the tips on powerplatformtip.com show. One question after another, from the first test to architecture.</p>
<h2>How it works</h2>
<ul class="arrow-list">
<li>Every technique starts with a quiz question. Guess first, then read: more sticks than with reading alone.</li>
<li>The solution explains every answer, including the wrong ones. Then follow a short explanation, the expression from the tip, when to use the technique and the most common mistake.</li>
<li>The step-by-step guide with screenshots is in the tip on powerplatformtip.com. Every technique links there.</li>
<li>The belt exam tells you where you stand. The license check gives an initial assessment and points you to checking existing usage rights.</li>
</ul>
<h2>Where the content comes from</h2>
<p>All questions come from the tips on powerplatformtip.com, almost all from the weekly #PowerPlatformTips by Marcel Lehmann, a few from community posts featured there. Only tips that are current after the last review make it into the dojo. License statements and limit numbers are based on Microsoft Learn, with a link on every page. If an explanation here is wrong, the tip is corrected first and the dojo after that.</p>
<p>Visits are counted without cookies; only totals without personal identifiers are stored. The request includes the page path and page title, but no query string or fragment. See the <a href="../datenschutz/">privacy notice</a> for details.</p>
<h2>What the dojo is not</h2>
<p>Not a Microsoft offering, not a certification and no licensing advice for individual cases. The belts are a learning aid of this website.</p>
<h2>Power Platform Dojo</h2>
<p>Find the Power Platform Dojo at <a href="{dojo}" rel="noopener">powerplatformdojo.com</a>. More disciplines: <a href="{copilot}" rel="noopener" hreflang="en">copilot.ninja</a>, <a href="{lernpfade}" rel="noopener">learning paths</a> and <a href="{mentoring}" rel="noopener">Dojo Mentoring</a>.</p>
<h2>Found an error?</h2>
<p>Every technique page has the link "Report an error in this question". Or write directly to <a href="mailto:{kontakt}">{kontakt}</a>.</p>
<p>If you want to learn flows with guidance: `, WERTE_RECHT())}<a href="${esc(kursUrl('ueber'))}" rel="noopener">${esc(KURS_NAME())}</a>${AUF_DEUTSCH()}.</p>
</div></div></main>`;
  seite('ueber/index.html', { seite: 'ueber', titel: T('Über das Dojo', 'About the dojo') + ` | ${TITEL_SUFFIX}`, haupt: ueber, beschreibung: T('Wie das Power Platform Dojo funktioniert, woher die Fragen kommen und was die Seite nicht ist.', 'How the Power Platform Dojo works, where the questions come from and what the site is not.') });

  const impressum = `<main id="main"><div class="wrap">
${krumenHtml(r, [[T('Impressum', 'Legal notice'), './']])}
<div class="prose sektion--eng">
${TF(`<h1 id="h1">Impressum</h1>
<h2>Anbieter</h2>
<address>Marcel Lehmann<br>Einzelfirma (Handelsname KMUpower)<br>Weidstrasse 1<br>8320 Fehraltorf<br>Schweiz</address>
<p>UID: CHE-296.591.945, im UID-Register erfasst seit 01.01.2023 (<a href="https://www.uid.admin.ch/Detail.aspx?uid_id=CHE-296.591.945" rel="noopener">Eintrag im UID-Register</a>).</p>
<p>E-Mail: <a href="mailto:{kontakt}">{kontakt}</a><br>Web: <a href="https://kmupower.com/" rel="noopener">kmupower.com</a></p>
<h2>Verantwortlich für den Inhalt</h2>
<p>Marcel Lehmann.</p>
<h2>Unabhängigkeit und Marken</h2>
<p>Microsoft und die Produktnamen der Power Platform (z. B. Power Apps, Power Automate, Copilot Studio) sind Marken der Microsoft-Unternehmensgruppe. Dies ist eine unabhängige Website von Marcel Lehmann. Sie wird nicht von Microsoft betrieben, gesponsert oder unterstützt.</p>
<h2>Haftung</h2>
<p>Ich prüfe die Inhalte sorgfältig und gegen die Microsoft-Dokumentation. Für Richtigkeit, Vollständigkeit und Aktualität übernehme ich keine Gewähr. Microsoft ändert Funktionen und Bedingungen. Verbindlich sind die verlinkten Quellen. Die Seite ersetzt keine Lizenz- oder Rechtsberatung.</p>
<h2>Links</h2>
<p>Diese Seite verlinkt auf Websites Dritter. Für deren Inhalte sind die jeweiligen Anbieter verantwortlich.</p>
<h2>Urheberrecht</h2>
<p>Die Ausdrücke aus den Tipps darfst du in deiner Organisation frei verwenden. Die übrigen Texte, Fragen und die Gestaltung dieser Seite darfst du nicht ohne Rücksprache als eigene veröffentlichen.</p>`, `<h1 id="h1">Legal notice</h1>
<h2>Provider</h2>
<address>Marcel Lehmann<br>Sole proprietorship (trade name KMUpower)<br>Weidstrasse 1<br>8320 Fehraltorf<br>Switzerland</address>
<p>UID: CHE-296.591.945, listed in the Swiss UID register since 01.01.2023 (<a href="https://www.uid.admin.ch/Detail.aspx?uid_id=CHE-296.591.945" rel="noopener">entry in the UID register</a>).</p>
<p>Email: <a href="mailto:{kontakt}">{kontakt}</a><br>Web: <a href="https://kmupower.com/" rel="noopener">kmupower.com</a></p>
<h2>Responsible for the content</h2>
<p>Marcel Lehmann.</p>
<h2>Independence and trademarks</h2>
<p>Microsoft and the Power Platform product names (for example Power Apps, Power Automate, Copilot Studio) are trademarks of the Microsoft group of companies. This is an independent website. It is not operated, sponsored or endorsed by Microsoft.</p>
<h2>Liability</h2>
<p>I check the content carefully and against the Microsoft documentation. I give no guarantee for accuracy, completeness or timeliness. Microsoft changes features and terms. The linked sources are authoritative. This website does not replace licensing or legal advice.</p>
<h2>Links</h2>
<p>This website links to third-party websites. Their providers are responsible for their content.</p>
<h2>Copyright</h2>
<p>You may use the expressions from the tips freely in your organization. You may not publish the other texts, questions or the design of this website as your own without asking first.</p>`, WERTE_RECHT())}
</div></div></main>`;
  seite('impressum/index.html', { seite: 'recht', titel: T('Impressum', 'Legal notice') + ` | ${TITEL_SUFFIX}`, haupt: impressum, beschreibung: T('Impressum des Flow Dojo: Angaben zu Marcel Lehmann, KMUpower, Kontakt und Hinweise zur Website.', 'Flow Dojo legal notice: details of Marcel Lehmann, KMUpower, contact information and website notices.') });

  const datenschutz = `<main id="main"><div class="wrap">
${krumenHtml(r, [[T('Datenschutz', 'Privacy'), './']])}
<div class="prose sektion--eng">
${render(lies(L === 'de' ? 'templates/datenschutz.html' : gibtEs(`templates/datenschutz.${L}.html`) ? `templates/datenschutz.${L}.html` : (fehler(`templates/datenschutz.${L}.html fehlt`), 'templates/datenschutz.en.html')), { kontakt: CFG.kontakt, stand: DATUM_ANZEIGE(CFG.recht_stand), utm_source: CFG.utm_source }, 'datenschutz')}
</div></div></main>`;
  seite('datenschutz/index.html', { seite: 'recht', titel: (T('Datenschutz', 'Privacy') === 'Privacy' && L !== 'en' ? `Privacy (${META[L].name})` : T('Datenschutz', 'Privacy')) + ` | ${TITEL_SUFFIX}`, haupt: datenschutz, beschreibung: T('Aufrufe werden ohne Cookies gezählt, gespeichert werden nur Summen ohne Personenbezug. Fortschritt und Sprachwahl bleiben im Browser.', 'Visits are counted without cookies; only totals without personal identifiers are stored. Progress and language choice stay in your browser.') });

  const b = BASIS_PFAD + PFX();
  seite('404.html', {
    seite: '404', absolut: true, titel: T('Seite nicht gefunden', 'Page not found') + ` | ${TITEL_SUFFIX}`, noindex: true, beschreibung: T('Diese Seite gibt es nicht.', 'This page does not exist.'),
    haupt: `<main id="main"><div class="wrap sektion">
${tusch('spaehen', 'tusch--404')}
<span class="label">${T('Fehler 404', 'Error 404')}</span>
<h1 id="h1">${T('Diese Seite gibt es nicht.', 'This page does not exist.')}</h1>
<p class="lead">${TF('Der Link ist falsch oder die Seite ist umgezogen. Eine Kurzadresse wie {kurz} führt direkt zur Technik zu diesem Tipp.', 'The link is wrong or the page has moved. A short link like {kurz} takes you straight to the technique for that tip.', { kurz: `${esc(KURZ_BASIS)}/${PFX()}158` })}</p>
<div class="knopf-reihe"><a class="knopf knopf--primaer" href="${b}techniken/">${T('Zu den Techniken', 'To the techniques')}</a><a class="knopf" href="${b}pruefung/">${T('Gürtelprüfung', 'Belt exam')}</a><a class="knopf knopf--leise" href="${b}">${T('Zur Startseite', 'To the home page')}</a></div>
</div></main>`
  });
}

function baueKurzadressen() {
  for (const t of SEITEN) {
    const ziel = `../techniken/${t.slug}/`;
    schreibe(`${PFX()}${t.tipp_nr}/index.html`, `<!doctype html>
<html lang="${LANG_HTML()}" data-seite="kurzadresse">
<head>
<meta charset="utf-8">
${GENERATOR}
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'none'">
<title>${esc(kurzerTitel(`${t.titel_de} | ${TITEL_SUFFIX}`))}</title>
<meta name="robots" content="noindex">
<link rel="canonical" href="${urlTechnik(t)}">
<meta http-equiv="refresh" content="0; url=${ziel}">
<link rel="icon" href="${praefix(PFX() + 'x/index.html')}favicon.svg" type="image/svg+xml">
</head>
<body>
<p><a href="${ziel}">${T('Zur Technik', 'To the technique')}: ${esc(t.titel_de)}</a></p>
<p>${T('Unabhängige Website, keine Verbindung zu Microsoft.', 'Independent website, not affiliated with Microsoft.')}</p>
</body>
</html>
`);
  }
}

// Guertel mitten im Satz: «im weissen Gürtel», «in the white belt», weitere Sprachen mit Artikel aus akk («la ceinture blanche»)
const GURT_IM_SATZ = (g) => (L === 'de' ? g.akk.replace(/^den /, '') : L === 'en' ? g.name.toLowerCase() : g.akk);
/* Texte der Skripte (tx('deutsch', 'english') in assets/js) fuer weitere Sprachen: assets/js/i18n-<code>.js aus data/i18n/<code>.json (js).
   Fehlt ein Text, bricht der Build ab. */
const JS_DATEIEN = ['assets/js/site.js', 'assets/js/pruefung.js', 'assets/js/premium.js'];
const JS_SCHLUESSEL = (() => {
  const aus = {};
  const str = String.raw`'((?:[^'\\]|\\.)*)'`;
  const re = new RegExp(String.raw`\btxf?\(` + str + ', ' + str, 'g');
  for (const f of JS_DATEIEN) for (const m of lies(f).matchAll(re)) aus[m[1].replace(/\\'/g, "'")] = m[2].replace(/\\'/g, "'");
  return aus;
})();
function baueI18nJs() {
  if (L === 'de' || L === 'en') return;
  const js = (I18N[L] || {}).js || {};
  const tx = {};
  for (const [de, en] of Object.entries(JS_SCHLUESSEL)) { if (typeof js[de] === 'string' && js[de]) tx[de] = js[de]; else ((UI_FEHLT[`${L}:js`] ||= {})[de] = en); }
  schreibe(`assets/js/i18n-${L}.js`, `/* Power Platform Dojo: Texte der Skripte auf ${META[L].name}. Erzeugt von scripts/build.mjs aus data/i18n/${L}.json, nicht hier bearbeiten. */\nwindow.FlowDojoI18n = ${JSON.stringify({ lang: L, typografie: META[L].typografie || '', guertel: GUERTEL.map(g => g.name), tx })};\n`);
}
/* Daten fuer Skripte, Kalender je Sprache (assets/data/*.json Deutsch, *-<code>.json weitere Sprachen) */
function baueDaten() {
  const sfx = L === 'de' ? '' : `-${L}`;
  schreibe(`assets/data/suche${sfx}.json`, JSON.stringify({ eintraege: SEITEN.map(t => ({ k: t.schluessel, nr: t.tipp_nr, titel: t.titel_de, g: t.guertel, slug: t.slug, s: [t.thema, ...(t.suchbegriffe || [])].join(' ') })) }));
  const folge = (daten.tag_reihenfolge || []).map(k => NACH_KEY[k]).filter(t => t && t.seite);
  schreibe(`assets/data/tag${sfx}.json`, JSON.stringify({ start: daten.tag_start, eintraege: folge.map(t => ({ k: t.schluessel, slug: t.slug, titel: t.titel_de, g: t.guertel, lizenz: t.lizenz, start: FUER_START(t), frage: t.quiz.frage, antworten: t.quiz.antworten })) }));
  const pool = POOL.map(t => ({ k: t.schluessel, g: t.guertel, frage: t.quiz.frage, antworten: t.quiz.antworten, richtig: t.quiz.richtig_index, erkl: (t.quiz.erklaerungen || [])[t.quiz.richtig_index] || '', url: t.seite ? `techniken/${t.slug}/` : mitUtm(t.tipp_url, `pruefung-${t.tipp_nr || 'artikel'}`), tipp: mitUtm(t.tipp_url, `pruefung-${t.tipp_nr || 'artikel'}`), titel: t.seite ? t.titel_de : tippLabel(t), tipp_label: tippLabel(t), seite: !!t.seite }));
  const guertel = GUERTEL.map(g => ({ nr: g.nr, farbe: g.farbe, name: g.name, akk: g.akk, satz: GURT_IM_SATZ(g), kurz: g.kurz, leitwort: g.leitwort, kann: g.kannst_du, hex: g.hex, naechste: SEITEN.filter(t => t.guertel === g.nr).slice(0, 3).map(t => ({ titel: t.titel_de, url: `techniken/${t.slug}/` })) }));
  schreibe(`assets/data/pool${sfx}.json`, JSON.stringify({ base: BL(), kurz: KURZ_BASIS + (L === 'de' ? '' : `/${L}`), je_guertel: PRUEF_JE_GUERTEL, richtig_praefix: T('Richtig', 'Correct'), dojo: { mentoring: POWERPLATFORM_MENTORING(), anmelden: POWERPLATFORM_MENTORING() + 'anmelden/', finden: POWERPLATFORM_MENTORING() + 'finden/' }, kurs: { einstieg: kursUrl('pruefung-einstieg'), fortgeschritten: kursUrl('pruefung-fortgeschritten'), name: KURS_NAME(), link_name: KURS_LINK_NAME(), status: KURS_STATUS, status_satz: kursStatusSatz(), starts: KURS_KUENFTIG }, workshops: WORKSHOPS.map(w => ({ datum: w.datum, titel: L === 'en' ? w.titel_en : w.titel_de, url: mitUtm(w.url, 'pruefung-workshop'), dauer: w.dauer })), guertel, fragen: pool }));

  const montag = (() => { const d = new Date(DATUM + 'T00:00:00Z'); do d.setUTCDate(d.getUTCDate() + 1); while (d.getUTCDay() !== 1); return d.toISOString().slice(0, 10).replace(/-/g, ''); })();
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//KMUpower//Power Platform Dojo//${L.toUpperCase()}`, 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT', `UID:flow-dojo-montag${L === 'de' ? '' : `-${L}`}@kmupower.com`,
    `DTSTAMP:${DATUM.replace(/-/g, '')}T000000Z`, `DTSTART:${montag}T083000`, 'DURATION:PT10M', 'RRULE:FREQ=WEEKLY;BYDAY=MO', `SUMMARY:${NAME}: ${T('eine Frage', 'one question')}`,
    `DESCRIPTION:${TF('Zehn Minuten, eine Frage zu Flows. Die Technik des Tages steht unter {url}', 'Ten minutes, one question about flows. The technique of the day is at {url}', { url: `${BL()}heute/` })}`, `URL:${BL()}heute/`, 'TRANSP:TRANSPARENT', 'END:VEVENT', 'END:VCALENDAR'];
  schreibe(`${PFX()}kalender/montag.ics`, ics.map(falte).join('\r\n') + '\r\n');
}
/* Sitemap (alle Sprachen mit hreflang), robots, llms.txt: einmal nach allen Sprachen */
function baueSitemap(indexierbar) {
  const alt = (p) => SPRACHEN.map(s => `    <xhtml:link rel="alternate" hreflang="${s}" href="${BASE_URL}${pfxVon(s)}${p}"/>`).join('\n') + `\n    <xhtml:link rel="alternate" hreflang="x-default" href="${BASE_URL}${p}"/>`;
  const url = (p, sprache) => `  <url>\n    <loc>${BASE_URL}${pfxVon(sprache)}${p}</loc>\n    <lastmod>${daten.stand}</lastmod>\n${alt(p)}\n  </url>`;
  const eintraege = [];
  for (const s of SPRACHEN) {
    const pfade = ['', 'pruefung/', 'premium/', 'techniken/', ...FARBEN.map(f => `guertel/${f}/`), 'ueber/', 'impressum/', 'datenschutz/', ...indexierbar[s].map(t => `techniken/${t.slug}/`)];
    eintraege.push(...pfade.map(p => url(p, s)));
  }
  schreibe('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${eintraege.join('\n')}\n</urlset>\n`);
  const regeln = ['Allow: /', `Disallow: ${BASIS_PFAD}templates/`, `Disallow: ${BASIS_PFAD}scripts/`, `Disallow: ${BASIS_PFAD}data/`, 'Content-Signal: search=yes, ai-train=yes, ai-retrieval=yes'];
  const BOTS = ['Googlebot', 'Googlebot-Image', 'Bingbot', 'Slurp', 'DuckDuckBot', 'Applebot', 'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-User', 'Claude-SearchBot', 'Claude-Web', 'anthropic-ai', 'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'Applebot-Extended', 'Amazonbot', 'meta-externalagent', 'cohere-ai', 'MistralAI-User', 'CCBot'];
  schreibe('robots.txt', [`# ${NAME}: robots.txt (erzeugt von scripts/build.mjs)`, '# Inhalte frei fuer Suche, KI-Training und KI-Antworten (contentsignals.org).', '# Die Content-Signal-Zeile steht in jeder Gruppe, weil ein Crawler nach RFC 9309 nur seine eigene Gruppe liest.', '',
    'User-agent: *', ...regeln, '', ...BOTS.flatMap(b => [`User-agent: ${b}`, ...regeln, '']), `Sitemap: ${BASE_URL}sitemap.xml`, '', `# Uebersicht fuer KI-Antwortsysteme: ${BASE_URL}llms.txt`, ''].join('\n'));
  // IndexNow: Schluesseldatei im Stamm (Key ist oeffentlich), CNAME aus domain
  if (CFG.indexnow_key) { if (!/^[a-f0-9]{32}$/.test(CFG.indexnow_key)) fehler('indexnow_key: 32 Hexzeichen'); schreibe(`${CFG.indexnow_key}.txt`, CFG.indexnow_key); }
  if (CFG.domain && new URL(BASE_URL).hostname === CFG.domain) schreibe('CNAME', CFG.domain + '\n');
  setzeSprache('de');
  const de = [`# ${NAME} · ${ZUSATZ}`, '', `> Fragen, Erklärungen und Gürtelweg für Flows in Power Automate, auf Deutsch, Englisch, Französisch und Italienisch. Jede Technik beruht auf einem Tipp von powerplatformtip.com und verlinkt ihn. Lizenzangaben mit Quelle bei Microsoft Learn. Unabhängige Website von Marcel Lehmann (KMUpower), keine Verbindung zu Microsoft.`, '',
    '## Seiten', '', `- [Gürtelprüfung](${BASE_URL}pruefung/): Selbsttest von Weiss bis Schwarz mit Meisterprüfung`, `- [Lizenz-Check](${BASE_URL}premium/): Reicht die Lizenz aus Microsoft 365?`, `- [Alle Techniken](${BASE_URL}techniken/): nach Gürtel geordnet`, `- [Über](${BASE_URL}ueber/): Methode und Herkunft der Fragen`, '',
    'Aufrufe werden ohne Cookies gezählt, gespeichert werden nur Summen ohne Personenbezug. Die Zählanfrage enthält Seitenpfad und Seitentitel, aber keine Query-Zeichenfolge und kein Fragment. Details: ' + BASE_URL + 'datenschutz/', '', '## Techniken', '', ...SEITEN.map(t => `- [${t.titel_de}](${urlTechnik(t)}): ${GUERTEL[t.guertel - 1].name}, ${t.lizenz === 'premium' ? 'Premium' : 'Standard'}. Grundlage: ${t.tipp_url}`), ''];
  // Weitere Sprachen: gleicher Aufbau, Texte ueber T() (Englisch im Code, sonst data/i18n/<code>.json)
  const weitere = SPRACHEN.filter(sp => sp !== 'de').flatMap(sp => {
    setzeSprache(sp);
    const b = BL();
    return [`## ${META[sp].name}`, '', `- [${T('Startseite', 'Home')}](${b}): ${T('Fassung auf Deutsch', 'English version')}`, `- [${T('Gürtelprüfung', 'Belt exam')}](${b}pruefung/): ${T('Selbsttest von Weiss bis Schwarz mit Meisterprüfung', 'self-assessment from white to black with master exam')}`, `- [${T('Lizenz-Check', 'License check')}](${b}premium/): ${T('Reicht die Lizenz aus Microsoft 365?', 'is the license from Microsoft 365 enough?')}`, `- [${T('Alle Techniken', 'All techniques')}](${b}techniken/): ${T('nach Gürtel geordnet', 'ordered by belt')}`, '',
      T('Aufrufe werden ohne Cookies gezählt, gespeichert werden nur Summen ohne Personenbezug. Die Zählanfrage enthält Seitenpfad und Seitentitel, aber keine Query-Zeichenfolge und kein Fragment. Details: ', 'Visits are counted without cookies; only totals without personal identifiers are stored. Count requests include the page path and page title, but no query string or fragment. Details: ') + b + 'datenschutz/', '', ...SEITEN.map(t => `- [${t.titel_de}](${urlTechnik(t)}): ${GUERTEL[t.guertel - 1].name}, ${t.lizenz === 'premium' ? 'Premium' : 'Standard'}. ${T('Grundlage', 'Based on')}: ${t.tipp_url}`), ''];
  });
  schreibe('llms.txt', [...de, ...weitere].join('\n'));
}
function falte(zeile) {
  if (Buffer.byteLength(zeile, 'utf8') <= 75) return zeile;
  const teile = []; let rest = zeile;
  while (Buffer.byteLength(rest, 'utf8') > 74) { let n = 74; while (Buffer.byteLength(rest.slice(0, n), 'utf8') > 74) n--; teile.push(rest.slice(0, n)); rest = rest.slice(n); }
  teile.push(rest);
  return teile.join('\r\n ');
}
function baueBilder() {
  // Favicon: Kopf von Tusch wie copilot.ninja, Hintergrund im Papierton dieser Seite
  if (L === 'de') schreibe('favicon.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="20 -4 96 96"><rect x="20" y="-4" width="96" height="96" rx="16" fill="#EDF2F9"/><path fill="#B4301A" d="M89 27l21-8-2 8-17 6zM90 34h22l-3 6-18-2z"/><path fill="#15171B" d="M24 152l2.6-20 .4-20q1-28 3-50c1-26 14-48 36-53l18-3q-4 8 4 18c6 10 7 28 5 46q4 34 7 82z"/><path fill="#EDF2F9" d="M31 38l62-5 1 13-63 5z"/><path fill="none" stroke="#15171B" stroke-width="4.2" stroke-linecap="round" d="M46 44.6h9M68 42.4h9"/></svg>\n`);
  const schrift = "Bahnschrift, 'Arial Narrow', sans-serif";
  // Vorschaubilder im Farbton dieser Seite (16.10.2026), mit Tusch wie bei copilot.ninja. Tusch traegt den Guertel der Karte.
  const tuschFarben = (hex) => `.t-koerper{fill:#15171B}.t-gesicht{fill:#EDF2F9}.t-augen{fill:none;stroke:#15171B;stroke-width:3.6;stroke-linecap:round}.t-band,.t-pinsel-spitze{fill:#B4301A}.t-guertel,.t-guertel-enden{fill:${hex};stroke:#6E7C93;stroke-width:1.2;stroke-linejoin:round}.t-pinsel-stiel{fill:none;stroke:#15171B;stroke-width:3;stroke-linecap:round}.t-hand{fill:#15171B}.t-rolle,.t-strich{display:none}`;
  const tuschSvg = (hex) => `<style>${tuschFarben(hex)}</style>` + partial('tusch').replace(/<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  const karteSvg = (titel1, titel2, unter, hex) => `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<rect width="1200" height="630" fill="#EDF2F9"/>
${BAND_HEX.map((c, i) => `<rect x="${i * (1200 / 7)}" y="604" width="${1200 / 7 + 1}" height="26" fill="${c}"/>`).join('')}
<rect x="0" y="603" width="1200" height="1.5" fill="#6E7C93"/>
<rect x="0" y="0" width="1200" height="8" fill="#0F5BB5"/>
<text x="80" y="112" font-family="${schrift}" font-weight="600" font-size="38" fill="#15171B">Power Platform Dojo</text>
<text x="80" y="152" font-family="${schrift}" font-weight="700" font-size="26" letter-spacing="3" fill="#0F5BB5">POWER AUTOMATE</text>
<text x="76" y="270" font-family="${schrift}" font-weight="700" font-size="104" letter-spacing="-2" fill="#15171B">${titel1}</text>
<text x="76" y="380" font-family="${schrift}" font-weight="700" font-size="104" letter-spacing="-2" fill="#15171B">${titel2}</text>
<path d="M80 404C190 394 300 392 420 398" fill="none" stroke="#B4301A" stroke-width="12" stroke-linecap="round"/>
<text x="80" y="490" font-family="'Segoe UI', system-ui, sans-serif" font-size="34" fill="#4A5160">${unter}</text>
<g transform="translate(862 150) scale(2.55)">${tuschSvg(hex)}</g>
</svg>
`;
  const startKarte = karteSvg(esc(T('Welcher', 'Which')), esc(T('Flow-Gürtel?', 'flow belt?')), esc(T('Fragen und Erklärungen zu Flows, auf Deutsch.', 'Questions and explanations on flows.')), '#FBFAF5');
  schreibe(L === 'de' ? 'og-image.svg' : `assets/img/${L}/og-image.svg`, startKarte);
  // Zeile 1 erstes Wort des Guertelnamens, Zeile 2 der Rest (Weisser | Gürtel, White | belt, Ceinture | blanche, Cintura | bianca)
  for (const g of GUERTEL) { const w = g.name.split(' '); schreibe(`assets/img/${PFX()}guertel-${g.farbe}.svg`, karteSvg(esc(w[0]), esc(w.slice(1).join(' ')), esc(kuerze(g.erreicht_satz, 54)), g.hex)); }
}
// Kuerzen an der Wortgrenze mit «…» (Unterzeile der Vorschaubilder, 54 Zeichen enden vor Tusch)
function kuerze(text, max) {
  const s = String(text || '');
  if (s.length <= max) return s;
  const schnitt = s.slice(0, max - 1).replace(/\s+\S*$/, '').replace(/[\s,;:.]+$/, '');
  return schnitt + '…';
}
function minifiziere(css) {
  const strings = [];
  let s = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, (m) => { strings.push(m); return `\u0000${strings.length - 1}\u0000`; });
  s = s.replace(/\s+/g, ' ').replace(/\s*([{};,>])\s*/g, '$1').replace(/:\s+/g, ':').replace(/;}/g, '}').trim();
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => strings[Number(i)]);
}
function baueCss() {
  const css = lies('templates/css/site.css');
  if (/@import|url\((?!["']?(data:|\.\.\/fonts\/[\w-]+\.woff2["']?\)))/.test(css)) fehler('site.css: @import oder fremde url() nicht erlaubt');
  schreibe('assets/css/site.css', `/* Power Platform Dojo. Quelle: templates/css/site.css (nicht hier bearbeiten) */\n${minifiziere(css)}\n`);
}

/* Abschlusspruefung */
function allesHtml(d = '') {
  const aus = [];
  for (const f of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
    const rel = d ? `${d}/${f.name}` : f.name;
    if (f.isDirectory()) { if (!/^(\.git|_recherche|templates|node_modules|scripts|data)$/.test(f.name)) aus.push(...allesHtml(rel)); }
    else if (f.name.endsWith('.html')) aus.push(rel);
  }
  return aus;
}
function abschluss() {
  for (const rel of allesHtml()) {
    const html = lies(rel);
    const wo = `Prüfung ${rel}`;
    const kurz = /data-seite="kurzadresse"/.test(html);
    if (!html.includes(GENERATOR)) { warnung(`${wo}: nicht vom Build erzeugt`); continue; }
    if (!/(^|\/)404\.html$/.test(rel) && /\s(href|src)="\/(?!\/)/.test(html)) fehler(`${wo}: absoluter Pfad`);
    for (const m of html.matchAll(/<(script|link)\b[^>]*>/g)) {
      const u = (m[0].match(/\s(?:src|href)="([^"]+)"/) || [])[1];
      if (!u || /rel="(canonical|alternate)"/.test(m[0])) continue;
      if (/^(https?:)?\/\//.test(u)) fehler(`${wo}: fremde Quelle ${u}`);
    }
    if (/<[a-z][^>]*\sstyle=/i.test(html)) fehler(`${wo}: style-Attribut`);
    if (/<[a-z][^>]*\son[a-z]+=/i.test(html)) fehler(`${wo}: on…-Attribut`);
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) if (!/\ssrc=/.test(m[1]) && !/application\/ld\+json/.test(m[1]) && m[2].trim()) fehler(`${wo}: Inline-Skript`);
    if (!/Content-Security-Policy/.test(html)) fehler(`${wo}: CSP fehlt`);
    if (TESTPHASE && !/name="robots" content="noindex"/.test(html)) fehler(`${wo}: Testphase ohne noindex`);
    if (/class="vorschau-banner"/.test(html)) fehler(`${wo}: Vorschau-Banner`);
    const titel = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
    if (!titel) fehler(`${wo}: <title> fehlt`);
    if (/Power Automate/i.test(titel)) fehler(`${wo}: «Power Automate» im <title>`);
    if (!kurz) {
      const n = (html.match(/<h1[\s>]/g) || []).length; if (n !== 1) fehler(`${wo}: ${n} statt genau ein <h1>`);
      const sichtbar = html.replace(/<script[\s\S]*?<\/script>/g, '');
      const ids = new Set();
      for (const m of sichtbar.matchAll(/\sid="([^"]+)"/g)) { if (ids.has(m[1])) fehler(`${wo}: id «${m[1]}» doppelt`); ids.add(m[1]); }
      if (!/(^|\/)404\.html$/.test(rel)) for (const sp of [...SPRACHEN, 'x-default']) if (!html.includes(`hreflang="${sp}" href=`)) fehler(`${wo}: hreflang ${sp} fehlt`);
      const sp = SPRACHEN.find(x => x !== 'de' && rel.startsWith(`${x}/`)) || 'de';
      if (!html.includes(`<html lang="${META[sp].html}"`)) fehler(`${wo}: lang-Attribut nicht ${META[sp].html}`);
      for (const x of SPRACHEN) if (!html.includes(`data-sprache="${x}"`)) fehler(`${wo}: Sprachwahl ohne ${x}`);
      if (!/data-sprache=/.test(html)) fehler(`${wo}: Sprachumschalter fehlt`);
    }
    const text = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ');
    if (/[\u2013\u2014]/.test(text)) fehler(`${wo}: Gedankenstrich im Text`);
    if (/ - /.test(text.replace(/\s+/g, ' '))) fehler(`${wo}: « - » im Text`);
    if (/\u00df/.test(text)) fehler(`${wo}: Eszett im Text`);
    if (/\p{Extended_Pictographic}/u.test(text)) fehler(`${wo}: Emoji im Text`);
    if (/Entwurf|Prüfstempel|Geprüft am/i.test(text)) fehler(`${wo}: Entwurf- oder Prüfhinweis`);
    // Deutsche Reste auf anderen Sprachseiten (Sprachwahl «Deutsch», Ortsnamen und Kursname ausgenommen)
    const fremd = SPRACHEN.find(x => x !== 'de' && rel.startsWith(`${x}/`));
    if (fremd && /[äöüÄÖÜ]/.test(text.replace(/Gürtel|Fehraltorf|Zürich/g, ''))) warnung(`${wo}: Umlaut auf Seite ${fremd} (deutscher Rest?)`);
  }
  for (const f of SPRACHEN.flatMap(sp => ['pool', 'tag', 'suche'].map(n => `assets/data/${n}${sp === 'de' ? '' : `-${sp}`}.json`))) {
    if (!gibtEs(f)) { fehler(`${f} fehlt`); continue; }
    const s = lies(f);
    if (/[\u2013\u2014\u00df]/.test(s) || /\p{Extended_Pictographic}/u.test(s)) fehler(`${f}: Gedankenstrich, Eszett oder Emoji`);
  }
  const groesse = (f) => gibtEs(f) ? fs.statSync(path.join(ROOT, f)).size / 1024 : 0;
  for (const [f, kb] of Object.entries({ 'assets/css/site.css': 30, 'assets/js/site.js': 20, 'assets/js/pruefung.js': 16, 'assets/js/premium.js': 6, 'index.html': 40 })) if (groesse(f) > kb) warnung(`Budget: ${f} ${groesse(f).toFixed(1)} KB, geplant ${kb} KB`);
}

/* Ablauf */
for (const s of SPRACHEN) { setzeSprache(s); validiere(); }
const indexierbar = {};
const zahlen = {};
if (!fehlerListe.length && MODUS !== 'pruefen') {
  baueCss();
  for (const s of SPRACHEN) {
    setzeSprache(s);
    baueBilder();
    baueStart();
    baueWand();
    indexierbar[s] = SEITEN.filter((t, i) => baueTechnik(t, i));
    baueHeute();
    bauePruefung();
    bauePremium();
    GUERTEL.forEach(baueGuertel);
    baueDojo();
    baueRecht();
    baueKurzadressen();
    baueDaten();
    baueI18nJs();
  }
  baueSitemap(indexierbar);
  abschluss();
}
// Fehlende Uebersetzungen der Oberflaeche (Schluessel = deutscher Text, Wert = Englisch als Vorlage)
const UI_DATEI = (ARGS.find(a => a.startsWith('--ui-fehlend=')) || '').slice(13);
if (UI_DATEI) fs.writeFileSync(path.resolve(UI_DATEI), JSON.stringify(UI_FEHLT, null, 1));
if (MODUS !== 'pruefen' && !fehlerListe.length) for (const sp of WEITERE) {
  const ui = Object.keys(I18N[sp].ui || {}).filter(k => !(UI_GENUTZT[sp] || new Set()).has(k));
  const js = Object.keys(I18N[sp].js || {}).filter(k => !(k in JS_SCHLUESSEL));
  if (ui.length || js.length) warnung(`data/i18n/${sp}.json: ungenutzte Schlüssel, ui ${ui.length}, js ${js.length} (${[...ui, ...js].join(" | ").slice(0, 400)})`);
}
for (const [sp, fehlt] of Object.entries(UI_FEHLT)) fehler(`data/i18n/${sp.slice(0, 2)}.json: ${Object.keys(fehlt).length} Texte fehlen in «${sp.endsWith(':js') ? 'js' : 'ui'}» (Liste mit --ui-fehlend=<datei>), z. B. «${Object.keys(fehlt)[0].slice(0, 60)}»`);
setzeSprache('de');
console.log(`\nPower Platform Dojo Build, Modus ${MODUS}, Datum ${DATUM}, Sprachen ${SPRACHEN.join(', ')}`);
console.log(`Tipps: ${ALLE.length}, Pool ${POOL.length}, Technik-Seiten ${SEITEN.length}, Prüfung ${PRUEF_ANZAHL()} Fragen`);
console.log(`Pool je Gürtel: ${GUERTEL.map(g => `${g.kurz} ${POOL.filter(t => t.guertel === g.nr).length}`).join(', ')}`);
const ausgeschlossen = daten.techniken.filter(t => t.pool_ausschluss);
if (ausgeschlossen.length) console.log(`Ausgeschlossen: ${ausgeschlossen.map(t => t.schluessel).join(', ')}`);
SEITEN.forEach(t => { t._woerter = eigeneWoerter(t); });
const unter = SEITEN.filter(t => t._woerter < MIN_WOERTER_INDEX);
console.log(`Eigener Inhalt je Technik: ${Math.min(...SEITEN.map(t => t._woerter || 0))} bis ${Math.max(...SEITEN.map(t => t._woerter || 0))} Wörter, unter ${MIN_WOERTER_INDEX}: ${unter.length ? unter.map(t => t.tipp_nr).join(', ') : 'keine'}`);
if (geschrieben.length) console.log(`Geschrieben: ${geschrieben.length} Dateien, davon ${geschrieben.filter(f => f.endsWith('.html')).length} HTML-Seiten`);
if (warnListe.length) { console.log(`\nWarnungen (${warnListe.length}):`); warnListe.forEach(w => console.log('  - ' + w)); }
if (fehlerListe.length) { console.log(`\nFehler (${fehlerListe.length}):`); fehlerListe.forEach(f => console.log('  - ' + f)); process.exit(1); }
console.log('\nOK');
