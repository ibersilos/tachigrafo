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
      if (date) days.push({ date, km: r16(pos + 10) });
      if (pos % n === newest % n) return days.length ? days : null;
      pos = (pos + len) % n;
    }
    return null; // ultimo record non raggiunto: dati incompleti, meglio nessun periodo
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
    const days = activity(get(0x0504));
    if (days) {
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
