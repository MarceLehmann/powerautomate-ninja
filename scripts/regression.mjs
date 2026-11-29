#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const auslassen = new Set(['node_modules', '.git', 'reviews', 'templates']);
const sprachen = new Set(['de', 'fr', 'it', 'en', 'x-default']);
const befunde = new Map();
const lesen = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function melde(kategorie, text) {
  if (!befunde.has(kategorie)) befunde.set(kategorie, new Set());
  befunde.get(kategorie).add(text);
}

function* inventar(ordner = '') {
  for (const eintrag of fs.readdirSync(path.join(ROOT, ordner), { withFileTypes: true })) {
    const rel = path.posix.join(ordner, eintrag.name);
    if (eintrag.isFile()) yield rel;
    else if (eintrag.isDirectory() && !auslassen.has(eintrag.name)) yield* inventar(rel);
  }
}

const dateien = new Set(inventar());
const config = dateien.has('site.config.json') ? JSON.parse(lesen('site.config.json')) : {};
const domain = (dateien.has('CNAME') && lesen('CNAME').trim()) || config.domain;
if (!domain && !config.base_url) throw new Error('Website-Domain fehlt in CNAME und site.config.json');
const basis = new URL(config.base_url || `https://${domain}/`);
if (domain) basis.host = domain;
const sitemapUrl = new URL('sitemap.xml', basis);

function alsUrl(wert, bezug) {
  if (!wert?.trim()) return null;
  try { return new URL(wert, bezug); } catch { return null; }
}

function lokal(url) {
  return url && ['https:', 'http:'].includes(url.protocol) && url.host === basis.host;
}

function zieldatei(url, mitIndex = true) {
  if (!lokal(url) || !url.pathname.startsWith(basis.pathname)) return null;
  let rel;
  try { rel = decodeURIComponent(url.pathname.slice(basis.pathname.length)); } catch { return null; }
  if (dateien.has(rel)) return rel;
  if (!mitIndex) return null;
  const index = path.posix.join(rel, 'index.html');
  return dateien.has(index) ? index : null;
}

function dekodiere(text) {
  const namen = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', ndash: '\u2013', mdash: '\u2014', szlig: '\u00df' };
  return text.replace(/&(?:#(\d+);?|#[xX]([\da-fA-F]+);?|(amp|quot|apos|lt|gt|ndash|mdash|szlig);)/g,
    (fund, dezimal, hex, name) => {
      if (name) return namen[name];
      const code = dezimal ? Number(dezimal) : parseInt(hex, 16);
      return code <= 0x10ffff ? String.fromCodePoint(code) : fund;
    });
}

function attribute(quelle) {
  const werte = Object.create(null);
  for (const [, name, doppelt, einfach, frei] of quelle.matchAll(/([^\s/=>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    werte[name.toLowerCase()] ??= dekodiere(doppelt ?? einfach ?? frei ?? '');
  }
  return werte;
}

function liesHtml(html) {
  const daten = { titel: 0, h1: 0, text: '', fuss: '', canonicals: [], alternativen: [], assets: [] };
  let kopf = false, fuss = false, svgTiefe = 0;
  const tokens = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<(\/?)([a-z][\w:-]*)((?:[^"'<>]|"[^"]*"|'[^']*')*)>|([^<]+|<)/gi;
  let token;
  while ((token = tokens.exec(html))) {
    const [, ende, tag, roh, text] = token;
    if (text && !kopf) {
      const inhalt = dekodiere(text);
      daten.text += inhalt;
      if (fuss) daten.fuss += inhalt;
    }
    if (!tag) continue;
    const name = tag.toLowerCase();
    if (name === 'head') kopf = !ende;
    if (name === 'footer') fuss = !ende;
    if (name === 'svg' && !roh.endsWith('/')) svgTiefe += ende ? -1 : 1;
    if (ende) continue;
    if (name === 'title' && !svgTiefe) daten.titel++;
    if (name === 'h1') daten.h1++;
    const attr = attribute(roh);
    const rel = (attr.rel || '').toLowerCase().split(/\s+/);
    if (name === 'html') daten.sprache = attr.lang?.toLowerCase().split('-')[0];
    if (kopf && name === 'base' && attr.href) daten.basis ??= attr.href;
    if (name === 'meta') {
      if (attr['http-equiv']?.toLowerCase() === 'refresh') daten.stub = true;
      if (attr.name?.toLowerCase() === 'robots' && /(?:^|[\s,])(?:noindex|none)(?=$|[\s,])/i.test(attr.content)) daten.noindex = true;
    }
    if (name === 'link' && rel.includes('canonical')) daten.canonicals.push(attr.href);
    if (name === 'link' && rel.includes('alternate') && attr.hreflang !== undefined) {
      daten.alternativen.push({ code: attr.hreflang.toLowerCase(), href: attr.href });
    }
    for (const art of ['src', 'href']) {
      if (attr[art] === undefined) continue;
      const asset = (art === 'src' && ['img', 'script'].includes(name)) || name === 'image' ||
        (name === 'link' && (rel.some(wert => ['icon', 'stylesheet', 'modulepreload'].includes(wert)) ||
          (rel.includes('preload') && ['image', 'script', 'style'].includes(attr.as))));
      if (asset || /\.(?:apng|avif|bmp|css|gif|ico|jpe?g|m?js|png|svgz?|tiff?|webp)$/i.test(attr[art].split(/[?#]/)[0])) {
        daten.assets.push(attr[art]);
      }
    }
    if (['script', 'style', 'template'].includes(name)) {
      const schluss = new RegExp(`</${name}\\s*>`, 'ig');
      schluss.lastIndex = tokens.lastIndex;
      tokens.lastIndex = schluss.exec(html) ? schluss.lastIndex : html.length;
    }
  }
  return daten;
}

function sitemapEintraege(xml, kategorie) {
  const urls = new Set();
  xml = xml.replace(/<!--[\s\S]*?-->/g, '');
  if (!/<urlset\b[^>]*>[\s\S]*<\/urlset\s*>/.test(xml)) melde(kategorie, 'sitemap.xml: urlset fehlt oder ist unvollständig');
  for (const [, eintrag] of xml.matchAll(/<url\b[^>]*>([\s\S]*?)<\/url\s*>/g)) {
    const adresse = dekodiere((eintrag.match(/<loc\s*>([^<]*)<\/loc\s*>/)?.[1] || '').trim());
    const url = alsUrl(adresse);
    if (!lokal(url) || !url.pathname.startsWith(basis.pathname)) melde(kategorie, `sitemap.xml: ungültige Zieladresse «${adresse}»`);
    else urls.add(url.href);
  }
  return urls;
}

const seiten = new Map();
let stubs = 0;
for (const rel of dateien) {
  if (!/\.html$/i.test(rel)) continue;
  const daten = liesHtml(lesen(rel));
  if (daten.stub) { stubs++; continue; }
  const url = new URL(rel.split('/').map(encodeURIComponent).join('/').replace(/(^|\/)index\.html$/, '$1'), basis);
  const bezug = alsUrl(daten.basis, url) || url;
  const ist404 = path.posix.basename(rel) === '404.html';
  for (const [tag, anzahl] of [['title', daten.titel], ['h1', daten.h1]]) {
    if (anzahl !== 1 && !(ist404 && anzahl === 0)) melde('Seitenstruktur', `${rel}: ${anzahl} statt 1 <${tag}>`);
  }
  if (!daten.noindex && !daten.canonicals.length) melde('Canonical', `${rel}: Canonical fehlt`);
  for (const href of daten.canonicals) {
    if (!lokal(alsUrl(href)) || !/^https?:\/\//i.test(href)) melde('Canonical', `${rel}: «${href || ''}» ist keine absolute URL auf ${basis.host}`);
  }
  if (/[\u2013\u2014]/.test(daten.text)) melde('Sichtbarer Text', `${rel}: Gedankenstrich`);
  if (/[\u00df\u1e9e]/.test(daten.text)) melde('Sichtbarer Text', `${rel}: Eszett`);
  if (!/Microsoft/i.test(daten.fuss)) melde('Footer', `${rel}: Hinweis auf Microsoft fehlt`);
  for (const href of new Set(daten.assets)) {
    const ziel = alsUrl(href, bezug);
    if (!ziel || (lokal(ziel) && !zieldatei(ziel, false))) melde('Ressourcen', `${rel}: «${href}» zeigt auf keine Datei`);
  }
  const alternativen = daten.alternativen.map(({ code, href }) => ({ code, href, ziel: zieldatei(alsUrl(href, bezug)) }));
  seiten.set(rel, { url, noindex: daten.noindex, sprache: daten.sprache, alternativen });
}

for (const [rel, { alternativen, sprache }] of seiten) {
  if (alternativen.length && !alternativen.some(link => link.code === 'x-default')) melde('Hreflang', `${rel}: x-default fehlt`);
  for (const { code, href, ziel } of alternativen) {
    if (!sprachen.has(code)) melde('Hreflang', `${rel}: Sprachcode «${code}» nicht erlaubt`);
    if (!seiten.has(ziel)) melde('Hreflang', `${rel}: ${code} verweist auf keine Zielseite (${href || 'href fehlt'})`);
    else if (!seiten.get(ziel).alternativen.some(link => link.ziel === rel && (!sprache || link.code === sprache))) {
      melde('Hreflang', `${rel}: Rückverweis${sprache ? ` für ${sprache}` : ''} fehlt auf ${ziel}`);
    }
  }
}

let sitemap;
if (!dateien.has('sitemap.xml')) melde('Sitemap', 'sitemap.xml fehlt');
else {
  sitemap = sitemapEintraege(lesen('sitemap.xml'), 'Sitemap');
  for (const href of sitemap) if (!zieldatei(new URL(href))) melde('Sitemap', `${href}: Datei fehlt`);
  for (const [rel, { url, noindex }] of seiten) {
    if (!noindex && !sitemap.has(url.href)) melde('Sitemap', `${rel}: indexierbare Seite fehlt in der Sitemap`);
  }
}
if (!dateien.has('llms.txt')) melde('Crawlerdateien', 'llms.txt fehlt');
if (!dateien.has('robots.txt')) melde('Crawlerdateien', 'robots.txt fehlt');
else if (![...lesen('robots.txt').matchAll(/^\s*Sitemap:[ \t]*([^\s#]+)[ \t]*(?:#.*)?\r?$/gim)].some(([, href]) => alsUrl(href)?.href === sitemapUrl.href)) {
  melde('Crawlerdateien', `robots.txt: Verweis auf ${sitemapUrl.href} fehlt`);
}

async function liveAbruf(url, mitInhalt = false) {
  try {
    const antwort = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
    if (antwort.status === 200 && mitInhalt) return await antwort.text();
    if (antwort.status !== 200) melde('Live', `${url}: HTTP ${antwort.status}`);
    await antwort.body?.cancel();
  } catch (fehler) { melde('Live', `${url}: ${fehler.message}`); }
}

if (process.argv.includes('--live')) {
  const xml = await liveAbruf(sitemapUrl, true);
  if (xml !== undefined) {
    const urls = sitemapEintraege(xml, 'Live');
    const aktiv = new Set();
    for (const url of urls) {
      if (aktiv.size === 4) await Promise.race(aktiv);
      await pause(150);
      const abruf = liveAbruf(url).finally(() => aktiv.delete(abruf));
      aktiv.add(abruf);
    }
    await Promise.all(aktiv);
    console.log(`Live geprüft: ${urls.size} Sitemap-URLs`);
  }
}

console.log(`Lokal geprüft: ${seiten.size} Seiten, ${stubs} Weiterleitungen übersprungen, ${sitemap?.size ?? 0} Sitemap-URLs`);
for (const [kategorie, liste] of befunde) {
  console.log(`${kategorie} (${liste.size}):`);
  for (const text of [...liste].sort()) console.log(`  ${text}`);
}
if (befunde.size) process.exitCode = 1;
else console.log('OK, keine Befunde');
