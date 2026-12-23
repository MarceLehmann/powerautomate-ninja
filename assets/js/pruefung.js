/* Power Platform Dojo (Power Automate): Guertelpruefung. Zwei Fragen je Guertel von Weiss bis Schwarz (je_guertel in pool.json), die Fragen zu Schwarz sind die Meisterpruefung.
   Bestanden ist ein Guertel, wenn alle seine Fragen richtig sind. Zwei falsche im selben Guertel beenden die Pruefung.
   Ergebnis ist der hoechste Guertel, bis zu dem alle Guertel bestanden sind. Das Ergebnisbild entsteht lokal im Browser.
   Sobald die Pruefung beendet ist (letzte Antwort gegeben oder Abbruch), zaehlt GoatCounter einmal das Ereignis pruefung-beendet/<guertelfarbe> (Entscheid 3 vom 14.11.2026), die Anzeige folgt erst beim Klick auf «Zum Ergebnis». */
(function () {
  'use strict';
  var F = window.FlowDojo, d = document, R = F ? F.R : (d.documentElement.getAttribute('data-r') || '');
  var LR = F ? F.LR : R, tx = F ? F.tx : function (de) { return de; }, txf = F ? F.txf : function (de) { return de; }, SFX = F ? F.SFX : '';
  /* Kurssatz: naechster Start aus pool.json (Kursquelle), erst hier mit dem heutigen Datum gewaehlt, damit er nach dem Start nicht veraltet */
  function kursSatz() {
    var k = (daten && daten.kurs) || {}, heute = F ? F.heuteIso() : new Date().toISOString().slice(0, 10);
    var naechster = (k.starts || []).filter(function (s) { return s >= heute; })[0];
    if (naechster) return txf('Der nächste Kurs startet am {datum}, Anmeldung auf der Kursseite.', 'The next course starts on {datum}, registration is on the course page.', { datum: F ? F.datumCH(naechster) : naechster });
    return k.status === 'warteliste' ? (k.status_satz || '') : tx('Termine und Anmeldung findest du auf der Kursseite.', 'Dates and registration are on the course page.');
  }
  /* Naechster Gratis-Workshop (Dojo-Plan 22.12.2026, Massnahme 4): ein naechster Schritt, darunter klein die Kurszeile. Termine aus pool.json (workshops.json der Academy), gewaehlt mit dem heutigen Datum */
  function workshopBlock() {
    var heute = F.heuteIso(), w = ((daten && daten.workshops) || []).filter(function (x) { return x.datum >= heute; })[0];
    if (!w) return '';
    return '<h3>' + tx('Dein nächster Schritt', 'Your next step') + '</h3><p>' + txf('Der nächste Gratis-Workshop: {titel}, am {datum}, {dauer} Minuten live online, auf Deutsch.', 'The next free workshop: {titel}, on {datum}, {dauer} minutes live online, in German.', { titel: '<a href="' + esc(w.url) + '" rel="noopener">' + esc(w.titel) + '</a>', datum: F.datumCH(w.datum), dauer: esc(w.dauer) }) + '</p>' +
      '<p class="knopf-reihe"><a class="knopf knopf--primaer" href="' + esc(w.url) + '" rel="noopener">' + tx('Zum Workshop anmelden', 'Register for the workshop') + '</a></p>';
  }
  var box = d.querySelector('[data-pruefung]'), start = d.querySelector('[data-pruefung-start]');
  if (!box || !start || !F) return;
  var esc = F.esc, BUCHST = ['A', 'B', 'C'], daten = null, fragen = [], idx = 0, log = [], falsch = {}, bildUrl = null, gezaehlt = false, zaehlLauf = 0;
  var KNOTEN = ['M2 11h28v7H2z', 'M12.5 17.5L8 29h5.2l3-6.4M19.5 17.5L24 29h-5.2l-3-6.4'];

  function mische(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  /* «Richtig.» am Anfang der Erklaerung weglassen, das Feedback sagt es schon (Wort je Sprache aus pool.json) */
  function ohnePraefix(e) { ['Richtig', 'Correct', daten.richtig_praefix].forEach(function (w) { if (w && e.indexOf(w + '.') === 0) e = e.slice(w.length + 1).replace(/^\s+/, ''); }); return e; }
  function link(u) { return /^https?:/.test(u) ? u : LR + u; }
  function knotenSvg(n) { return '<svg viewBox="0 0 32 32" data-guertel-nr="' + n + '" aria-hidden="true" focusable="false"><path class="band" d="' + KNOTEN[0] + '"/><path class="band" d="' + KNOTEN[1] + '"/><rect class="knoten-k" x="11.5" y="8.5" width="9" height="12" rx="2.2"/></svg>'; }

  start.addEventListener('click', function () {
    start.disabled = true;
    fetch(R + 'assets/data/pool' + SFX + '.json').then(function (r) { return r.json(); }).then(function (j) { daten = j; neu(); }).catch(function () {
      box.innerHTML = '<p class="leer-hinweis">' + tx('Die Fragen liessen sich nicht laden. Lade die Seite neu oder versuche es später.', 'The questions could not be loaded. Reload the page or try again later.') + '</p>';
    });
  });

  function neu() {
    fragen = []; idx = 0; log = []; falsch = {}; gezaehlt = false; zaehlLauf++;
    for (var g = 1; g <= daten.guertel.length; g++) {
      var n = daten.je_guertel || 2;
      mische(daten.fragen.filter(function (f) { return f.g === g; })).slice(0, n).forEach(function (f) {
        var reihe = mische([0, 1, 2]);
        fragen.push({ f: f, reihe: reihe });
      });
    }
    zeige();
  }

  function balken() {
    return '<div class="fortschritt" aria-hidden="true">' + fragen.map(function (_, i) {
      var c = i < log.length ? (log[i].ok ? 'ok' : 'nein') : i === idx ? 'jetzt' : '';
      return '<span class="' + c + '"></span>';
    }).join('') + '</div>';
  }

  function zeige() {
    var q = fragen[idx], g = daten.guertel[q.f.g - 1];
    box.innerHTML = '<div class="pruef__kopf"><span>' + tx('Frage ', 'Question ') + (idx + 1) + tx(' von ', ' of ') + fragen.length + '</span><span class="guertel-tag" data-guertel-nr="' + g.nr + '"><span class="band-punkt" data-guertel-nr="' + g.nr + '" aria-hidden="true"></span>' + esc(g.name) + (g.nr === daten.guertel.length ? tx(', Meisterprüfung', ', master exam') : '') + '</span></div>' + balken() +
      '<section class="quiz" data-guertel-nr="' + g.nr + '" aria-labelledby="pf-frage"><h2 class="quiz__frage" id="pf-frage" tabindex="-1">' + esc(q.f.frage) + '</h2>' +
      '<ul class="antworten">' + q.reihe.map(function (orig, pos) { return '<li><button type="button" class="antwort" data-orig="' + orig + '"><span class="antwort__b" aria-hidden="true">' + BUCHST[pos] + '</span><span>' + esc(q.f.antworten[orig]) + '</span></button></li>'; }).join('') + '</ul>' +
      '<div data-feedback role="status" aria-live="polite"></div></section>';
    var fbx = box.querySelector('.fortschritt'); if (fbx) fbx.style.setProperty('--n', fragen.length);
    var h2 = box.querySelector('#pf-frage'); if (h2 && idx > 0) h2.focus();
    Array.prototype.forEach.call(box.querySelectorAll('[data-orig]'), function (b) { b.addEventListener('click', function () { antwort(parseInt(b.getAttribute('data-orig'), 10)); }); });
  }

  function antwort(orig) {
    var q = fragen[idx], ok = orig === q.f.richtig;
    log.push({ g: q.f.g, ok: ok });
    if (!ok) falsch[q.f.g] = (falsch[q.f.g] || 0) + 1;
    Array.prototype.forEach.call(box.querySelectorAll('[data-orig]'), function (b) {
      var o = parseInt(b.getAttribute('data-orig'), 10); b.disabled = true;
      if (o === q.f.richtig) b.classList.add('ist-richtig'); if (o === orig && !ok) b.classList.add('ist-falsch');
    });
    var abbruch = falsch[q.f.g] >= 2, ende = abbruch || idx === fragen.length - 1;
    if (ende) zaehle(berechne().res);
    var fb = box.querySelector('[data-feedback]');
    fb.innerHTML = '<div class="feedback ' + (ok ? 'ok' : 'nein') + '"><p><strong>' + (ok ? tx('Richtig.', 'Correct.') : tx('Nicht ganz. Richtig ist: ', 'Not quite. The correct answer is: ') + esc(q.f.antworten[q.f.richtig]) + '.') + '</strong></p>' +
      (q.f.erkl ? '<p>' + esc(ohnePraefix(q.f.erkl)) + '</p>' : '') +
      '<p>' + (q.f.seite ? '<a href="' + esc(link(q.f.url)) + '">' + tx('Zur Technik: ', 'To the technique: ') + esc(q.f.titel) + '</a><br>' : '') + '<a href="' + esc(q.f.tipp || q.f.url) + '" rel="noopener">' + tx('Zum Tipp: ', 'To the tip: ') + esc(q.f.tipp_label || q.f.titel) + '</a></p></div>' +
      (abbruch ? '<p class="klein">' + txf('Zwei falsche Antworten im {g}. Die Prüfung endet hier.', 'Two wrong answers in the {g}. The exam ends here.', { g: esc(daten.guertel[q.f.g - 1].satz) }) + '</p>' : '') +
      '<p class="knopf-reihe"><button type="button" class="knopf knopf--primaer" data-weiter>' + (ende ? tx('Zum Ergebnis', 'See result') : tx('Nächste Frage', 'Next question')) + '</button></p>';
    var w = fb.querySelector('[data-weiter]');
    w.addEventListener('click', function () { if (ende) ergebnis(abbruch); else { idx++; zeige(); } });
    w.focus();
  }

  /* Ergebnis-Guertel und Uebersicht aus log und fragen, genutzt von antwort() (Zaehlen) und ergebnis() (Anzeige) */
  function berechne() {
    var res = 0, uebersicht = [];
    for (var g = 1; g <= daten.guertel.length; g++) {
      var dieser = log.filter(function (l) { return l.g === g; }), soll = fragen.filter(function (q) { return q.f.g === g; }).length;
      var bestanden = soll > 0 && dieser.length === soll && dieser.every(function (l) { return l.ok; });
      if (bestanden && res === g - 1) res = g;
      uebersicht.push({ g: g, text: !dieser.length ? tx('nicht geprüft', 'not tested') : bestanden ? tx('bestanden', 'passed') : (dieser.filter(function (l) { return l.ok; }).length + tx(' von ', ' of ') + soll + tx(' richtig', ' correct')) });
    }
    return { res: res, uebersicht: uebersicht };
  }

  function ergebnis(abbruch) {
    var b = berechne(), res = b.res, uebersicht = b.uebersicht;
    var s = F.lade(); s.guertel = res; s.pruefung_datum = F.heuteIso(); F.speichere(s);
    if (res) d.documentElement.setAttribute('data-guertel', res); else d.documentElement.removeAttribute('data-guertel');
    var g0 = res ? daten.guertel[res - 1] : null, naechster = daten.guertel[res] || null;
    var kurs = res <= 3 ? daten.kurs.einstieg : daten.kurs.fortgeschritten;
    var text = res ? txf('Ich habe in der Flow-Gürtelprüfung des Power Platform Dojo für Power Automate {g} geschafft.', 'I earned {g} in the flow belt exam of the Power Platform Dojo for Power Automate.', { g: g0.akk }) + ' ' + (naechster ? txf('Schaffst du {g}?', 'Can you get {g}?', { g: naechster.akk }) : tx('Schaffst du das auch?', 'Can you do it too?')) + '\n\n' + daten.base + 'guertel/' + g0.farbe + '/' : '';
    var naechste = naechster ? naechster.naechste : [];
    box.innerHTML = '<section class="ergebnis" aria-labelledby="erg-titel">' + balken() +
      '<div class="ergebnis__abzeichen">' + knotenSvg(res || 1) + '<div><span class="label">' + tx('Dein Ergebnis', 'Your result') + (abbruch ? tx(', Prüfung beendet', ', exam ended') : '') + '</span><h2 id="erg-titel" tabindex="-1">' + (res ? esc(g0.name) : tx('Noch kein Gürtel', 'No belt yet')) + '</h2></div></div>' +
      '<p class="lead">' + (res ? tx('Das kannst du: ', 'What you can do: ') + esc(g0.kann) : tx('Starte mit dem weissen Gürtel: Flows testen, Ein- und Ausgaben lesen, Datumswerte formatieren.', 'Start with the white belt: test flows, read inputs and outputs, format dates.')) + '</p>' +
      '<ul class="uebersicht">' + uebersicht.map(function (u) { return '<li><span class="band-punkt" data-guertel-nr="' + u.g + '" aria-hidden="true"></span>' + esc(daten.guertel[u.g - 1].name) + (F.dp ? F.dp(':') : ':') + ' ' + u.text + '</li>'; }).join('') + '</ul>' +
      (naechste.length ? '<h3>' + tx('Als Nächstes lernst du', 'What to learn next') + '</h3><ul class="arrow-list">' + naechste.map(function (t) { return '<li><a href="' + LR + t.url + '">' + esc(t.titel) + '</a></li>'; }).join('') + '</ul>' : (naechster ? '<p><a href="' + LR + 'guertel/' + naechster.farbe + '/">' + txf('Zum {g}', 'To the {g}', { g: esc(naechster.satz) }) + '</a></p>' : '')) +
      /* Kein Guertel, Weiss und Gelb: Mentee-Hinweis (Koordinator 14.11.2026), ab Orange: Sensei-Hinweis, nie beide (Entscheid 1 vom 14.11.2026) */
      (res < 3 ? '<aside class="sensei-hinweis" data-mentee-hinweis aria-labelledby="mentee-titel"><h3 id="mentee-titel">' + tx('Hol dir einen Sensei, 1:1 und gratis', 'Get a Sensei, 1:1 and free') + '</h3><p>' + tx('Im Dojo Mentoring begleitet dich ein Sensei 1:1 über 3 Monate, gratis. Du wählst Thema, Sprache, Niveau und Zeitfenster, danach wird dir fair ein passender Sensei zugeteilt.', 'In Dojo Mentoring a Sensei guides you 1:1 for 3 months, free of charge. You choose topic, language, level and time window, then a matching Sensei is fairly assigned to you.') + ' <a href="' + esc((daten.dojo && daten.dojo.finden) || 'https://powerplatformdojo.com/mentoring/finden/') + '" rel="noopener">' + tx('Mentoring anfragen', 'Request mentoring') + '</a></p></aside>' : '') +
      (res >= 3 ? '<aside class="sensei-hinweis" aria-labelledby="sensei-titel"><h3 id="sensei-titel">' + tx('Werde Sensei', 'Become a Sensei') + '</h3><p>' + tx('Du kannst anderen helfen. Im Dojo Mentoring begleitest du als Sensei jemanden 1:1 über 3 Monate, gratis. Zeit und Anzahl Mentees bestimmst du selbst, pausieren kannst du jederzeit.', 'You can help others. In Dojo Mentoring you guide someone 1:1 for 3 months as a Sensei, free of charge. You decide on time and number of mentees yourself and can pause at any time.') + ' <a href="' + esc((daten.dojo && daten.dojo.anmelden) || 'https://powerplatformdojo.com/mentoring/anmelden/') + '" rel="noopener">' + tx('Als Sensei anmelden', 'Sign up as a Sensei') + '</a></p></aside>' : '') +
      (res ? '<h3>' + tx('Teilen', 'Share') + '</h3><img class="vorschau-bild" data-bild alt="' + tx('Ergebnisbild: ', 'Result image: ') + esc(g0.name) + tx(' im Power Platform Dojo, Power Automate', ' in the Power Platform Dojo, Power Automate') + '" width="1200" height="627">' +
        '<div class="knopf-reihe"><a class="knopf knopf--klein" data-bild-download download="power-platform-dojo-power-automate-' + g0.farbe + '.png" href="#">' + tx('Bild herunterladen', 'Download image') + '</a>' +
        '<a class="knopf knopf--klein" href="https://www.linkedin.com/feed/?shareActive=true&amp;text=' + encodeURIComponent(text) + '" rel="noopener">' + tx('Auf LinkedIn teilen', 'Share on LinkedIn') + '</a>' +
        '<button type="button" class="knopf knopf--klein" data-text-kopieren>' + tx('Text kopieren', 'Copy text') + '</button></div>' : '') +
      '<div class="knopf-reihe"><a class="knopf" href="' + LR + 'kalender/montag.ics" download>' + tx('Jeden Montag eine Frage im Kalender', 'A question in your calendar every Monday') + '</a><button type="button" class="knopf knopf--leise" data-nochmal>' + tx('Prüfung neu starten', 'Restart the exam') + '</button></div>' +
      workshopBlock() +
      /* Kurszeile an den Kursstatus gekoppelt (UX-Review 17.10.2026 Q10): Status und Satz kommen aus site.config.json ueber pool.json */
      '<p class="kurs-zeile" data-kurs-status="' + esc(daten.kurs.status || '') + '">' + (res <= 3 ? tx('Grundlagen mit Begleitung lernen? Der ', 'Learn the basics with guidance? The ') : tx('Error Handling und Scopes mit Begleitung vertiefen? Der ', 'Go deeper into error handling and scopes with guidance? The ')) + '<a href="' + esc(kurs) + '" rel="noopener">' + esc(daten.kurs.link_name || daten.kurs.name) + '</a>' + tx(' der Power Platform Academy läuft über vier Wochen. ', ' (in German) at the Power Platform Academy runs over four weeks. ') + esc(kursSatz()) + '</p>' +
      '</section>';
    var fbx = box.querySelector('.fortschritt'); if (fbx) fbx.style.setProperty('--n', fragen.length);
    var t2 = box.querySelector('#erg-titel'); if (t2) t2.focus();
    box.querySelector('[data-nochmal]').addEventListener('click', neu);
    var kp = box.querySelector('[data-text-kopieren]'); if (kp) kp.addEventListener('click', function () { F.kopiere(text, kp); });
    zaehle(res);
    if (res) zeichne(g0);
  }

  /* Ereignis pruefung-beendet/<guertelfarbe>, je Pruefung genau einmal (auch bei zweitem Aufruf aus ergebnis()).
     count.js laedt async: ist goatcounter.count noch nicht da, alle 500 ms erneut versuchen, bis ca. 10 s, dann aufgeben.
     «Pruefung neu starten» erhoeht zaehlLauf und bricht damit offene Wiederholungen der alten Pruefung ab.
     skipgc oder fehlendes GoatCounter: still nichts. */
  function zaehle(res) {
    if (gezaehlt) return;
    gezaehlt = true;
    var lauf = zaehlLauf, farbe = res ? daten.guertel[res - 1].farbe : 'kein-guertel', versuch = 0;
    function sende() {
      if (lauf !== zaehlLauf) return;
      try {
        if (window.localStorage && window.localStorage.getItem('skipgc') === 't') return;
        var gc = window.goatcounter;
        if (gc && typeof gc.count === 'function') { gc.count({ path: 'pruefung-beendet/' + farbe, title: 'Prüfung beendet: ' + farbe, event: true }); return; }
      } catch (e) { return; /* Zaehlen darf die Pruefung nie stoeren */ }
      if (++versuch <= 20) setTimeout(sende, 500);
    }
    sende();
  }

  function umbrechen(ctx, text, x, y, breite, zeile) {
    var w = text.split(' '), z = '';
    for (var i = 0; i < w.length; i++) { var t = z ? z + ' ' + w[i] : w[i]; if (ctx.measureText(t).width > breite && z) { ctx.fillText(z, x, y); y += zeile; z = w[i]; } else z = t; }
    if (z) ctx.fillText(z, x, y);
  }
  function zeichne(g) {
    var c = d.createElement('canvas'); c.width = 1200; c.height = 627;
    var ctx = c.getContext('2d'); if (!ctx) return;
    var malen = function () {
      ctx.fillStyle = '#F4EFE6'; ctx.fillRect(0, 0, 1200, 627);
      daten.guertel.forEach(function (b, i) { ctx.fillStyle = b.hex; ctx.fillRect(i * 1200 / 7, 601, 1200 / 7 + 1, 26); });
      ctx.fillStyle = '#8A7F6C'; ctx.fillRect(0, 600, 1200, 1.5);
      ctx.fillStyle = '#4E525B'; ctx.font = '600 28px "Dojo Display", Bahnschrift, "Arial Narrow", sans-serif'; ctx.fillText(tx('POWER PLATFORM DOJO  ·  POWER AUTOMATE  ·  GÜRTELPRÜFUNG', 'POWER PLATFORM DOJO  ·  POWER AUTOMATE  ·  BELT EXAM'), 80, 110, 1040);
      ctx.fillStyle = '#15171B'; ctx.font = '700 104px "Dojo Display", Bahnschrift, "Arial Narrow", sans-serif'; var wn = g.name.split(' '); ctx.fillText(wn[0], 76, 250); ctx.fillText(wn.slice(1).join(' '), 76, 360);
      ctx.strokeStyle = '#B4301A'; ctx.lineWidth = 12; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(80, 386); ctx.quadraticCurveTo(250, 374, 420, 382); ctx.stroke();
      ctx.fillStyle = '#4E525B'; ctx.font = '30px "Segoe UI", system-ui, sans-serif'; umbrechen(ctx, g.kann, 80, 450, 700, 40);
      ctx.fillStyle = '#15171B'; ctx.font = '600 28px "Segoe UI", system-ui, sans-serif'; ctx.fillText(daten.kurz + '/pruefung', 80, 560);
      ctx.save(); ctx.translate(860, 140); ctx.scale(9, 9); ctx.fillStyle = g.hex; ctx.strokeStyle = '#15171B'; ctx.lineWidth = .5;
      KNOTEN.forEach(function (p) { var pf = new Path2D(p); ctx.fill(pf); ctx.stroke(pf); });
      ctx.fillStyle = '#15171B'; ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(11.5, 8.5, 9, 12, 2.2); else ctx.rect(11.5, 8.5, 9, 12); ctx.fill(); ctx.restore();
      c.toBlob(function (blob) {
        if (!blob) return;
        if (bildUrl) URL.revokeObjectURL(bildUrl);
        bildUrl = URL.createObjectURL(blob);
        var img = box.querySelector('[data-bild]'), a = box.querySelector('[data-bild-download]');
        if (img) img.src = bildUrl; if (a) a.href = bildUrl;
      }, 'image/png');
    };
    if (d.fonts && d.fonts.load) d.fonts.load('700 104px "Dojo Display"').then(malen, malen); else malen();
  }
})();
