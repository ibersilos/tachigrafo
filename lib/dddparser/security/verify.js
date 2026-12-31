// Public verification API: driver card (and other card) downloads and vehicle unit downloads.

import { FID, readFiles,              } from '../card.js';
import {
  buildGen2Pool,
  GEN1_CARD_TYPES,
  GEN1_VU_TYPES,
  GEN2_CARD_SIGN_TYPES,
  GEN2_VU_SIGN_TYPES,
  verifyGen1Chain,
  verifyGen2Chain,

} from './chain.js';
import { verifyGen2Data } from './ecc.js';
import { ERCA_GEN1_ROOT_KEY, ERCA_GEN2_ROOT_CERTIFICATE } from './roots.js';
import { parseGen1RootKey, verifyRsaSha1 } from './rsa.js';

function message(e         )         {
  return e instanceof Error ? e.message : String(e);
}

function gen1Anchors(options               )               {
  // An invalid date compares false against both validity bounds and would let an expired chain pass.
  if (options.at !== undefined && !Number.isFinite(options.at.getTime())) throw new Error('Invalid options.at: not a valid date');
  const anchors               = [];
  if (options.embeddedRoots !== false) anchors.push(parseGen1RootKey(ERCA_GEN1_ROOT_KEY));
  (options.gen1Roots ?? []).forEach((bytes, i) => {
    try {
      anchors.push(parseGen1RootKey(bytes));
    } catch (e) {
      throw new Error(`Invalid Gen1 root key #${i}: ${message(e)}`);
    }
  });
  return anchors;
}

function gen2Roots(options               )               {
  return [...(options.embeddedRoots !== false ? [ERCA_GEN2_ROOT_CERTIFICATE] : []), ...(options.gen2Roots ?? [])];
}

async function checkItem(
  id                                               ,
  data                   ,
  signature                   ,
  verifier                 ,
)                            {
  const fail = (error        )                   => ({ ...id, ok: false, error });
  if (!signature || signature.length === 0) return fail('Signature missing');
  if (!data) return fail('Signed data missing');
  if (!verifier) return fail('Signing certificate not available');
  try {
    return (await verifier(data, signature)) ? { ...id, ok: true } : fail('Signature does not match the data');
  } catch (e) {
    return fail(`Signature cannot be verified: ${message(e)}`);
  }
}

function generationReport(generation       , chain                      , items                    )                   {
  const report                   = {
    generation,
    valid: chain.trusted && items.length > 0 && items.every((i) => i.ok),
    chain: chain.steps,
    items,
  };
  if (items.length === 0) report.error = 'No signed data to verify';
  return report;
}

function overall(generations                    , error         )                     {
  const report                     = { valid: !error && generations.length > 0 && generations.every((g) => g.valid), generations };
  if (error) report.error = error;
  else if (generations.length === 0) report.error = 'No signed data to verify';
  return report;
}

// ---------------------------------------------------------------------------------------------
// Cards

const FID_NAMES = new Map                (Object.entries(FID).map(([name, fid]) => [fid, name.toLowerCase()]));

function fidName(fid        )         {
  return FID_NAMES.get(fid) ?? `fid_0x${fid.toString(16).padStart(4, '0')}`;
}

// EFs without a signature in the download: chip and card identification, and the certificates themselves.
const UNSIGNED_FIDS = new Set        ([FID.ICC, FID.IC, FID.CARD_CERTIFICATE, FID.CARD_SIGN_CERTIFICATE, FID.CA_CERTIFICATE, FID.LINK_CERTIFICATE]);

async function verifyCardGeneration(
  files                    ,
  generation       ,
  options               ,
  anchors              ,
)                            {
  const mine = files.filter((f) => f.generation === generation);
  const data = mine.filter((f) => !f.signature);
  const sigs = mine.filter((f) => f.signature);
  const dataOf = (fid        )                    => data.find((f) => f.fid === fid)?.data ?? null;
  const nonEmpty = (b                   )                    => (b && b.length > 0 ? b : null);

  let chain                      ;
  let verifier                  = null;
  if (generation === 1) {
    const result = await verifyGen1Chain({
      anchors,
      ca: nonEmpty(dataOf(FID.CA_CERTIFICATE)),
      equipment: nonEmpty(dataOf(FID.CARD_CERTIFICATE)),
      caLabel: 'Gen1 CA certificate (EF 0xC108)',
      equipmentLabel: 'Gen1 card certificate (EF 0xC100)',
      equipmentTypes: GEN1_CARD_TYPES,
      at: options.at,
    });
    const key = result.signer;
    if (key) verifier = (d, s) => verifyRsaSha1(d, s, key);
    chain = result;
  } else {
    const links = [...(options.linkCertificates ?? []), ...data.filter((f) => f.fid === FID.LINK_CERTIFICATE).map((f) => f.data)];
    const pool = await buildGen2Pool(gen2Roots(options), links, options.at);
    const result = await verifyGen2Chain({
      pool,
      ca: nonEmpty(dataOf(FID.CA_CERTIFICATE)),
      equipment: nonEmpty(dataOf(FID.CARD_SIGN_CERTIFICATE)),
      caLabel: 'Gen2 CA certificate (EF 0xC108)',
      equipmentLabel: 'Gen2 card signing certificate (EF 0xC101)',
      equipmentTypes: GEN2_CARD_SIGN_TYPES,
      at: options.at,
    });
    const signer = result.signer;
    if (signer) verifier = (d, s) => verifyGen2Data(d, s, signer);
    chain = result;
  }

  // A second copy of a file would be parsed in place of the one whose signature is checked here.
  const copies = new Map                ();
  for (const f of mine) copies.set(`${f.fid}:${f.signature}`, (copies.get(`${f.fid}:${f.signature}`) ?? 0) + 1);
  const repeated = (fid        )          => (copies.get(`${fid}:false`) ?? 0) > 1 || (copies.get(`${fid}:true`) ?? 0) > 1;

  const items                     = [];
  const seen = new Set        ();
  for (const f of data) {
    if (UNSIGNED_FIDS.has(f.fid) || seen.has(f.fid)) continue;
    seen.add(f.fid);
    const id = { fid: f.fid, name: fidName(f.fid) };
    if (repeated(f.fid)) {
      items.push({ ...id, ok: false, error: 'File appears more than once in the download' });
      continue;
    }
    const sig = sigs.find((s) => s.fid === f.fid)?.data ?? null;
    if (f.data.length === 0 && sig === null) continue;
    items.push(await checkItem(id, f.data, sig, verifier));
  }
  for (const s of sigs) {
    if (seen.has(s.fid)) continue;
    seen.add(s.fid);
    items.push(await checkItem({ fid: s.fid, name: fidName(s.fid) }, null, s.data, verifier));
  }
  return generationReport(generation, chain, items);
}

/**
 * Verifies the signatures and certificate chains of a card download (driver, workshop, control or company
 * card; Gen1 and Gen2 data are checked independently). Never throws for bad card data: problems are in the
 * report. Throws only for invalid `options` (a malformed root key or certificate, an invalid date).
 * Pass the bytes rather than `parseCard(...).files` to have a framing error fail the report: the file
 * list holds only what was read before it.
 */
export async function verifyCard(input                                      , options                = {})                              {
  let files           ;
  if (Array.isArray(input)) {
    files = input;
  } else {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (bytes[0] === 0x76) return overall([], 'This is a vehicle unit download: use verifyVehicleUnit');
    try {
      files = readFiles(bytes);
    } catch (e) {
      return overall([], message(e));
    }
  }
  const anchors = gen1Anchors(options);
  const generations                     = [];
  for (const g of [1, 2]         ) {
    if (files.some((f) => f.generation === g)) generations.push(await verifyCardGeneration(files, g, options, anchors));
  }
  return overall(generations);
}

// ---------------------------------------------------------------------------------------------
// Vehicle units

/** The part of a parsed vehicle unit download that signature verification needs. */

/** Gen1 certificates are exactly 194 bytes; Gen2 certificates are BER-TLV with tag 7F21. */
function certificateGeneration(bytes                   )               {
  if (!bytes) return null;
  if (bytes.length === 194) return 1;
  return bytes.length > 4 && bytes[0] === 0x7f && bytes[1] === 0x21 ? 2 : null;
}

/**
 * Verifies every signed transfer of a vehicle unit download against the MSCA and VU certificates of its
 * overview. The overview carries one certificate pair, so only the generation of that pair can be
 * verified; transfers of the other generation are reported as failed with a missing-certificate error.
 */
export async function verifyVehicleUnit(download                           , options                = {})                              {
  const anchors = gen1Anchors(options);
  const roots = gen2Roots(options);
  const { mscaCertificate, vuCertificate } = download.overview ?? { mscaCertificate: null, vuCertificate: null };
  const certGen = certificateGeneration(vuCertificate) ?? certificateGeneration(mscaCertificate);
  const generations                     = [];

  for (const g of [1, 2]         ) {
    // TREP 0x00, the interface version, is never signed.
    const transfers = download.transfers.filter((t) => t.trep !== 0x00 && (t.generation === 'gen1' ? 1 : 2) === g);
    if (transfers.length === 0) continue;
    const usable = certGen === g;
    const ca = usable ? mscaCertificate : null;
    const equipment = usable ? vuCertificate : null;
    let chain                      ;
    let verifier                  = null;
    if (g === 1) {
      const result = await verifyGen1Chain({
        anchors,
        ca,
        equipment,
        caLabel: 'Gen1 MSCA certificate',
        equipmentLabel: 'Gen1 VU certificate',
        equipmentTypes: GEN1_VU_TYPES,
        at: options.at,
      });
      const key = result.signer;
      if (key) verifier = (d, s) => verifyRsaSha1(d, s, key);
      chain = result;
    } else {
      const pool = await buildGen2Pool(roots, options.linkCertificates ?? [], options.at);
      const result = await verifyGen2Chain({
        pool,
        ca,
        equipment,
        caLabel: 'Gen2 MSCA certificate',
        equipmentLabel: 'Gen2 VU certificate',
        equipmentTypes: GEN2_VU_SIGN_TYPES,
        at: options.at,
      });
      const signer = result.signer;
      if (signer) verifier = (d, s) => verifyGen2Data(d, s, signer);
      chain = result;
    }
    const items                     = [];
    for (const t of transfers) items.push(await checkItem({ trep: t.trep, name: t.name }, t.signedData, t.signature, verifier));
    generations.push(generationReport(g, chain, items));
  }
  return overall(generations, download.incomplete ? `Download incomplete: ${download.incomplete}` : undefined);
}
