// Gen1 vehicle unit transfers (TREP 0x01-0x05). The layouts are fixed apart from record counts that
// precede each variable part; the transfer ends with a 128-byte RSA signature, which the caller reads.
// Ported in part from way-platform/tachograph-go (MIT, Copyright (c) 2025 Way Data Technologies Oy).

import { changeList, datePart, km, slotStatus } from './vu-common.js';
import {
  readCalibration,
  readCompanyLock,
  readControlActivity,
  readDownload,
  readEventFault,
  readIdentification,
  readOverspeedControl,
  readOverspeedEvent,
  readPlace,
  readSensor,
  readSession,
  readSpecificCondition,
  readSpeedBlock,
  readTimeAdjustment,
} from './vu-records.js';

export const GEN1_SIGNATURE_SIZE = 128;
export const GEN1_CERTIFICATE_SIZE = 194;

function repeat   (count        , fn                )      {
  const out      = [];
  for (let i = 0; i < count; i++) {
    const v = fn();
    if (v !== null) out.push(v);
  }
  return out;
}

/** TREP 0x01. */
export function parseGen1Overview(r            )             {
  const mscaCertificate = r.raw(GEN1_CERTIFICATE_SIZE).slice();
  const vuCertificate = r.raw(GEN1_CERTIFICATE_SIZE).slice();
  const vin = r.ia5(17);
  const registration = r.vehicleRegistration();
  const currentDateTime = r.time();
  const begin = r.time();
  const end = r.time();
  const slots = r.u8();
  const lastDownload = readDownload(r, false);
  const companyLocks                  = repeat(r.u8(), () => readCompanyLock(r, false));
  const controlActivities                      = repeat(r.u8(), () => readControlActivity(r, false));
  return {
    vin,
    registration,
    currentDateTime,
    downloadablePeriod: { begin, end },
    cardSlotsStatus: { driver: slotStatus(slots & 0x0f), codriver: slotStatus(slots >> 4) },
    lastDownload,
    companyLocks,
    controlActivities,
    mscaCertificate,
    vuCertificate,
  };
}

/** TREP 0x02: one day. */
export function parseGen1Activities(r            )                {
  const time = r.time();
  const odometerMidnightKm = km(r);
  const sessions = repeat(r.u16(), () => readSession(r, false));
  const changes = changeList(repeat(r.u16(), () => r.u16()));
  const places = repeat(r.u8(), () => readPlace(r, 'gen1'));
  const specificConditions                      = repeat(r.u16(), () => readSpecificCondition(r));
  return {
    date: datePart(time),
    presenceCounter: null,
    distanceKm: 0,
    odometerMidnightKm,
    changes,
    sessions,
    places,
    specificConditions,
  };
}

/** TREP 0x03. */
export function parseGen1Events(r            )                    {
  const faults = repeat(r.u8(), () => readEventFault(r, false, false));
  const events = repeat(r.u8(), () => readEventFault(r, false, true));
  const control                     = readOverspeedControl(r);
  const overspeedEvents = repeat(r.u8(), () => readOverspeedEvent(r, false));
  const timeAdjustments = repeat(r.u8(), () => readTimeAdjustment(r, false));
  return { faults, events, overspeedControl: control, overspeedEvents, timeAdjustments };
}

/** TREP 0x04. */
export function parseGen1DetailedSpeed(r            )                         {
  return repeat(r.u16(), () => readSpeedBlock(r));
}

/** TREP 0x05. */
export function parseGen1Technical(r            )                  {
  const identification = readIdentification(r, false);
  const sensor = readSensor(r, false);
  const calibrations                  = repeat(r.u8(), () => readCalibration(r, 167));
  return { identification, pairedSensors: [sensor], gnssFacilities: [], calibrations };
}
