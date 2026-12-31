// Driver card download file (.ddd): a sequence of
//   FID (2 bytes) | appendix (1 byte: 0 = Gen1 data, 1 = Gen1 signature, 2 = Gen2 data, 3 = Gen2 signature)
//   | length (2 bytes) | data
// as defined in Annex 1C, Appendix 7 (data downloading protocols), section 3.

import { parseDriverActivity,                  } from './activity.js';
import { eventFaultType, placeEntryType, specificConditionType,                     } from './codes.js';
import { ByteReader, ParseError } from './reader.js';

export const FID = {
  ICC: 0x0002,
  IC: 0x0005,
  APPLICATION_IDENTIFICATION: 0x0501,
  EVENTS_DATA: 0x0502,
  FAULTS_DATA: 0x0503,
  DRIVER_ACTIVITY_DATA: 0x0504,
  VEHICLES_USED: 0x0505,
  PLACES: 0x0506,
  CURRENT_USAGE: 0x0507,
  CONTROL_ACTIVITY_DATA: 0x0508,
  CARD_DOWNLOAD: 0x050e,
  IDENTIFICATION: 0x0520,
  DRIVING_LICENCE_INFO: 0x0521,
  SPECIFIC_CONDITIONS: 0x0522,
  VEHICLE_UNITS_USED: 0x0523,
  GNSS_PLACES: 0x0524,
  APPLICATION_IDENTIFICATION_V2: 0x0525,
  // Generation 2 version 2 (Regulation (EU) 2023/980).
  PLACES_AUTHENTICATION: 0x0526,
  GNSS_PLACES_AUTHENTICATION: 0x0527,
  BORDER_CROSSINGS: 0x0528,
  LOAD_UNLOAD_OPERATIONS: 0x0529,
  LOAD_TYPE_ENTRIES: 0x0530,
  // Workshop, control and company cards.
  WORKSHOP_CARD_DOWNLOAD: 0x0509,
  CALIBRATION: 0x050a,
  CONTROLLER_ACTIVITY_DATA: 0x050c,
  COMPANY_ACTIVITY_DATA: 0x050d,
  // Certificates.
  CARD_CERTIFICATE: 0xc100,
  CARD_SIGN_CERTIFICATE: 0xc101,
  CA_CERTIFICATE: 0xc108,
  LINK_CERTIFICATE: 0xc109,
}         ;

const CARD_TYPES                           = { 1: 'driver', 2: 'workshop', 3: 'control', 4: 'company' };

/** Gen2 v2. */

/** Gen2 v2. */

/** Gen2 v2. */

/** Workshop cards: a calibration performed with the card. */

/** Control cards: a control performed with the card. */

/** Company cards: a lock, unlock or download performed with the card. */

/** Any tachograph card download; `cardType` says which. */

/** Splits a .ddd file into its TLV records. */
export function readFiles(bytes            )            {
  const { files, error } = readFilesLenient(bytes);
  if (error) throw new ParseError(error);
  return files;
}

/** Like readFiles, but returns the files read before the first framing error. */
function readFilesLenient(bytes            )                                             {
  const r = new ByteReader(bytes);
  const files            = [];
  while (r.remaining > 0) {
    if (r.remaining < 5) return { files, error: `Trailing ${r.remaining} bytes at offset ${r.offset}` };
    const start = r.offset;
    const fid = r.u16();
    const appendix = r.u8();
    const length = r.u16();
    if (appendix > 3) return { files, error: `Invalid file type ${appendix} for FID 0x${hex(fid)} at offset ${start}` };
    if (length > r.remaining) {
      return { files, error: `File 0x${hex(fid)} at offset ${start} is truncated (${r.remaining} of ${length} bytes)` };
    }
    files.push({ fid, generation: appendix < 2 ? 1 : 2, signature: appendix % 2 === 1, data: r.raw(length) });
  }
  return { files, error: null };
}

/**
 * Parses a tachograph card download (.ddd): driver, workshop, control or company card, Gen1 and Gen2.
 * Throws ParseError for vehicle unit downloads and input that is not a card file. A malformed elementary
 * file or a truncated download does not throw: what could be read is returned and the problem is listed
 * in `warnings`.
 */
export function parseCard(input                          )       {
  const whole = input instanceof Uint8Array ? input : new Uint8Array(input);
  // Card download taken through a vehicle unit (Annex 1C, TRTP 06): the prefix is stripped once.
  const bytes = whole[0] === 0x76 && whole[1] === 0x06 ? whole.subarray(2) : whole;
  if (bytes[0] === 0x76) {
    throw new ParseError('This is a vehicle unit download: use parseVehicleUnit');
  }
  const { files, error } = readFilesLenient(bytes);
  const warnings           = error ? [error] : [];
  if (!files.some((f) => f.fid === FID.IDENTIFICATION || f.fid === FID.APPLICATION_IDENTIFICATION)) {
    throw new ParseError(error ?? 'Not a tachograph card file: no identification data');
  }

  const appId = files.find((f) => f.fid === FID.APPLICATION_IDENTIFICATION && !f.signature && f.data.length > 0);
  const cardType = (appId && CARD_TYPES[appId.data[0] ]) || 'driver';
  const gen1 = parseApplication(files.filter((f) => f.generation === 1 && !f.signature), 1, cardType, warnings);
  const gen2Files = files.filter((f) => f.generation === 2 && !f.signature);
  const card       = { cardType, generation: gen2Files.length ? 2 : 1, gen1, files, warnings };
  if (gen2Files.length) {
    card.gen2 = parseApplication(gen2Files, 2, cardType, warnings);
    card.gen2Version = gen2Files.some((f) => f.fid === FID.APPLICATION_IDENTIFICATION_V2) ? 2 : 1;
  }
  return card;
}

/** Same as parseCard; kept as the name most callers look for. */
export function parseDriverCard(input                          )             {
  return parseCard(input);
}

function parseApplication(files           , gen            , cardType          , warnings          )                      {
  const out                      = {};
  const seen = new Set        ();
  for (const { fid, data } of files) {
    // verifyCard fails a download that repeats a file; the first copy is kept so that nothing replaces signed data.
    if (seen.has(fid)) {
      warnings.push(`Gen${gen} file 0x${hex(fid)} appears more than once: the later copy was ignored`);
      continue;
    }
    seen.add(fid);
    if (data.length === 0) continue;
    try {
      parseFile(out, fid, data, gen, cardType);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      warnings.push(`Gen${gen} file 0x${hex(fid)} skipped: ${why}`);
    }
  }
  mergeAuthentication(out, files);
  return out;
}

function parseFile(out                     , fid        , data            , gen            , cardType          )       {
    const r = new ByteReader(data);
    switch (fid) {
      case FID.IDENTIFICATION:
        out.identification = parseIdentification(r, cardType);
        break;
      case FID.DRIVING_LICENCE_INFO:
        out.drivingLicence = {
          issuingAuthority: r.text(35),
          issuingNation: r.nation(),
          number: r.ia5(16),
        };
        break;
      case FID.CARD_DOWNLOAD:
        out.lastDownload = r.time();
        break;
      case FID.EVENTS_DATA:
        out.events = records(r, 24, readEventOrFault);
        break;
      case FID.FAULTS_DATA:
        out.faults = records(r, 24, readEventOrFault);
        break;
      case FID.DRIVER_ACTIVITY_DATA:
        out.activity = parseDriverActivity(data);
        break;
      case FID.VEHICLES_USED: {
        const newest = r.u16();
        out.vehicles = chronological(records(r, gen === 1 ? 31 : 48, (x) => readVehicle(x, gen), true), newest);
        break;
      }
      case FID.PLACES: {
        const newest = gen === 1 ? r.u8() : r.u16();
        out.places = chronological(records(r, gen === 1 ? 10 : 21, (x) => readPlace(x, gen), true), newest);
        break;
      }
      case FID.CURRENT_USAGE: {
        const sessionOpenTime = r.time();
        const vehicle = r.vehicleRegistration();
        out.currentUsage = sessionOpenTime || vehicle ? { sessionOpenTime, vehicle } : null;
        break;
      }
      case FID.CONTROL_ACTIVITY_DATA:
        out.controlActivity = readControlActivity(r);
        break;
      case FID.SPECIFIC_CONDITIONS: {
        if (gen === 2) r.skip(2); // conditionPointerNewestRecord
        out.specificConditions = records(r, 5, readSpecificCondition)
          .filter((c)                         => c !== null)
          .sort((a, b) => (a.time ?? '').localeCompare(b.time ?? ''));
        break;
      }
      case FID.VEHICLE_UNITS_USED: {
        const newest = r.u16();
        out.vehicleUnits = chronological(records(r, 10, readVehicleUnit, true), newest);
        break;
      }
      case FID.GNSS_PLACES: {
        const newest = r.u16();
        out.gnssPlaces = chronological(records(r, 18, readGnssPlace, true), newest);
        break;
      }
      case FID.BORDER_CROSSINGS: {
        const newest = pointer(r, 17);
        out.borderCrossings = chronological(records(r, 17, readBorderCrossing, true), newest);
        break;
      }
      case FID.LOAD_UNLOAD_OPERATIONS: {
        const newest = pointer(r, 20);
        out.loadUnloadOperations = chronological(records(r, 20, readLoadUnload, true), newest);
        break;
      }
      case FID.LOAD_TYPE_ENTRIES: {
        const newest = pointer(r, 5);
        out.loadTypeEntries = chronological(records(r, 5, readLoadTypeEntry, true), newest);
        break;
      }
      case FID.WORKSHOP_CARD_DOWNLOAD:
        if (cardType === 'workshop') out.calibrationsSinceDownload = r.u16();
        break;
      case FID.CALIBRATION:
        out.calibrations = readCalibrations(r, gen);
        break;
      case FID.CONTROLLER_ACTIVITY_DATA: {
        const newest = r.u16();
        const size = gen === 1 ? 46 : 47;
        out.controllerActivities = chronological(records(r, size, (x) => readControllerActivity(x, gen), true), newest);
        break;
      }
      case FID.COMPANY_ACTIVITY_DATA: {
        const newest = r.u16();
        const size = gen === 1 ? 46 : 47;
        out.companyActivities = chronological(records(r, size, (x) => readCompanyActivity(x, gen), true), newest);
        break;
      }
    }
}

/**
 * Gen2 v2 cyclic buffers start with a newest-record pointer. The data dictionary declares it as an
 * INTEGER sized by the record count; real cards use 2 bytes, but 1-byte pointers have been seen, so the
 * width is inferred from the data length.
 */
function pointer(r            , recordSize        )         {
  return (r.remaining - 2) % recordSize === 0 ? r.u16() : r.u8();
}

/** CardIdentification (65 bytes) followed by the card holder identification for the card type. */
function parseIdentification(r            , cardType          )                 {
  const issuingNation = r.nation();
  const id = r.ia5(cardType === 'driver' ? 14 : 13);
  const rest = r.ia5(cardType === 'driver' ? 2 : 3);
  const head = {
    issuingNation,
    cardNumber: id + rest,
    driverId: cardType === 'driver' ? id : '',
    issuingAuthority: r.text(35),
    issueDate: r.time(),
    validFrom: r.time(),
    expiryDate: r.time(),
  };
  if (cardType === 'driver') {
    return { ...head, surname: r.text(35), firstNames: r.text(35), birthDate: r.date(), preferredLanguage: r.ia5(2) };
  }
  const organisationName = r.text(35);
  const organisationAddress = r.text(35);
  if (cardType === 'company') {
    return { ...head, surname: '', firstNames: '', birthDate: null, preferredLanguage: r.ia5(2), organisationName, organisationAddress };
  }
  return {
    ...head,
    surname: r.text(35),
    firstNames: r.text(35),
    birthDate: null,
    preferredLanguage: r.ia5(2),
    organisationName,
    organisationAddress,
  };
}

/**
 * Reads fixed-size records until the data ends. Empty slots are dropped unless `keepSlots` is set,
 * in which case they stay as null so that the newest-record pointer still indexes the array.
 */

function records   (r            , size        , read                             , keepSlots = false)               {
  const out               = [];
  while (r.remaining >= size) {
    const sub = new ByteReader(r.raw(size));
    const value = isBlank(sub.bytes) ? null : read(sub);
    if (value !== null || keepSlots) out.push(value);
  }
  return out;
}

/** Rotates a cyclic record buffer so that the record after `newest` comes first, and drops empty slots. */
function chronological   (slots              , newest        )      {
  const pivot = newest + 1 <= slots.length ? newest + 1 : 0;
  return [...slots.slice(pivot), ...slots.slice(0, pivot)].filter((x)         => x !== null);
}

function isBlank(b            )          {
  return b.every((x) => x === 0x00) || b.every((x) => x === 0xff);
}

function readEventOrFault(r            )                      {
  const typeCode = r.u8();
  const begin = r.time();
  const end = r.time();
  const vehicle = r.vehicleRegistration();
  if (!begin && !end) return null;
  return { type: eventFaultType(typeCode), typeCode, begin, end, vehicle };
}

/** OdometerShort with 0xFFFFFF ("not yet known") as null. */
function km(r            )                {
  const v = r.odometer();
  return v === 0xffffff ? null : v;
}

function readVehicle(r            , gen            )                     {
  const v              = {
    odometerBeginKm: km(r),
    odometerEndKm: km(r),
    firstUse: r.time(),
    lastUse: r.time(),
    registration: r.vehicleRegistration(),
    vuDataBlockCounter: r.bcd(2),
  };
  if (gen === 2) v.vin = r.ia5(17);
  return v.firstUse || v.lastUse ? v : null;
}

/** GNSSPlaceRecord: timestamp (4), accuracy (1), latitude (3), longitude (3). */
function readGnss(r            )            {
  return { timestamp: r.time(), accuracy: r.u8(), latitude: geo(r.s24()), longitude: geo(r.s24()) };
}

/** GeoCoordinates are ±DDMM.M × 10 (e.g. 60100 = 60°10.0′). 0x7FFFFF means unknown. */
function geo(v        )                {
  if (v === 0x7fffff) return null;
  const abs = Math.abs(v);
  const degrees = Math.floor(abs / 1000);
  const minutes = (abs % 1000) / 10;
  return Math.sign(v) * Math.round((degrees + minutes / 60) * 1e6) / 1e6;
}

function readPlace(r            , gen            )               {
  const p        = {
    time: r.time(),
    entryType: placeEntryType(r.u8()),
    country: r.nation(),
    region: r.u8(),
    odometerKm: km(r),
  };
  if (gen === 2) p.gnss = readGnss(r);
  return p;
}

function readGnssPlace(r            )                   {
  const time = r.time();
  const position = readGnss(r);
  const odometerKm = km(r);
  return time ? { time, position, odometerKm } : null;
}

function readVehicleUnit(r            )                         {
  const time = r.time();
  if (!time) return null;
  return { time, manufacturerCode: r.u8(), deviceId: r.u8(), softwareVersion: r.ia5(4) };
}

function readControlActivity(r            )                         {
  const t = r.u8();
  const time = r.time();
  r.skip(1); // control card type
  const nation = r.nation();
  const number = r.ia5(16);
  const vehicle = r.vehicleRegistration();
  const downloadPeriodBegin = r.time();
  const downloadPeriodEnd = r.time();
  if (!time) return null;
  return {
    type: controlType(t),
    time,
    controlCardNumber: nation ? `${nation} ${number}` : number,
    vehicle,
    downloadPeriodBegin,
    downloadPeriodEnd,
  };
}

/** GNSSPlaceAuthRecord: GNSSPlaceRecord (11) + PositionAuthenticationStatus (1). */
function readGnssAuth(r            )            {
  const p = readGnss(r);
  p.authenticated = authStatus(r.u8());
  return p;
}

function authStatus(v        )                 {
  return v === 1 ? true : v === 0 ? false : null;
}

function readBorderCrossing(r            )                        {
  const countryLeft = r.nation();
  const countryEntered = r.nation();
  const position = readGnssAuth(r);
  return { countryLeft, countryEntered, position, odometerKm: km(r) };
}

const OPERATIONS = ['unknown_0', 'load', 'unload', 'load_unload']         ;

function readLoadUnload(r            )                             {
  const time = r.time();
  const code = r.u8();
  const position = readGnssAuth(r);
  const operation                          = code >= 1 && code <= 3 ? OPERATIONS[code]  : `unknown_${code}`;
  return { time, operation, position, odometerKm: km(r) };
}

const LOAD_TYPES = ['not_defined', 'goods', 'passengers']         ;

function readLoadTypeEntry(r            )                       {
  const time = r.time();
  const code = r.u8();
  return { time, loadType: LOAD_TYPES[code] ?? `unknown_${code}` };
}

/**
 * EF Places_Authentication / GNSS_Places_Authentication (Gen2 v2) hold one PlaceAuthStatusRecord /
 * GNSSAuthStatusADRecord (time 4 + status 1) per place; the status is copied onto the matching place.
 */
function mergeAuthentication(out                     , files           )       {
  const statuses = (fid        )                              => {
    const m = new Map                        ();
    const file = files.find((f) => f.fid === fid);
    if (!file || file.data.length < 2) return m;
    const r = new ByteReader(file.data);
    pointer(r, 5);
    while (r.remaining >= 5) {
      const t = r.time();
      const s = authStatus(r.u8());
      if (t) m.set(t, s);
    }
    return m;
  };
  const places = statuses(FID.PLACES_AUTHENTICATION);
  for (const p of out.places ?? []) if (p.gnss && p.time && places.has(p.time)) p.gnss.authenticated = places.get(p.time) ;
  const gnss = statuses(FID.GNSS_PLACES_AUTHENTICATION);
  for (const p of out.gnssPlaces ?? []) if (p.time && gnss.has(p.time)) p.position.authenticated = gnss.get(p.time) ;
}

const CALIBRATION_PURPOSES                         = {
  0: 'reserved',
  1: 'activation',
  2: 'first_installation',
  3: 'installation',
  4: 'periodic_inspection',
  5: 'vrn_entry_by_company',
  6: 'time_adjustment_without_calibration',
};

/**
 * WorkshopCardCalibrationData: calibrationTotalNumber (2), calibrationPointerNewestRecord (1), records.
 * Gen1 records are 105 bytes. Gen2 appends GNSS and remote communication serial numbers and seal data,
 * Gen2 v2 a few more fields; the record size is inferred from the data length and only the common
 * part plus the two serial numbers are decoded.
 */
function readCalibrations(r            , gen            )                    {
  r.skip(2);
  const newest = r.u8();
  const sizes = gen === 1 ? [105] : [177, 183, 105];
  const size = sizes.find((s) => r.remaining % s === 0) ?? sizes[0] ;
  return chronological(records(r, size, (x) => readCalibration(x, size > 105)), newest);
}

function readCalibration(r            , gen2         )                         {
  const code = r.u8();
  const c                  = {
    purpose: CALIBRATION_PURPOSES[code] ?? `unknown_${code}`,
    vin: r.ia5(17),
    vehicle: r.vehicleRegistration(),
    wConstant: r.u16(),
    kConstant: r.u16(),
    tyreCircumferenceMm: Math.round(r.u16() / 8),
    tyreSize: r.ia5(15),
    authorisedSpeedKmh: r.u8(),
    oldOdometerKm: km(r),
    newOdometerKm: km(r),
    oldTime: r.time(),
    newTime: r.time(),
    nextCalibrationDate: r.time(),
    vuPartNumber: r.ia5(16),
    vuSerialNumber: serial(r),
    sensorSerialNumber: serial(r),
  };
  if (gen2) {
    c.gnssSerialNumber = serial(r);
    c.remoteCommunicationSerialNumber = serial(r);
  }
  return c.newTime || c.vin ? c : null;
}

/** ExtendedSerialNumber: serialNumber (4), monthYear BCD (2), type (1), manufacturerCode (1). */
function serial(r            )         {
  const b = r.raw(8);
  if (b.every((x) => x === 0 || x === 0xff)) return '';
  const n = ((b[0]  << 24) >>> 0) + (b[1]  << 16) + (b[2]  << 8) + b[3] ;
  const my = Array.from(b.subarray(4, 6), (x) => x.toString(16).padStart(2, '0')).join('');
  return `${n}-${my}-${b[6] .toString(16).padStart(2, '0')}${b[7] .toString(16).padStart(2, '0')}`;
}

/** FullCardNumber: cardType (1), issuing nation (1), card number (16); Gen2 adds the card generation (1). */
function readFullCardNumber(r            , gen            )                        {
  const type = r.u8();
  const nation = r.nation();
  const number = r.ia5(16);
  const generation = gen === 2 ? r.u8() : undefined;
  if (!number && !nation) return null;
  const card                 = { cardType: CARD_TYPES[type] ?? null, nation, number };
  if (generation !== undefined) card.generation = generation;
  return card;
}

function controlType(t        )                          {
  return {
    cardDownload: (t & 0x80) !== 0,
    vuDownload: (t & 0x40) !== 0,
    printing: (t & 0x20) !== 0,
    display: (t & 0x10) !== 0,
    calibrationCheck: (t & 0x08) !== 0,
  };
}

function readControllerActivity(r            , gen            )                            {
  const t = r.u8();
  const time = r.time();
  const controlledCard = readFullCardNumber(r, gen);
  const vehicle = r.vehicleRegistration();
  const downloadPeriodBegin = r.time();
  const downloadPeriodEnd = r.time();
  if (!time) return null;
  return { type: controlType(t), time, controlledCard, vehicle, downloadPeriodBegin, downloadPeriodEnd };
}

const COMPANY_ACTIVITIES = ['unknown_0', 'card_download', 'vu_download', 'vu_lock_in', 'vu_lock_out']         ;

function readCompanyActivity(r            , gen            )                         {
  const code = r.u8();
  const time = r.time();
  const card = readFullCardNumber(r, gen);
  const vehicle = r.vehicleRegistration();
  const downloadPeriodBegin = r.time();
  const downloadPeriodEnd = r.time();
  if (!time) return null;
  const type                          = code >= 1 && code <= 4 ? COMPANY_ACTIVITIES[code]  : `unknown_${code}`;
  return { type, time, card, vehicle, downloadPeriodBegin, downloadPeriodEnd };
}

function readSpecificCondition(r            )                           {
  const time = r.time();
  const code = r.u8();
  if (!time && code === 0) return null;
  return { time, type: specificConditionType(code) };
}

function hex(n        )         {
  return n.toString(16).padStart(4, '0');
}
