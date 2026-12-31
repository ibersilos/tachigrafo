// Lettura dei file .ddd tramite dddparser (lib/dddparser, licenza MIT), adattata ai campi usati dall'app
(function (root) {
  const ATTIVITA = { driving: 'guida', work: 'lavoro', availability: 'disponibilita', rest: 'riposo' };
  const carica = () => typeof module !== 'undefined' ? import('./lib/dddparser/index.js') : import(new URL('lib/dddparser/index.js', document.baseURI).href);
  const data = s => s ? s.slice(0, 10) : null;

  // attività nei nomi usati dal report; senza scheda e senza inserimento manuale = non registrato
  const giorni = list => (list || []).map(d => ({
    date: d.date, km: d.distanceKm,
    changes: d.changes.map(c => ({ min: c.minute, act: !c.cardInserted && !c.manual && c.slot === 'driver' ? 'ignoto' : ATTIVITA[c.activity] }))
  }));

  function scheda(L, card) {
    const app = card.gen2 && card.gen2.activity && card.gen2.activity.length ? card.gen2 : card.gen1;
    const id = app.identification || card.gen1.identification;
    if (!id || !id.cardNumber) return null;
    const usa = k => (app[k] && app[k].length ? app[k] : card.gen1[k]) || [];
    const r = {
      tipo: 'scheda', cardNumber: id.cardNumber, validityEnd: data(id.expiryDate),
      holderSurname: id.surname, holderFirstname: id.firstNames,
      vrn: app.currentUsage?.vehicle?.number || null,
      vehicles: usa('vehicles').slice().sort((a, b) => String(a.firstUse).localeCompare(String(b.firstUse))),
      places: usa('places').slice().sort((a, b) => String(a.time).localeCompare(String(b.time))),
      events: usa('events').slice().sort((a, b) => String(a.begin).localeCompare(String(b.begin))),
      faults: usa('faults').slice().sort((a, b) => String(a.begin).localeCompare(String(b.begin))),
      controlli: L.analyzeDrivingTimes(app.activity || [], { timeZone: 'UTC' }),
      warnings: card.warnings
    };
    const days = giorni(app.activity);
    if (days.length) {
      r.allDays = days;
      r.days = days.length;
      r.from = days[0].date;
      r.to = days[days.length - 1].date;
      r.km = days.reduce((s, d) => s + d.km, 0);
      r.last = days[days.length - 1];
    }
    return r;
  }

  async function parse(buffer, plates) {
    const L = await carica(), b = new Uint8Array(buffer);
    if (b.length < 100) return null;
    if (b[0] === 0x76) {
      const vu = L.parseVehicleUnit(b);
      if (!vu.overview && !vu.activities.length && !vu.technicalData) return null;
      const targa = (vu.overview?.registration?.number || '').replace(/\s/g, '');
      // senza panoramica la targa si cerca nel testo del file
      const testo = new TextDecoder('latin1').decode(b.subarray(0, 4000)).replace(/[\s\x00]/g, '');
      return {
        tipo: 'vu', vu, vrn: targa || (plates || []).find(p => testo.includes(p)) || null,
        warnings: [...vu.warnings, ...(vu.incomplete ? [vu.incomplete] : [])],
        firme: () => L.verifyVehicleUnit(vu)
      };
    }
    const r = scheda(L, L.parseCard(b));
    if (r) r.firme = () => L.verifyCard(b);
    return r;
  }

  // Data proposta: quella nel nome del file (AAAAMMGG), altrimenti la data di modifica
  function proposedDate(name, lastModified, today) {
    const m = name.match(/(20\d{2})[-_]?(0[1-9]|1[0-2])[-_]?(0[1-9]|[12]\d|3[01])/);
    const d = m ? `${m[1]}-${m[2]}-${m[3]}` : new Date(lastModified - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    return d > today ? today : d;
  }

  const api = { parse, proposedDate };
  if (typeof module !== 'undefined') module.exports = api; else root.DDD = api;
})(this);
