// Report della scheda conducente: dati del file + controlli indicativi Reg. (CE) 561/2006
(function (root) {
  const TIPI = ['guida', 'lavoro', 'disponibilita', 'riposo', 'ignoto'];
  const NOMI = { guida: 'Guida', lavoro: 'Lavoro', disponibilita: 'Disponibilità', riposo: 'Riposo', ignoto: 'Non registrato' };
  const EVENTI = {
    1: 'Inserimento scheda non valida', 2: 'Conflitto di schede', 3: 'Sovrapposizione temporale', 4: 'Guida senza scheda adeguata',
    5: 'Inserimento scheda durante la guida', 6: 'Ultima sessione non chiusa', 7: 'Eccesso di velocità', 8: 'Interruzione alimentazione',
    9: 'Errore dati di movimento', 10: 'Conflitto di movimento del veicolo', 48: 'Guasto apparecchio di controllo', 64: 'Guasto scheda'
  };
  // codici nazione del tachigrafo, da 1 in poi
  const PAESI = 'A AL AND ARM AZ B BG BIH BY CH CY CZ D DK E EST F FIN FL FO UK GE GR H HR I IRL IS KZ L LT LV M MC MD MK N NL P PL RO RSM RUS S SK SLO TM TR UA V YU'.split(' ');
  const nomeEvento = c => EVENTI[c] || (c >= 16 && c < 48 ? 'Violazione di sicurezza' : c >= 48 && c < 64 ? 'Guasto apparecchio di controllo' : c >= 64 && c < 80 ? 'Guasto scheda' : 'Altro') + ' (0x' + c.toString(16) + ')';
  const hm = m => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
  const ora = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const giorno = iso => iso.split('-').reverse().join('/');
  const quando = ts => ts ? `${giorno(new Date(ts * 1000).toISOString().slice(0, 10))} ${new Date(ts * 1000).toISOString().slice(11, 16)}` : '—';
  const lunedi = iso => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); return d.toISOString().slice(0, 10); };

  function analizza(allDays) {
    const days = allDays.map(d => {
      const intervals = [], tot = Object.fromEntries(TIPI.map(t => [t, 0]));
      const ch = [...d.changes].sort((a, b) => a.min - b.min);
      ch.forEach((c, i) => {
        const end = i + 1 < ch.length ? ch[i + 1].min : 1440;
        if (end <= c.min) return;
        tot[c.act] += end - c.min;
        const prec = intervals[intervals.length - 1];
        if (prec && prec.act === c.act && prec.end === c.min) prec.end = end;
        else intervals.push({ start: c.min, end, act: c.act });
      });
      return { date: d.date, km: d.km, intervals, tot };
    });

    // linea del tempo unica; i buchi tra giorni valgono come "non registrato"
    const linea = [];
    for (const d of days) {
      const base = Date.parse(d.date + 'T00:00:00Z') / 60000;
      for (const v of d.intervals) {
        const prec = linea[linea.length - 1], start = base + v.start, end = base + v.end;
        if (prec && start > prec.end) linea.push({ start: prec.end, end: start, act: 'ignoto' });
        const ultimo = linea[linea.length - 1];
        if (ultimo && ultimo.act === v.act) ultimo.end = end;
        else linea.push({ start, end, act: v.act });
      }
    }

    const avvisi = [];
    const data = min => new Date(min * 60000).toISOString().slice(0, 10);
    let continua = 0, split = false, segnato = false, turno = 0, inizio = null, riposo = 0;
    const chiudiTurno = () => {
      if (turno > 600) avvisi.push({ date: inizio, grave: true, testo: `Guida giornaliera ${hm(turno)}: oltre il limite di 10h` });
      else if (turno > 540) avvisi.push({ date: inizio, grave: false, testo: `Guida giornaliera ${hm(turno)}: oltre 9h (ammesso fino a 10h due volte a settimana)` });
      turno = 0; inizio = null;
    };
    for (const v of linea) {
      const dur = v.end - v.start;
      if (v.act === 'guida') {
        riposo = 0;
        if (!inizio) inizio = data(v.start);
        turno += dur; continua += dur;
        if (continua > 270 && !segnato) { avvisi.push({ date: data(v.start), grave: true, testo: 'Oltre 4h30 di guida senza la pausa di 45 minuti (o 15 + 30)' }); segnato = true; }
        continue;
      }
      if (v.act === 'lavoro') { riposo = 0; continue; }
      if (dur >= 45 || (split && dur >= 30)) { continua = 0; split = false; segnato = false; }
      else if (dur >= 15) split = true;
      if (v.act !== 'disponibilita') { riposo += dur; if (riposo >= 540 && inizio) chiudiTurno(); }
    }
    if (inizio) chiudiTurno();

    const sett = {};
    for (const d of days) {
      const k = lunedi(d.date);
      sett[k] = sett[k] || { dal: k, guida: 0, lavoro: 0, km: 0 };
      sett[k].guida += d.tot.guida; sett[k].lavoro += d.tot.lavoro; sett[k].km += d.km;
    }
    const settimane = Object.values(sett).sort((a, b) => a.dal.localeCompare(b.dal));
    settimane.forEach((s, i) => {
      if (s.guida > 3360) avvisi.push({ date: s.dal, grave: true, testo: `Settimana: ${hm(s.guida)} di guida, oltre 56h` });
      const p = settimane[i - 1];
      if (p && (Date.parse(s.dal) - Date.parse(p.dal)) === 7 * 864e5 && s.guida + p.guida > 5400)
        avvisi.push({ date: s.dal, grave: true, testo: `Due settimane: ${hm(s.guida + p.guida)} di guida, oltre 90h` });
    });
    avvisi.sort((a, b) => b.date.localeCompare(a.date));
    return { days, settimane, avvisi };
  }

  function el(tag, text, cls) { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; }
  function card(box, titolo) { const c = el('div', null, 'card'); c.append(el('div', titolo, 'card-title')); box.append(c); return c; }
  function tabella(c, teste, righe) {
    if (!righe.length) { c.append(el('div', 'Nessun dato nel file', 'lbl')); return; }
    const w = el('div', null, 'tbl-wrap'), t = el('table', null, 'tbl'), h = el('tr');
    teste.forEach(x => h.append(el('th', x)));
    const head = el('thead'); head.append(h); const body = el('tbody');
    righe.forEach(r => { const tr = el('tr'); r.forEach(x => tr.append(el('td', String(x)))); body.append(tr); });
    t.append(head, body); w.append(t); c.append(w);
  }

  function mostra(box, p) {
    box.replaceChildren();
    const r = analizza(p.allDays || []);
    // riepilogo nella prima pagina: ultimi 56 giorni
    const limite = p.to ? new Date(Date.parse(p.to) - 55 * 864e5).toISOString().slice(0, 10) : '';
    const recenti = r.avvisi.filter(x => x.date >= limite);
    const casa = document.getElementById('infrBox');
    if (casa) casa.textContent = recenti.length
      ? `${recenti.length} segnalazioni indicative (${recenti.filter(x => x.grave).length} oltre i limiti) — vedi EU 561`
      : 'Nessuna segnalazione sui tempi di guida (riposi non controllati)';
    const kpi = document.getElementById('kpiEventi');
    if (kpi) kpi.textContent = (p.events || []).length + (p.faults || []).length;
    const ultimo = (p.vehicles || [])[p.vehicles.length - 1];
    const odo = document.getElementById('infoOdometroScarico');
    if (odo && ultimo && ultimo.odoTo != null) odo.textContent = ultimo.odoTo.toLocaleString('it-IT') + ' km';
    const tot = t => r.days.reduce((s, d) => s + d.tot[t], 0);

    const s = card(box, `Report ${p.holderFirstname} ${p.holderSurname} — ${p.from ? giorno(p.from) + ' / ' + giorno(p.to) : 'attività non leggibili'}`);
    tabella(s, ['Voce', 'Totale'], [...TIPI.map(t => [NOMI[t], hm(tot(t))]), ['Km', (p.km || 0).toLocaleString('it-IT')], ['Giorni', r.days.length]]);
    s.append(el('div', 'Orari in UTC, come registrati dalla scheda. L\'ultimo giorno può essere incompleto.', 'lbl'));
    const csv = el('button', 'Esporta CSV', 'btn-secondary'); csv.onclick = () => scarica(r.days); s.append(csv);

    const a = card(box, `Controlli indicativi — ${r.avvisi.length} segnalazioni`);
    tabella(a, ['Data', 'Segnalazione'], r.avvisi.map(x => [giorno(x.date), (x.grave ? '⚠ ' : '') + x.testo]));
    a.append(el('div', 'Controllati: guida continua, giornaliera, settimanale e bisettimanale. NON controllati: riposi giornalieri e settimanali, traghetto/treno, fuori campo. Da verificare prima di usarli.', 'lbl'));

    tabella(card(box, 'Settimane'), ['Da lunedì', 'Guida', 'Lavoro', 'Km'], [...r.settimane].reverse().map(x => [giorno(x.dal), hm(x.guida), hm(x.lavoro), x.km]));

    const g = card(box, 'Giorno per giorno');
    [...r.days].reverse().forEach(d => {
      const det = el('details');
      det.append(el('summary', `${giorno(d.date)} — guida ${hm(d.tot.guida)} · lavoro ${hm(d.tot.lavoro)} · ${d.km} km`));
      tabella(det, ['Dalle', 'Alle', 'Attività', 'Durata'], d.intervals.map(v => [ora(v.start), ora(v.end), NOMI[v.act], hm(v.end - v.start)]));
      g.append(det);
    });

    tabella(card(box, 'Veicoli usati'), ['Targa', 'Dal', 'Al', 'Km iniziali', 'Km finali'], [...(p.vehicles || [])].reverse().map(v => [v.vrn, quando(v.from), quando(v.to), v.odoFrom, v.odoTo ?? '—']));
    tabella(card(box, 'Luoghi di inizio e fine'), ['Quando', 'Tipo', 'Paese', 'Km'], [...(p.places || [])].reverse().map(x => [quando(x.time), x.type % 2 ? 'Fine' : 'Inizio', PAESI[x.country - 1] || x.country, x.odo]));
    const ev = list => [...(list || [])].reverse().map(x => [quando(x.from), quando(x.to), nomeEvento(x.code), x.vrn]);
    tabella(card(box, 'Eventi'), ['Inizio', 'Fine', 'Evento', 'Targa'], ev(p.events));
    tabella(card(box, 'Guasti'), ['Inizio', 'Fine', 'Guasto', 'Targa'], ev(p.faults));
  }

  function scarica(days) {
    const righe = [['data', 'dalle_utc', 'alle_utc', 'attivita', 'minuti', 'km_giorno']];
    days.forEach(d => d.intervals.forEach(v => righe.push([d.date, ora(v.start), ora(v.end), NOMI[v.act], v.end - v.start, d.km])));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + righe.map(r => r.join(';')).join('\r\n')], { type: 'text/csv' }));
    a.download = 'tachigrafo_attivita.csv'; a.click();
  }

  const api = { analizza, mostra };
  if (typeof module !== 'undefined') module.exports = api; else root.REPORT = api;
})(this);
