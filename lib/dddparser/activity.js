// CardDriverActivity (Annex 1C, Appendix 1): a cyclic buffer of CardActivityDailyRecord.

import { ACTIVITIES,               } from './codes.js';
import { ByteReader, ParseError } from './reader.js';

/** Parses EF Driver_Activity_Data and returns the days in chronological order (oldest first). */
export function parseDriverActivity(data            )                {
  const header = new ByteReader(data);
  const oldest = header.u16();
  const newest = header.u16();
  const buf = data.subarray(4);
  const size = buf.length;
  if (size === 0) return [];
  if (oldest >= size || newest >= size) {
    throw new ParseError(`Activity pointers out of range (oldest ${oldest}, newest ${newest}, size ${size})`);
  }

  // The buffer wraps around, so read every record through a linearised copy.
  const at = (pos        , n        )             => {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = buf[(pos + i) % size] ;
    return out;
  };

  const days                = [];
  let pos = oldest;
  // Records never overlap, so together they cover the ring at most once; a hostile length that
  // wraps back over records already read would otherwise decode the same bytes again and again.
  let consumed = 0;
  for (;;) {
    const head = new ByteReader(at(pos, 4));
    head.skip(2); // activityPreviousRecordLength
    const length = head.u16();
    if (length < 12 || consumed + length > size) break;
    consumed += length;

    const r = new ByteReader(at(pos, length), 4);
    const time = r.time();
    const presenceCounter = r.bcd(2);
    const distanceKm = r.u16();
    const changes                   = [];
    while (r.remaining >= 2) {
      const v = r.u16();
      // 0xFFFF is unused space; 0x0000 after the first entry is padding left by some cards
      // (as the first entry it is a valid "rest from 00:00").
      if (v === 0xffff || (v === 0 && changes.length > 0)) continue;
      const change = decodeChange(v, 'card');
      if (change) changes.push(change);
    }
    if (time) days.push({ date: time.slice(0, 10), presenceCounter, distanceKm, changes });

    if (pos === newest) break;
    pos = (pos + length) % size;
  }
  return days;
}

/**
 * ActivityChangeInfo, `scpaattttttttttt`: slot, c, card not inserted, activity, minute of the day.
 * In VU data memory c is the crew status. In a card record it is the crew status while the card is
 * inserted and "entered manually" (known) while it is not.
 * Returns null for a minute past the end of the day, which the 11 bits can hold but no record may.
 */
export function decodeChange(v        , source               )                        {
  const minute = v & 0x07ff;
  if (minute >= 1440) return null;
  const cardInserted = (v & 0x2000) === 0;
  const c = (v & 0x4000) !== 0;
  const change                 = {
    minute,
    time: `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`,
    activity: ACTIVITIES[(v >> 11) & 0x03] ,
    slot: v & 0x8000 ? 'co-driver' : 'driver',
    crew: c && (source === 'vu' || cardInserted),
    cardInserted,
  };
  if (source === 'card') change.manual = !cardInserted && c;
  return change;
}

/** Turns the change list of one day into contiguous intervals covering 00:00–24:00; changes outside the day are ignored. */
export function dayIntervals(day             )                     {
  const sorted = day.changes.filter((c) => Number.isInteger(c.minute) && c.minute >= 0 && c.minute < 1440).sort((a, b) => a.minute - b.minute);
  const out                     = [];
  sorted.forEach((c, i) => {
    const end = sorted[i + 1]?.minute ?? 1440;
    if (end > c.minute) {
      out.push({ activity: c.activity, slot: c.slot, cardInserted: c.cardInserted, manual: c.manual ?? false, start: c.minute, end });
    }
  });
  return out;
}

/** Minutes per activity for one day. */
export function daySummary(day             )                           {
  const totals                           = { rest: 0, availability: 0, work: 0, driving: 0 };
  for (const i of dayIntervals(day)) totals[i.activity] += i.end - i.start;
  return totals;
}
