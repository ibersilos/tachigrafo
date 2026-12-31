// Report dei file .ddd: dati di scheda o tachigrafo + controlli indicativi Reg. (CE) 561/2006 (calcolati da dddparser)
(function (root) {
  const TIPI = ['guida', 'lavoro', 'disponibilita', 'riposo', 'ignoto'];
  const NOMI = { guida: 'Guida', lavoro: 'Lavoro', disponibilita: 'Disponibilità', riposo: 'Riposo', ignoto: 'Non registrato' };
  const EVENTI = {
    general_event: 'Evento generico', insertion_of_non_valid_card: 'Inserimento scheda non valida', card_conflict: 'Conflitto di schede',
    time_overlap: 'Sovrapposizione temporale', driving_without_appropriate_card: 'Guida senza scheda adeguata',
    card_insertion_while_driving: 'Inserimento scheda durante la guida', last_card_session_not_correctly_closed: 'Ultima sessione non chiusa',
    over_speeding: 'Eccesso di velocità', power_supply_interruption: 'Interruzione alimentazione', motion_data_error: 'Errore dati di movimento',
    vehicle_motion_conflict: 'Conflitto di movimento del veicolo', recording_equipment_fault: 'Guasto apparecchio di controllo', card_fault: 'Guasto scheda'
  };
  const nomeEvento = t => EVENTI[t] || String(t).replace(/_/g, ' ');
  const REGOLE = {
    continuous_driving: ['Guida continua senza pausa', 'guida'], daily_driving: ['Guida giornaliera', 'guida'],
    weekly_driving: ['Guida settimanale', 'guida'], two_week_driving: ['Guida in due settimane', 'guida'],
    daily_rest: ['Riposo giornaliero insufficiente', 'riposo'], daily_rest_reduced_limit: ['Quarto riposo giornaliero ridotto', 'riposo'],
    weekly_rest: ['Riposo settimanale insufficiente o in ritardo', 'riposo'],
    weekly_rest_reduced_consecutive: ['Due riposi settimanali ridotti di fila (ammessi in alcuni trasporti internazionali)', 'riposo']
  };
  const GRAVITA = { minor: 'lieve', serious: 'grave', very_serious: 'molto grave' };
  const hm = m => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
  const ora = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const giorno = iso => iso.split('-').reverse().join('/');
  const quando = t => t ? `${giorno(t.slice(0, 10))} ${t.slice(11, 16)}` : '—';
  const km = v => v ?? '—';
  const lunedi = iso => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); return d.toISOString().slice(0, 10); };

  function analizza(allDays, controlli) {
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

    const sett = {};
    for (const d of days) {
      const k = lunedi(d.date);
      sett[k] = sett[k] || { dal: k, guida: 0, lavoro: 0, km: 0 };
      sett[k].guida += d.tot.guida; sett[k].lavoro += d.tot.lavoro; sett[k].km += d.km;
    }
    const settimane = Object.values(sett).sort((a, b) => a.dal.localeCompare(b.dal));
    const avvisi = (controlli?.infringements || []).map(x => {
      const [nome, tipo] = REGOLE[x.rule] || [x.rule, ''];
      const misura = x.rule === 'daily_rest_reduced_limit' || x.rule === 'weekly_rest_reduced_consecutive'
        ? '' : `: ${hm(x.measuredMinutes)} (limite ${hm(x.limitMinutes)})`;
      return { date: x.start.slice(0, 10), grave: x.severity !== 'minor', gravita: GRAVITA[x.severity], testo: nome + misura, tipo };
    }).sort((a, b) => b.date.localeCompare(a.date));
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

  // Firme digitali: dicono se i dati sono quelli usciti dall'apparecchio, senza alterazioni
  function firme(c, p) {
    const riga = el('div', 'Verifica delle firme in corso…', 'lbl'); c.append(riga);
    if (!p.firme) return;
    p.firme().then(v => {
      const voci = v.generations.flatMap(g => g.items), ko = voci.filter(x => !x.ok).length;
      const catena = v.generations.length && v.generations.every(g => g.chain.every(c => c.ok));
      riga.textContent = v.valid ? `✔ Firme verificate (${voci.length} blocchi): file integro e autentico`
        : catena && ko ? `⚠ FIRME NON VALIDE su ${ko} blocchi di ${voci.length}: il file risulta alterato o danneggiato`
          : '⚠ Firme non verificabili: nel file mancano certificati o firme riconosciute';
    }).catch(e => { riga.textContent = '⚠ Firme non verificate: ' + e.message; });
  }

  function avvertenze(c, p) {
    if (p.warnings?.length) c.append(el('div', '⚠ File incompleto o con parti illeggibili: ' + p.warnings.join('; '), 'lbl'));
  }

  function dettaglio(box, titolo, voci) {
    const g = card(box, titolo);
    if (!voci.length) g.append(el('div', 'Nessun dato nel file', 'lbl'));
    voci.forEach(([testo, riempi]) => {
      const det = el('details'); det.append(el('summary', testo));
      // il contenuto si costruisce solo all'apertura: sono centinaia di giorni
      det.addEventListener('toggle', () => { if (det.open && det.childElementCount === 1) riempi(det); });
      g.append(det);
    });
  }

  const tabIntervalli = (det, list) => tabella(det, ['Dalle', 'Alle', 'Attività', 'Durata'], list.map(v => [ora(v.start), ora(v.end), NOMI[v.act], hm(v.end - v.start)]));

  function mostra(box, p) {
    box.replaceChildren();
    if (p.tipo === 'vu') return mostraVu(box, p);
    const r = analizza(p.allDays || [], p.controlli);
    // riepilogo nella prima pagina: ultimi 56 giorni
    const limite = p.to ? new Date(Date.parse(p.to) - 55 * 864e5).toISOString().slice(0, 10) : '';
    const recenti = r.avvisi.filter(x => x.date >= limite);
    // la pagina principale non si tocca con la scheda di un altro conducente
    const home = id => p.mio === false ? null : document.getElementById(id);
    const casa = home('infrBox');
    if (casa) casa.textContent = !p.allDays ? 'Attività non leggibili: controlli non eseguiti' : recenti.length
      ? `${recenti.length} segnalazioni indicative (${recenti.filter(x => x.grave).length} gravi) — vedi EU 561`
      : 'Nessuna segnalazione su guida e riposi';
    const kpi = home('kpiEventi');
    if (kpi) kpi.textContent = (p.events || []).length + (p.faults || []).length;
    const ultimo = (p.vehicles || [])[p.vehicles.length - 1];
    const odo = home('infoOdometroScarico');
    if (odo && ultimo && ultimo.odometerEndKm != null) odo.textContent = ultimo.odometerEndKm.toLocaleString('it-IT') + ' km';
    const tot = t => r.days.reduce((s, d) => s + d.tot[t], 0);

    const s = card(box, `Report ${p.holderFirstname} ${p.holderSurname} — ${p.from ? giorno(p.from) + ' / ' + giorno(p.to) : 'attività non leggibili'}`);
    avvertenze(s, p);
    tabella(s, ['Voce', 'Totale'], [...TIPI.map(t => [NOMI[t], hm(tot(t))]), ['Km', (p.km || 0).toLocaleString('it-IT')], ['Giorni', r.days.length]]);
    s.append(el('div', 'Orari in UTC, come registrati dalla scheda. L\'ultimo giorno può essere incompleto.', 'lbl'));
    firme(s, p);
    const csv = el('button', 'Esporta CSV', 'btn-secondary'); csv.onclick = () => scarica(r.days); s.append(csv);

    const a = card(box, `Controlli indicativi — ${r.avvisi.length} segnalazioni`);
    tabella(a, ['Data', 'Segnalazione', 'Gravità'], r.avvisi.map(x => [giorno(x.date), (x.grave ? '⚠ ' : '') + x.testo, x.gravita]));
    a.append(el('div', 'Guida e riposi secondo il Reg. 561/2006. NON considerati: traghetto/treno, fuori campo, deroghe, compensazione dei riposi ridotti. Non è un software certificato: verificare prima di usarli.', 'lbl'));

    tabella(card(box, 'Settimane'), ['Da lunedì', 'Guida', 'Lavoro', 'Km'], [...r.settimane].reverse().map(x => [giorno(x.dal), hm(x.guida), hm(x.lavoro), x.km]));

    dettaglio(box, 'Giorno per giorno', [...r.days].reverse().map(d =>
      [`${giorno(d.date)} — guida ${hm(d.tot.guida)} · lavoro ${hm(d.tot.lavoro)} · ${d.km} km`, det => tabIntervalli(det, d.intervals)]));

    tabella(card(box, 'Veicoli usati'), ['Targa', 'Dal', 'Al', 'Km iniziali', 'Km finali'], [...(p.vehicles || [])].reverse().map(v => [v.registration?.number || '—', quando(v.firstUse), quando(v.lastUse), km(v.odometerBeginKm), km(v.odometerEndKm)]));
    tabella(card(box, 'Luoghi di inizio e fine'), ['Quando', 'Tipo', 'Paese', 'Km'], [...(p.places || [])].reverse().map(x => [quando(x.time), x.entryType.startsWith('end') ? 'Fine' : 'Inizio', x.country || '—', km(x.odometerKm)]));
    const ev = list => [...(list || [])].reverse().map(x => [quando(x.begin), quando(x.end), nomeEvento(x.type), x.vehicle?.number || '—']);
    tabella(card(box, 'Eventi'), ['Inizio', 'Fine', 'Evento', 'Targa'], ev(p.events));
    tabella(card(box, 'Guasti'), ['Inizio', 'Fine', 'Guasto', 'Targa'], ev(p.faults));
  }

  function mostraVu(box, p) {
    const v = p.vu, o = v.overview, giorniVu = [...v.activities].sort((a, b) => b.date.localeCompare(a.date));
    const s = card(box, `Tachigrafo ${p.vrn || ''} — ${giorniVu.length ? giorno(giorniVu[giorniVu.length - 1].date) + ' / ' + giorno(giorniVu[0].date) : 'nessuna attività nel file'}`);
    avvertenze(s, p);
    tabella(s, ['Voce', 'Valore'], [
      ['Telaio (VIN)', o?.vin || '—'], ['Targa', p.vrn || '—'], ['Data e ora del tachigrafo', quando(o?.currentDateTime)],
      ['Ultimo scarico precedente', o?.lastDownload ? `${quando(o.lastDownload.time)} ${o.lastDownload.companyName}` : '—'],
      ['Giorni', giorniVu.length]]);
    s.append(el('div', 'Orari in UTC, come registrati dal tachigrafo.', 'lbl'));
    firme(s, p);

    const nome = x => `${x.firstNames} ${x.surname}`.trim() || x.card?.cardNumber || '—';
    dettaglio(box, 'Giorno per giorno', giorniVu.map(d => [`${giorno(d.date)} — ${d.distanceKm} km · ${d.sessions.length} schede`, det => {
      tabella(det, ['Titolare', 'Posto', 'Inserita', 'Estratta', 'Km'], d.sessions.map(x => [nome(x), x.slot === 'driver' ? 'Conducente' : 'Secondo', quando(x.insertionTime), quando(x.withdrawalTime), `${km(x.odometerInsertionKm)} → ${km(x.odometerWithdrawalKm)}`]));
      for (const [slot, titolo] of [['driver', 'Posto conducente'], ['co-driver', 'Secondo posto']]) {
        const ch = d.changes.filter(c => c.slot === slot);
        if (!ch.length) continue;
        const g = analizza([{ date: d.date, km: d.distanceKm, changes: ch.map(c => ({ min: c.minute, act: { driving: 'guida', work: 'lavoro', availability: 'disponibilita', rest: 'riposo' }[c.activity] })) }]).days[0];
        det.append(el('div', titolo, 'lbl')); tabIntervalli(det, g.intervals);
      }
    }]));

    const ev = v.eventsAndFaults, riga = x => [quando(x.begin), quando(x.end), nomeEvento(x.type), x.driverCardBegin?.cardNumber || '—'];
    tabella(card(box, 'Eventi'), ['Inizio', 'Fine', 'Evento', 'Scheda conducente'], (ev?.events || []).map(riga));
    tabella(card(box, 'Guasti'), ['Inizio', 'Fine', 'Guasto', 'Scheda conducente'], (ev?.faults || []).map(riga));
    tabella(card(box, 'Eccessi di velocità'), ['Inizio', 'Fine', 'Massima', 'Media', 'Scheda'], (ev?.overspeedEvents || []).map(x => [quando(x.begin), quando(x.end), x.maxSpeedKmh + ' km/h', x.averageSpeedKmh + ' km/h', x.card?.cardNumber || '—']));
    tabella(card(box, 'Tarature'), ['Officina', 'Scopo', 'Km', 'Prossima taratura'], (v.technicalData?.calibrations || []).map(x => [x.workshopName || '—', x.purpose.replace(/_/g, ' '), km(x.newOdometerKm), x.nextCalibrationDate ? giorno(x.nextCalibrationDate) : '—']));
    tabella(card(box, 'Controlli ricevuti'), ['Quando', 'Tipo', 'Scheda di controllo'], (o?.controlActivities || []).map(x => [quando(x.time), JSON.stringify(x.type), x.controlCard?.cardNumber || '—']));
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
