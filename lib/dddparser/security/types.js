// Public types of the signature and certificate chain verification API.

/** Decoded 8-byte KeyIdentifier (Annex 1C Appendix 1, 2.86): the CHR or CAR of a certificate. */

/** One link of a certificate chain, ordered from the trust anchor to the signing equipment. */

/**
 * A signed data item: a card EF (fid) or a vehicle unit transfer (trep). `ok` means the signature
 * verifies under the public key of the signing certificate; whether that certificate is trusted is
 * told by the chain of the generation.
 */

