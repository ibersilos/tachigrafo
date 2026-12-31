// Lettura dei file .ddd scaricati con la DownloadKey (Reg. UE 165/2014, struttura Annex 1B/1C)
(function (root) {
  const latin = (b, a, z) => String.fromCharCode(...b.subarray(a, z)).replace(/[\x00-\x1f\xff]/g, '').trim();
  const u16 = (b, i) => (b[i] << 8) | b[i + 1];
  const u32 = (b, i) => b[i] * 0x1000000 + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]);
  const iso = ts => (ts > 100000 && ts < 0xFFFFFFFF) ? new Date(ts * 1000).toISOString().slice(0, 10) : null;

  // File scheda: blocchi FID(2) tipo(1) lunghezza(2) dati. Tipo 0/2 = dati, 1/3 = firma
  function cardBlocks(b) {
    const out = {};
    let i = 0;
    while (i + 5 <= b.length) {
      const fid = u16(b, i), type = b[i + 2], len = u16(b, i + 3);
      if (type > 3 || i + 5 + len > b.length) return null;
      if ((type === 0 || type === 2) && !out[fid + ':' + type]) out[fid + ':' + type] = b.subarray(i + 5, i + 5 + len);
      i += 5 + len;
    }
    return i === b.length ? out : null;
  }

  // EF_Driver_Activity_Data: buffer circolare di record giornalieri
  function activity(a) {
    if (!a || a.length < 16) return null;
    const ring = a.subarray(4), n = ring.length;
    const at = i => ring[i % n];
    const r16 = i => (at(i) << 8) | at(i + 1);
    let pos = u16(a, 0);
    const newest = u16(a, 2), days = [];
    for (let k = 0; k < 400; k++) {
      const len = r16(pos + 2);
      if (len < 12 || len > n) break;
      const ts = at(pos + 4) * 0x1000000 + ((at(pos + 5) << 16) | (at(pos + 6) << 8) | at(pos + 7));
      const date = iso(ts);
      const changes = [];
      for (let o = 12; o + 2 <= len; o += 2) {
        const w = r16(pos + o);
        // bit: slot(15) equipaggio(14) scheda non inserita(13) attivita(12-11) minuto(10-0)
        const out = (w >> 13) & 1, known = !out || ((w >> 14) & 1);
        changes.push({ min: w & 0x7ff, act: known ? ['riposo', 'disponibilita', 'lavoro', 'guida'][(w >> 11) & 3] : 'ignoto', inserted: !out });
      }
      if (date) days.push({ date, km: r16(pos + 10), changes });
      if (pos % n === newest % n) return days.length ? days : null;
      pos = (pos + len) % n;
    }
    return null; // ultimo record non raggiunto: dati incompleti, meglio nessun periodo
  }

  const plate = (b, i) => latin(b, i + 2, i + 15); // nazione(1) codePage(1) targa(13)

  // EF_Vehicles_Used: puntatore(2) + record da 31 byte
  function vehicles(v) {
    const out = [];
    for (let i = 2; v && i + 31 <= v.length; i += 31) {
      const from = u32(v, i + 6);
      if (!iso(from)) continue;
      const to = u32(v, i + 10), a = (v[i] << 16) | u16(v, i + 1), z = (v[i + 3] << 16) | u16(v, i + 4);
      out.push({ vrn: plate(v, i + 14), from, to: iso(to) ? to : null, odoFrom: a, odoTo: z === 0xffffff ? null : z });
    }
    return out.sort((x, y) => x.from - y.from);
  }

  // EF_Places (Gen1): puntatore(1) + record da 10 byte
  function places(v) {
    const out = [];
    for (let i = 1; v && i + 10 <= v.length; i += 10) {
      const t = u32(v, i);
      if (!iso(t)) continue;
      out.push({ time: t, type: v[i + 4], country: v[i + 5], odo: (v[i + 7] << 16) | u16(v, i + 8) });
    }
    return out.sort((x, y) => x.time - y.time);
  }

  // EF_Events_Data / EF_Faults_Data: record da 24 byte
  function records(v) {
    const out = [];
    for (let i = 0; v && i + 24 <= v.length; i += 24) {
      const code = v[i], from = u32(v, i + 1);
      if (!code || !iso(from)) continue;
      const to = u32(v, i + 5);
      out.push({ code, from, to: iso(to) ? to : null, vrn: plate(v, i + 9) });
    }
    return out.sort((x, y) => x.from - y.from);
  }

  function parseCard(b) {
    const blocks = cardBlocks(b);
    if (!blocks) return null;
    const get = fid => blocks[fid + ':0'] || blocks[fid + ':2'];
    const id = get(0x0520);
    if (!id || id.length < 137) return null;
    const r = {
      tipo: 'scheda',
      cardNumber: latin(id, 1, 17),
      validityEnd: iso(u32(id, 61)),
      holderSurname: latin(id, 66, 101),
      holderFirstname: latin(id, 102, 137)
    };
    const cur = get(0x0507); // sessionOpenTime(4) nazione(1) codePage(1) targa(13)
    if (cur && cur.length >= 19) r.vrn = latin(cur, 6, 19) || null;
    const only = fid => blocks[fid + ':0']; // i record Gen2 hanno lunghezze diverse
    r.vehicles = vehicles(only(0x0505));
    r.places = places(only(0x0506));
    r.events = records(only(0x0502));
    r.faults = records(only(0x0503));
    const days = activity(get(0x0504));
    if (days) {
      r.allDays = days;
      r.days = days.length;
      r.from = days[0].date;
      r.to = days[days.length - 1].date;
      r.km = days.reduce((s, d) => s + d.km, 0);
      r.last = days[days.length - 1];
    }
    return r;
  }

  // File del tachigrafo (VU): inizia con SID 0x76 e TREP. Qui si riconoscono solo tipo e targa.
  function parseVu(b, plates) {
    if (b.length < 100 || b[0] !== 0x76) return null;
    const text = new TextDecoder('latin1').decode(b.subarray(0, 4000)).replace(/[\s\x00]/g, '');
    return { tipo: 'vu', vrn: (plates || []).find(p => text.includes(p)) || null };
  }

  function parse(buffer, plates) {
    const b = new Uint8Array(buffer);
    return parseVu(b, plates) || parseCard(b);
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
