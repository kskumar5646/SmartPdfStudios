/**
 * True Disk-Sliced Streaming PDF Unlock & Decrypt Engine (Supports 3 GB - 10 GB PDFs with ~20 MB RAM!)
 *
 * Handles BOTH unencrypted restricted PDFs AND genuinely encrypted PDFs without ever calling
 * `file.arrayBuffer()` or PDF.js `new Uint8Array(file.size)`:
 * - RC4-40 & RC4-128 (/V 1, /V 2, /R 2, /R 3)
 * - AES-128-CBC (/V 4, /R 4, /CFM /AESV2) with hardware-accelerated 4 MB chunked Web Crypto
 * - AES-256-CBC (/V 5, /R 5 & ISO 32000-2 /R 6 Algorithm 2.B) with hardware-accelerated 4 MB chunked Web Crypto
 * - Tests empty password (owner-restricted PDFs), User password, AND Owner password
 * - Decrypts /Type /ObjStm compressed object streams, literal/hex strings, and multi-GB binary streams
 */

import { parsePageRangeList } from '../shared';
import {
  buildDiskSlicedPdfPart,
  collectIndirectRefsFromBytes,
  DiskPageMeta,
  ParsedDiskObject,
  parsePdfValue,
  PdfDiskDocument,
  PdfVal,
  readFileSliceBytes,
  readTokenBounds,
  rewritePdfValueBytes,
} from './diskSlicePdfSplitter';
import { stripMetadataIncrementalDiskSliced } from './diskSlicePdfOverlay';
import {
  OpfsDiskStreamWriter,
  SequentialDiskReader,
  OPFS_STAGE_BYTES,
  createYieldController,
} from './opfsDiskStreamWriter';
import type { UnlockPdfOptions } from './securityEngine';
import { PROCESSING_CANCELLED_TOKEN } from '../../qpdfWasmEngine';
import { registerCancelableTask } from './workerRegistry';

const ASCII_ENCODER = new TextEncoder();
const UTF8_ENCODER = new TextEncoder();

// ISO 32000-1 §7.6.3.3 Standard 32-byte Password Padding String
const PDF_PADDING = new Uint8Array([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

// =========================================================================
// Fast Pure-JS MD5 (RFC 1321) for PDF V=1..4 Key Derivation
// =========================================================================

const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const MD5_K = new Uint32Array(64);
for (let i = 0; i < 64; i++) {
  MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
}

function md5(input: Uint8Array): Uint8Array {
  const origLen = input.length;
  const bitLen = origLen * 8;
  const padLen = ((56 - ((origLen + 1) % 64)) + 64) % 64;
  const totalLen = origLen + 1 + padLen + 8;
  const buf = new Uint8Array(totalLen);
  buf.set(input, 0);
  buf[origLen] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(totalLen - 8, bitLen >>> 0, true);
  dv.setUint32(totalLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const M = new Uint32Array(16);

  for (let off = 0; off < totalLen; off += 64) {
    for (let j = 0; j < 16; j++) M[j] = dv.getUint32(off + j * 4, true);
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let i = 0; i < 64; i++) {
      let F = 0;
      let g = 0;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) & 15;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) & 15;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) & 15;
      }
      const tmp = D;
      D = C;
      C = B;
      const sum = (A + F + MD5_K[i] + M[g]) >>> 0;
      const rot = (sum << MD5_S[i]) | (sum >>> (32 - MD5_S[i]));
      B = (B + rot) >>> 0;
      A = tmp;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const odv = new DataView(out.buffer);
  odv.setUint32(0, a0, true);
  odv.setUint32(4, b0, true);
  odv.setUint32(8, c0, true);
  odv.setUint32(12, d0, true);
  return out;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  let len = 0;
  for (const a of arrays) len += a.length;
  const out = new Uint8Array(len);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

function bytesEqualPrefix(a: Uint8Array, b: Uint8Array, len: number): boolean {
  if (a.length < len || b.length < len) return false;
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

// =========================================================================
// Streaming RC4 Cipher
// =========================================================================

class Rc4Cipher {
  private s = new Uint8Array(256);
  private i = 0;
  private j = 0;

  constructor(key: Uint8Array) {
    for (let k = 0; k < 256; k++) this.s[k] = k;
    let j = 0;
    for (let i = 0; i < 256; i++) {
      j = (j + this.s[i] + key[i % key.length]) & 0xff;
      const t = this.s[i];
      this.s[i] = this.s[j];
      this.s[j] = t;
    }
  }

  process(data: Uint8Array): Uint8Array {
    const out = new Uint8Array(data.length);
    const s = this.s;
    let i = this.i;
    let j = this.j;
    for (let k = 0; k < data.length; k++) {
      i = (i + 1) & 0xff;
      j = (j + s[i]) & 0xff;
      const t = s[i];
      s[i] = s[j];
      s[j] = t;
      out[k] = data[k] ^ s[(s[i] + s[j]) & 0xff];
    }
    this.i = i;
    this.j = j;
    return out;
  }
}

function rc4Bytes(key: Uint8Array, data: Uint8Array): Uint8Array {
  return new Rc4Cipher(key).process(data);
}

// =========================================================================
// Web Crypto Hardware-Accelerated AES-CBC Helpers (Supports Raw & Chunked)
// =========================================================================

function toStrictBuffer(u8: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(u8.byteLength);
  copy.set(u8);
  return copy.buffer;
}

async function importAesCbcKey(rawKey: Uint8Array, usages: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', toStrictBuffer(rawKey), { name: 'AES-CBC' }, false, usages);
}

/**
 * Raw AES-CBC decrypt WITHOUT PKCS#7 padding removal (used for /OE, /UE key unwrapping & non-final chunks!).
 * Uses Web Crypto's encrypt(empty) to synthesize a valid PKCS#7 final padding block chained off the last ciphertext block.
 */
async function aesCbcDecryptNoPad(
  key: CryptoKey,
  iv: Uint8Array,
  ciphertext: Uint8Array
): Promise<Uint8Array> {
  if (ciphertext.length === 0) return new Uint8Array(0);
  const alignedLen = ciphertext.length - (ciphertext.length % 16);
  if (alignedLen === 0) return new Uint8Array(0);
  const aligned = ciphertext.subarray(0, alignedLen);
  const lastBlock = aligned.subarray(alignedLen - 16, alignedLen);
  // Encrypting 0 bytes with iv = lastBlock produces AES_ENC(0x10..0x10 XOR lastBlock)
  const syntheticPad = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-CBC', iv: toStrictBuffer(lastBlock) }, key, new Uint8Array(0))
  );
  const combined = new Uint8Array(alignedLen + 16);
  combined.set(aligned, 0);
  combined.set(syntheticPad, alignedLen);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-CBC', iv: toStrictBuffer(iv) },
    key,
    combined.buffer
  );
  return new Uint8Array(plain);
}

async function aesCbcDecryptWithPad(
  key: CryptoKey,
  iv: Uint8Array,
  ciphertext: Uint8Array
): Promise<Uint8Array> {
  if (ciphertext.length < 16) return new Uint8Array(0);
  const alignedLen = ciphertext.length - (ciphertext.length % 16);
  const aligned = ciphertext.subarray(0, alignedLen);
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-CBC', iv: toStrictBuffer(iv) },
      key,
      toStrictBuffer(aligned)
    );
    return new Uint8Array(plain);
  } catch {
    // Graceful fallback if PDF writer emitted non-standard padding on last block
    const raw = await aesCbcDecryptNoPad(key, iv, aligned);
    if (raw.length > 0) {
      const pad = raw[raw.length - 1];
      if (pad >= 1 && pad <= 16 && pad <= raw.length) {
        let valid = true;
        for (let i = raw.length - pad; i < raw.length; i++) {
          if (raw[i] !== pad) {
            valid = false;
            break;
          }
        }
        if (valid) return raw.subarray(0, raw.length - pad);
      }
    }
    return raw;
  }
}

async function aesCbcEncryptNoPad(
  key: CryptoKey,
  iv: Uint8Array,
  plaintext: Uint8Array
): Promise<Uint8Array> {
  const enc = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-CBC', iv: toStrictBuffer(iv) }, key, toStrictBuffer(plaintext))
  );
  // Strip trailing PKCS#7 padding block added by Web Crypto
  return enc.subarray(0, plaintext.length);
}

async function shaDigest(alg: 'SHA-256' | 'SHA-384' | 'SHA-512', data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest(alg, toStrictBuffer(data)));
}

// =========================================================================
// PDF Literal & Hex String Decoder / Encoder
// =========================================================================

function decodePdfStringTokenBytes(buf: Uint8Array, start: number, end: number): Uint8Array {
  if (start >= end) return new Uint8Array(0);
  const first = buf[start];

  // Hex string <...>
  if (first === 0x3c) {
    const nibbles: number[] = [];
    for (let i = start + 1; i < end; i++) {
      const b = buf[i];
      if (b === 0x3e) break;
      if (b >= 0x30 && b <= 0x39) nibbles.push(b - 0x30);
      else if (b >= 0x41 && b <= 0x46) nibbles.push(b - 0x41 + 10);
      else if (b >= 0x61 && b <= 0x66) nibbles.push(b - 0x61 + 10);
    }
    if (nibbles.length % 2 === 1) nibbles.push(0);
    const out = new Uint8Array(nibbles.length / 2);
    for (let i = 0; i < out.length; i++) {
      out[i] = (nibbles[i * 2] << 4) | nibbles[i * 2 + 1];
    }
    return out;
  }

  // Literal string (...)
  if (first === 0x28) {
    const out: number[] = [];
    let i = start + 1;
    const limit = buf[end - 1] === 0x29 ? end - 1 : end;
    while (i < limit) {
      const b = buf[i++];
      if (b !== 0x5c) {
        out.push(b);
        continue;
      }
      if (i >= limit) break;
      const esc = buf[i++];
      if (esc === 0x6e) out.push(0x0a); // \n
      else if (esc === 0x72) out.push(0x0d); // \r
      else if (esc === 0x74) out.push(0x09); // \t
      else if (esc === 0x62) out.push(0x08); // \b
      else if (esc === 0x66) out.push(0x0c); // \f
      else if (esc === 0x0d) {
        // Line continuation \r or \r\n
        if (i < limit && buf[i] === 0x0a) i++;
      } else if (esc === 0x0a) {
        // Line continuation \n
      } else if (esc >= 0x30 && esc <= 0x37) {
        // Octal \ddd (1-3 digits)
        let oct = esc - 0x30;
        if (i < limit && buf[i] >= 0x30 && buf[i] <= 0x37) {
          oct = oct * 8 + (buf[i++] - 0x30);
          if (i < limit && buf[i] >= 0x30 && buf[i] <= 0x37) {
            oct = oct * 8 + (buf[i++] - 0x30);
          }
        }
        out.push(oct & 0xff);
      } else {
        out.push(esc);
      }
    }
    return new Uint8Array(out);
  }

  return buf.slice(start, end);
}

function encodePdfHexString(bytes: Uint8Array): string {
  const HEX = '0123456789ABCDEF';
  let out = '<';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    out += HEX[(b >> 4) & 0xf] + HEX[b & 0xf];
  }
  out += '>';
  return out;
}

// =========================================================================
// PDF Standard Security Handler (R=2, 3, 4, 5, 6)
// =========================================================================

type PdfCipherKind = 'rc4' | 'aes128' | 'aes256' | 'none';

interface PdfSecurityContext {
  V: number;
  R: number;
  fileKey: Uint8Array;
  strCipher: PdfCipherKind;
  stmCipher: PdfCipherKind;
  encryptMetadata: boolean;
  aes256Key: CryptoKey | null;
}

function padPasswordLegacy(pwd: string): Uint8Array {
  const raw = new Uint8Array(pwd.length);
  for (let i = 0; i < pwd.length; i++) raw[i] = pwd.charCodeAt(i) & 0xff;
  const out = new Uint8Array(32);
  const n = Math.min(32, raw.length);
  out.set(raw.subarray(0, n), 0);
  if (n < 32) out.set(PDF_PADDING.subarray(0, 32 - n), n);
  return out;
}

function deriveLegacyFileKey(
  paddedPwd: Uint8Array,
  O: Uint8Array,
  P: number,
  id0: Uint8Array,
  R: number,
  keyLenBytes: number,
  encryptMetadata: boolean
): Uint8Array {
  const pBytes = new Uint8Array(4);
  new DataView(pBytes.buffer).setInt32(0, P, true);
  const parts: Uint8Array[] = [paddedPwd, O.subarray(0, 32), pBytes, id0];
  if (R >= 4 && !encryptMetadata) {
    parts.push(new Uint8Array([0xff, 0xff, 0xff, 0xff]));
  }
  let digest = md5(concatBytes(...parts));
  if (R >= 3) {
    for (let i = 0; i < 50; i++) {
      digest = md5(digest.subarray(0, keyLenBytes));
    }
  }
  return digest.subarray(0, keyLenBytes);
}

function verifyLegacyUserKey(
  fileKey: Uint8Array,
  U: Uint8Array,
  id0: Uint8Array,
  R: number
): boolean {
  if (R === 2) {
    const computed = rc4Bytes(fileKey, PDF_PADDING);
    return bytesEqualPrefix(computed, U, 32);
  }
  // R >= 3 (Algorithm 3.5)
  let data = md5(concatBytes(PDF_PADDING, id0));
  for (let i = 0; i < 20; i++) {
    const k = new Uint8Array(fileKey.length);
    for (let j = 0; j < fileKey.length; j++) k[j] = fileKey[j] ^ i;
    data = rc4Bytes(k, data);
  }
  return bytesEqualPrefix(data, U, 16);
}

function recoverUserPwdFromOwnerLegacy(
  ownerPwd: string,
  O: Uint8Array,
  R: number,
  keyLenBytes: number
): Uint8Array {
  let digest = md5(padPasswordLegacy(ownerPwd));
  if (R >= 3) {
    for (let i = 0; i < 50; i++) digest = md5(digest);
  }
  const ownerKey = digest.subarray(0, R === 2 ? 5 : keyLenBytes);
  let data: Uint8Array = O.slice(0, 32);
  if (R === 2) {
    return rc4Bytes(ownerKey, data);
  }
  for (let i = 19; i >= 0; i--) {
    const k = new Uint8Array(ownerKey.length);
    for (let j = 0; j < ownerKey.length; j++) k[j] = ownerKey[j] ^ i;
    data = rc4Bytes(k, data);
  }
  return data;
}

/**
 * ISO 32000-2 Algorithm 2.B (PDF 2.0 / R=6 AES-256 Iterative Hash)
 */
async function computeAlgorithm2BHash(
  pwdBytes: Uint8Array,
  salt8: Uint8Array,
  uBytes: Uint8Array
): Promise<Uint8Array> {
  let K = await shaDigest('SHA-256', concatBytes(pwdBytes, salt8, uBytes));
  let E: Uint8Array = new Uint8Array(0);
  let round = 0;

  while (round < 64 || E[E.length - 1] > round - 32) {
    const K1Unit = concatBytes(pwdBytes, K, uBytes);
    const K1 = new Uint8Array(K1Unit.length * 64);
    for (let r = 0; r < 64; r++) K1.set(K1Unit, r * K1Unit.length);

    const aesKey = await importAesCbcKey(K.subarray(0, 16), ['encrypt']);
    E = await aesCbcEncryptNoPad(aesKey, K.subarray(16, 32), K1);

    // Big-endian first 16 bytes of E mod 3
    let rem = 0;
    for (let i = 0; i < 16; i++) rem = (rem * 256 + E[i]) % 3;
    const alg: 'SHA-256' | 'SHA-384' | 'SHA-512' =
      rem === 0 ? 'SHA-256' : rem === 1 ? 'SHA-384' : 'SHA-512';
    K = await shaDigest(alg, E);
    round++;
    if (round > 256) break;
  }

  return K.subarray(0, 32);
}

async function resolveSecurityContext(
  doc: PdfDiskDocument,
  userSuppliedPassword: string
): Promise<PdfSecurityContext> {
  let encDict: Extract<PdfVal, { type: 'dict' }> | null = null;
  let encRawBuf: Uint8Array | null = null;

  if (doc.encryptObjNum > 0) {
    const obj = await doc.readObject(doc.encryptObjNum);
    if (obj && obj.kind === 'plain' && obj.value && typeof obj.value === 'object' && obj.value.type === 'dict') {
      encDict = obj.value;
      encRawBuf = obj.rawBytes;
    }
  } else if (doc.encryptInlineBytes) {
    const parsed = parsePdfValue(doc.encryptInlineBytes, 0);
    if (parsed.complete && parsed.value && typeof parsed.value === 'object' && parsed.value.type === 'dict') {
      encDict = parsed.value;
      encRawBuf = doc.encryptInlineBytes;
    }
  }

  if (!encDict || !encRawBuf) {
    throw new Error('Unable to read the PDF /Encrypt dictionary.');
  }

  const filterVal = encDict.map.get('Filter');
  const filterName = filterVal && typeof filterVal === 'object' && filterVal.type === 'name' ? filterVal.value : 'Standard';
  if (filterName !== 'Standard') {
    throw new Error(`Unsupported PDF security handler: /${filterName}. Only Standard password encryption is supported.`);
  }

  const V = typeof encDict.map.get('V') === 'number' ? Math.floor(encDict.map.get('V') as number) : 1;
  const R = typeof encDict.map.get('R') === 'number' ? Math.floor(encDict.map.get('R') as number) : 2;
  const P = typeof encDict.map.get('P') === 'number' ? Math.floor(encDict.map.get('P') as number) : 0;
  const lenBits = typeof encDict.map.get('Length') === 'number'
    ? Math.floor(encDict.map.get('Length') as number)
    : V === 1
      ? 40
      : V === 5
        ? 256
        : 128;
  const keyLenBytes = Math.max(5, Math.min(32, Math.floor(lenBits / 8)));
  const encMetaVal = encDict.map.get('EncryptMetadata');
  const encryptMetadata = encMetaVal === false ? false : true;

  const getDictBytes = (key: string): Uint8Array => {
    const b = encDict!.rawEntries.get(key);
    if (!b) return new Uint8Array(0);
    return decodePdfStringTokenBytes(encRawBuf!, b.start, b.end);
  };

  const O = getDictBytes('O');
  const U = getDictBytes('U');
  const OE = getDictBytes('OE');
  const UE = getDictBytes('UE');

  // Extract trailer /ID[0]
  let id0: Uint8Array = new Uint8Array(0);
  if (doc.trailerIdRaw) {
    const idParsed = parsePdfValue(doc.trailerIdRaw, 0);
    if (idParsed.complete && idParsed.value && typeof idParsed.value === 'object' && idParsed.value.type === 'array' && idParsed.value.items.length > 0) {
      const firstId = idParsed.value.items[0];
      if (firstId && typeof firstId === 'object' && firstId.type === 'string') {
        id0 = decodePdfStringTokenBytes(doc.trailerIdRaw, firstId.start, firstId.end);
      }
    }
  }

  // Determine cipher kinds for strings and streams
  let strCipher: PdfCipherKind = V <= 2 ? 'rc4' : V === 5 ? 'aes256' : 'rc4';
  let stmCipher: PdfCipherKind = strCipher;

  if (V === 4 || V === 5) {
    const cfVal = encDict.map.get('CF');
    const resolveCfm = (cfNameVal: PdfVal | undefined): PdfCipherKind => {
      if (!cfNameVal || typeof cfNameVal !== 'object' || cfNameVal.type !== 'name') {
        return V === 5 ? 'aes256' : 'rc4';
      }
      if (cfNameVal.value === 'Identity') return 'none';
      if (cfVal && typeof cfVal === 'object' && cfVal.type === 'dict') {
        const entry = cfVal.map.get(cfNameVal.value);
        if (entry && typeof entry === 'object' && entry.type === 'dict') {
          const cfm = entry.map.get('CFM');
          if (cfm && typeof cfm === 'object' && cfm.type === 'name') {
            if (cfm.value === 'AESV2') return 'aes128';
            if (cfm.value === 'AESV3') return 'aes256';
            if (cfm.value === 'V2') return 'rc4';
            if (cfm.value === 'None') return 'none';
          }
        }
      }
      return V === 5 ? 'aes256' : 'aes128';
    };
    strCipher = resolveCfm(encDict.map.get('StrF'));
    stmCipher = resolveCfm(encDict.map.get('StmF'));
  }

  const candidatePasswords = userSuppliedPassword ? [userSuppliedPassword, ''] : [''];

  // V=5 (R=5 or R=6 AES-256)
  if (V === 5 || R >= 5) {
    const zeroIv = new Uint8Array(16);
    for (const pwd of candidatePasswords) {
      const pwdBytes = UTF8_ENCODER.encode(pwd).subarray(0, 127);

      // 1. Check User password
      if (U.length >= 48 && UE.length >= 32) {
        const valSalt = U.subarray(32, 40);
        const keySalt = U.subarray(40, 48);
        const uCheck =
          R >= 6
            ? await computeAlgorithm2BHash(pwdBytes, valSalt, new Uint8Array(0))
            : await shaDigest('SHA-256', concatBytes(pwdBytes, valSalt));
        if (bytesEqualPrefix(uCheck, U, 32)) {
          const unwrapRaw =
            R >= 6
              ? await computeAlgorithm2BHash(pwdBytes, keySalt, new Uint8Array(0))
              : await shaDigest('SHA-256', concatBytes(pwdBytes, keySalt));
          const unwrapKey = await importAesCbcKey(unwrapRaw, ['encrypt', 'decrypt']);
          const fileKey = await aesCbcDecryptNoPad(unwrapKey, zeroIv, UE.subarray(0, 32));
          const aes256Key = await importAesCbcKey(fileKey, ['encrypt', 'decrypt']);
          return { V, R, fileKey, strCipher, stmCipher, encryptMetadata, aes256Key };
        }
      }

      // 2. Check Owner password
      if (O.length >= 48 && OE.length >= 32 && U.length >= 48) {
        const u48 = U.subarray(0, 48);
        const valSalt = O.subarray(32, 40);
        const keySalt = O.subarray(40, 48);
        const oCheck =
          R >= 6
            ? await computeAlgorithm2BHash(pwdBytes, valSalt, u48)
            : await shaDigest('SHA-256', concatBytes(pwdBytes, valSalt, u48));
        if (bytesEqualPrefix(oCheck, O, 32)) {
          const unwrapRaw =
            R >= 6
              ? await computeAlgorithm2BHash(pwdBytes, keySalt, u48)
              : await shaDigest('SHA-256', concatBytes(pwdBytes, keySalt, u48));
          const unwrapKey = await importAesCbcKey(unwrapRaw, ['encrypt', 'decrypt']);
          const fileKey = await aesCbcDecryptNoPad(unwrapKey, zeroIv, OE.subarray(0, 32));
          const aes256Key = await importAesCbcKey(fileKey, ['encrypt', 'decrypt']);
          return { V, R, fileKey, strCipher, stmCipher, encryptMetadata, aes256Key };
        }
      }
    }

    throw new Error(
      userSuppliedPassword
        ? 'Incorrect PDF password. Please check and enter the correct opening password.'
        : 'This PDF is password-protected. Please enter the opening password to unlock it.'
    );
  }

  // V=1,2,4 (R=2,3,4 RC4 / AES-128)
  for (const pwd of candidatePasswords) {
    // 1. Test as User password
    const userKey = deriveLegacyFileKey(padPasswordLegacy(pwd), O, P, id0, R, keyLenBytes, encryptMetadata);
    if (verifyLegacyUserKey(userKey, U, id0, R)) {
      return { V, R, fileKey: userKey, strCipher, stmCipher, encryptMetadata, aes256Key: null };
    }
    // 2. Test as Owner password
    if (O.length >= 32) {
      const recoveredUserPwd = recoverUserPwdFromOwnerLegacy(pwd, O, R, keyLenBytes);
      const keyFromOwner = deriveLegacyFileKey(recoveredUserPwd, O, P, id0, R, keyLenBytes, encryptMetadata);
      if (verifyLegacyUserKey(keyFromOwner, U, id0, R)) {
        return { V, R, fileKey: keyFromOwner, strCipher, stmCipher, encryptMetadata, aes256Key: null };
      }
    }
  }

  throw new Error(
    userSuppliedPassword
      ? 'Incorrect PDF password. Please check and enter the correct opening password.'
      : 'This PDF is password-protected. Please enter the opening password to unlock it.'
  );
}

function computeObjectKey(sec: PdfSecurityContext, objNum: number, genNum: number, isAes: boolean): Uint8Array {
  if (sec.V >= 5 || sec.R >= 5) return sec.fileKey;
  const suffix = new Uint8Array(isAes ? 9 : 5);
  suffix[0] = objNum & 0xff;
  suffix[1] = (objNum >> 8) & 0xff;
  suffix[2] = (objNum >> 16) & 0xff;
  suffix[3] = genNum & 0xff;
  suffix[4] = (genNum >> 8) & 0xff;
  if (isAes) {
    // "sAlT" (0x73, 0x41, 0x6C, 0x54)
    suffix[5] = 0x73;
    suffix[6] = 0x41;
    suffix[7] = 0x6c;
    suffix[8] = 0x54;
  }
  const digest = md5(concatBytes(sec.fileKey, suffix));
  return digest.subarray(0, Math.min(sec.fileKey.length + 5, 16));
}

async function decryptSmallPayload(
  sec: PdfSecurityContext,
  cipher: PdfCipherKind,
  raw: Uint8Array,
  objNum: number,
  genNum: number
): Promise<Uint8Array> {
  if (cipher === 'none' || raw.length === 0) return raw;
  if (cipher === 'rc4') {
    const key = computeObjectKey(sec, objNum, genNum, false);
    return rc4Bytes(key, raw);
  }
  if (raw.length < 32) return new Uint8Array(0);
  const iv = raw.subarray(0, 16);
  const body = raw.subarray(16);
  const cryptoKey =
    cipher === 'aes256' && sec.aes256Key
      ? sec.aes256Key
      : await importAesCbcKey(computeObjectKey(sec, objNum, genNum, true), ['encrypt', 'decrypt']);
  return aesCbcDecryptWithPad(cryptoKey, iv, body);
}

/**
 * Decrypts all literal/hex PDF strings inside a dictionary/array byte slice using the object's key.
 */
async function decryptStringsInPdfBytes(
  buf: Uint8Array,
  sec: PdfSecurityContext,
  objNum: number,
  genNum: number
): Promise<Uint8Array> {
  if (sec.strCipher === 'none') return buf;

  // Fast pre-check: skip tokenizer & allocations if no literal '(' or lone hex '<' string exists
  const len = buf.length;
  let hasPossibleString = false;
  for (let k = 0; k < len; k++) {
    const b = buf[k];
    if (b === 0x28) {
      hasPossibleString = true;
      break;
    }
    if (b === 0x3c) {
      if (k + 1 < len && buf[k + 1] === 0x3c) {
        k++;
        continue;
      }
      hasPossibleString = true;
      break;
    }
  }
  if (!hasPossibleString) return buf;

  const outChunks: Uint8Array[] = [];
  let copyCursor = 0;
  let pos = 0;

  while (pos < buf.length) {
    const tok = readTokenBounds(buf, pos);
    if (!tok) break;
    pos = tok.end;

    if (tok.kind === 'str' || tok.kind === 'hex') {
      if (tok.start > copyCursor) {
        outChunks.push(buf.subarray(copyCursor, tok.start));
      }
      const encBytes = decodePdfStringTokenBytes(buf, tok.start, tok.end);
      const plainBytes = await decryptSmallPayload(sec, sec.strCipher, encBytes, objNum, genNum);
      outChunks.push(ASCII_ENCODER.encode(encodePdfHexString(plainBytes)));
      copyCursor = tok.end;
    }
  }

  if (copyCursor === 0) return buf;
  if (copyCursor < buf.length) outChunks.push(buf.subarray(copyCursor));

  let total = 0;
  for (const c of outChunks) total += c.byteLength;
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of outChunks) {
    merged.set(c, off);
    off += c.byteLength;
  }
  return merged;
}

function isStreamUnencryptedByDict(
  dict: Map<string, PdfVal>,
  encryptMetadata: boolean
): boolean {
  if (!encryptMetadata) {
    const typeVal = dict.get('Type');
    if (typeVal && typeof typeVal === 'object' && typeVal.type === 'name' && typeVal.value === 'Metadata') {
      return true;
    }
  }
  const filterVal = dict.get('Filter');
  const checkCryptIdentity = (fName: string, dp: PdfVal | undefined): boolean => {
    if (fName !== 'Crypt') return false;
    if (!dp || typeof dp !== 'object' || dp.type !== 'dict') return true;
    const nameVal = dp.map.get('Name');
    return !nameVal || (typeof nameVal === 'object' && nameVal.type === 'name' && nameVal.value === 'Identity');
  };
  if (filterVal && typeof filterVal === 'object') {
    if (filterVal.type === 'name') {
      return checkCryptIdentity(filterVal.value, dict.get('DecodeParms'));
    }
    if (filterVal.type === 'array' && filterVal.items.length > 0) {
      const first = filterVal.items[0];
      if (first && typeof first === 'object' && first.type === 'name') {
        const dp = dict.get('DecodeParms');
        const firstDp = dp && typeof dp === 'object' && dp.type === 'array' ? dp.items[0] : dp;
        return checkCryptIdentity(first.value, firstDp);
      }
    }
  }
  return false;
}

/**
 * Computes exact decrypted byte length of an AES stream in O(1) by reading ONLY its final 32 bytes!
 */
async function computeExactAesDecryptedStreamLength(
  file: File,
  streamFileStart: number,
  streamLen: number,
  cryptoKey: CryptoKey
): Promise<number> {
  if (streamLen < 32) return 0;
  const alignedBodyLen = (streamLen - 16) - ((streamLen - 16) % 16);
  if (alignedBodyLen < 16) return 0;
  const tailStart = streamFileStart + 16 + alignedBodyLen - 16;
  const prevIvStart = tailStart - 16;
  const tail32 = await readFileSliceBytes(file, prevIvStart, 32);
  if (tail32.length < 32) return alignedBodyLen;
  const prevBlock = tail32.subarray(0, 16);
  const lastBlock = tail32.subarray(16, 32);
  const decryptedLast = await aesCbcDecryptWithPad(cryptoKey, prevBlock, lastBlock);
  const padRemoved = 16 - decryptedLast.length;
  return Math.max(0, alignedBodyLen - padRemoved);
}

// =========================================================================
// Public API: Disk-Sliced 4 GB+ Unlock PDF Engine
// =========================================================================

export async function unlockPdfDiskSlicedEngine(
  file: File,
  options?: UnlockPdfOptions & {
    onProgress?: (pct: number, msg: string) => void;
  }
): Promise<{ blob: Blob; pagesUnlocked: number; usedRebuild: boolean }> {
  const onProgress = options?.onProgress;
  let cancelled = false;
  const unregisterCancel = registerCancelableTask(() => {
    cancelled = true;
  });
  const checkCancelled = () => {
    if (cancelled) throw new Error(PROCESSING_CANCELLED_TOKEN);
  };

  try {
  const fileMb = Math.max(1, Math.round(file.size / (1024 * 1024)));
  onProgress?.(10, `Inspecting ${fileMb} MB PDF encryption & structure from disk...`);

  const doc = new PdfDiskDocument(file);
  await doc.init(onProgress, { allowEncrypted: true });
  checkCancelled();

  const hasCustomRange = Boolean(
    options?.pageRange && options.pageRange.trim() && options.pageRange.trim().toLowerCase() !== 'all'
  );

  // Path A: Unencrypted PDF (no /Encrypt dictionary) -> instant lossless unlock/extract!
  if (!doc.hasEncrypt) {
    const totalPages = doc.pages.length;
    if (totalPages === 0) {
      throw new Error('Could not find any pages in this PDF document.');
    }

    if (hasCustomRange) {
      const selectedPages = parsePageRangeList(options?.pageRange, totalPages);
      onProgress?.(35, `Extracting ${selectedPages.length} unlocked pages losslessly...`);
      const blob = await buildDiskSlicedPdfPart(doc, selectedPages, (done, total, phase) => {
        const pct =
          phase === 'scan'
            ? Math.min(64, 35 + Math.round((done / Math.max(1, total)) * 29))
            : Math.min(97, 65 + Math.round((done / Math.max(1, total)) * 32));
        onProgress?.(pct, phase === 'scan' ? 'Scanning page structure...' : 'Writing unlocked PDF...');
      });
      return { blob, pagesUnlocked: selectedPages.length, usedRebuild: false };
    }

    if (options?.stripMetadata) {
      onProgress?.(60, 'Stripping metadata & restrictions via zero-copy update...');
      const blob = await stripMetadataIncrementalDiskSliced(file, doc, onProgress);
      return { blob, pagesUnlocked: totalPages, usedRebuild: false };
    }

    // Already completely unrestricted & unencrypted -> clean self-contained downloadable copy
    onProgress?.(90, 'Finalizing unrestricted PDF...');
    let blob: Blob | null = null;
    if (file.size <= 24 * 1024 * 1024) {
      const ab = await file.arrayBuffer();
      blob = new Blob([ab], { type: 'application/pdf' });
    } else {
      const writer = new OpfsDiskStreamWriter({
        expectedBytes: file.size,
        allowZeroCopyFallback: true,
        useSyncWorker: true,
      });
      try {
        await writer.writeFileSlice(file, 0, file.size, (written, total) => {
          checkCancelled();
          const pct = Math.min(98, 90 + Math.round((written / Math.max(1, total)) * 8));
          onProgress?.(pct, 'Writing self-contained unlocked PDF...');
        });
        checkCancelled();
        const finalized = await writer.finish('application/pdf');
        if (finalized && finalized.size === file.size) {
          blob = finalized;
        }
      } catch (err) {
        await writer.abort().catch(() => {});
        if (cancelled || (err instanceof Error && err.message === PROCESSING_CANCELLED_TOKEN)) {
          throw err;
        }
      }
      if (!blob) {
        blob = file.slice(0, file.size, 'application/pdf');
      }
    }
    return { blob, pagesUnlocked: totalPages, usedRebuild: false };
  }

  // Path B: Genuinely Encrypted PDF -> Verify password & stream-decrypt every object/stream via file.slice()!
  checkCancelled();
  onProgress?.(16, 'Verifying password & deriving decryption key...');
  const sec = await resolveSecurityContext(doc, options?.password || '');

  // Attach ObjStm stream decryptor so doc.collectPageTree() can read compressed PDF 1.5+ pages!
  doc.clearObjStmCache();
  doc.streamDecryptor = async (raw, objNum, genNum) =>
    decryptSmallPayload(sec, sec.stmCipher, raw, objNum, genNum);

  onProgress?.(20, 'Indexing encrypted PDF page tree...');
  await doc.collectPageTree(onProgress);
  const totalPages = doc.pages.length;
  if (totalPages === 0) {
    throw new Error('Could not locate pages after decrypting this PDF.');
  }

  const pageNumbersOneBased = hasCustomRange
    ? parsePageRangeList(options?.pageRange, totalPages)
    : Array.from({ length: totalPages }, (_, i) => i + 1);

  const selectedMetas: DiskPageMeta[] = [];
  const selectedPageObjSet = new Set<number>();
  for (const pNum of pageNumbersOneBased) {
    const meta = doc.pages[pNum - 1];
    if (meta) {
      selectedMetas.push(meta);
      selectedPageObjSet.add(meta.objNum);
    }
  }
  if (selectedMetas.length === 0) {
    throw new Error('No valid pages selected to unlock.');
  }

  // Exclude /Pages tree nodes, unselected /Page nodes, and /Encrypt object
  const excludedObjSet = new Set<number>();
  for (const n of doc.allPagesTreeObjNums) excludedObjSet.add(n);
  for (const n of doc.allPageObjNums) {
    if (!selectedPageObjSet.has(n)) excludedObjSet.add(n);
  }
  if (doc.encryptObjNum > 0) excludedObjSet.add(doc.encryptObjNum);

  // 1. Offset-Sorted 64-Way Batched BFS dependency walk (2 MB Block Cache -> ~99% RAM hits!)
  const yieldIfNeeded = createYieldController(45);
  const reachable = new Set<number>();
  const bfsQueue: number[] = [];
  const enqueue = (objNum: number) => {
    if (objNum <= 0 || reachable.has(objNum) || excludedObjSet.has(objNum)) return;
    if (!doc.xref.get(objNum)) return;
    reachable.add(objNum);
    bfsQueue.push(objNum);
  };

  for (const meta of selectedMetas) {
    enqueue(meta.objNum);
    for (const r of meta.inheritedRefs) enqueue(r);
  }

  const parsedCache = new Map<number, ParsedDiskObject>();
  let visited = 0;
  let qHead = 0;
  const BFS_BATCH = 64;

  while (qHead < bfsQueue.length) {
    checkCancelled();
    const batchIds = bfsQueue.slice(qHead, Math.min(bfsQueue.length, qHead + BFS_BATCH));
    qHead += batchIds.length;

    if (batchIds.length > 2) {
      batchIds.sort((a, b) => {
        const ea = doc.xref.get(a);
        const eb = doc.xref.get(b);
        return (ea && ea.type === 1 ? ea.field1 : 0) - (eb && eb.type === 1 ? eb.field1 : 0);
      });
    }

    const loadedBatch = await Promise.all(batchIds.map((id) => doc.readObject(id)));
    for (let i = 0; i < batchIds.length; i++) {
      const objNum = batchIds[i];
      const parsed = loadedBatch[i];
      if (!parsed) continue;
      parsedCache.set(objNum, parsed);
      const bytesToScan = parsed.kind === 'stream' ? parsed.dictBytes : parsed.rawBytes;
      const refs = collectIndirectRefsFromBytes(bytesToScan, {
        skipLengthKey: parsed.kind === 'stream',
        isPageDict: selectedPageObjSet.has(objNum),
      });
      for (const r of refs) enqueue(r);
      visited++;
    }

    if (visited % 256 < BFS_BATCH) {
      const pct = Math.min(54, 28 + Math.round((visited / Math.max(visited + (bfsQueue.length - qHead), 1)) * 26));
      onProgress?.(pct, `Scanning encrypted PDF objects (${visited.toLocaleString()})...`);
      await yieldIfNeeded();
    }
  }

  // Drop header block cache before sequential stream decryption phase
  doc.clearReadCache();

  // 2. Assign sequential new object numbers: 1 = Catalog, 2 = Pages, 3..N = Objects
  const oldToNew = new Map<number, number>();
  let nextObjId = 3;
  const primaryPageMetaByObj = new Map<number, DiskPageMeta>();
  for (const meta of selectedMetas) {
    if (!oldToNew.has(meta.objNum)) {
      oldToNew.set(meta.objNum, nextObjId++);
      primaryPageMetaByObj.set(meta.objNum, meta);
    }
  }
  for (const objNum of reachable) {
    if (!oldToNew.has(objNum)) oldToNew.set(objNum, nextObjId++);
  }
  const kidObjIds = selectedMetas.map((m) => oldToNew.get(m.objNum)!);

  // Sort emit order by ASCENDING physical disk offset so decryption is 1 single linear scan!
  const emitOrder: Array<{ oldNum: number; newId: number; diskOffset: number }> = [];
  for (const [oldNum, newId] of oldToNew.entries()) {
    const parsed = parsedCache.get(oldNum);
    const xr = doc.xref.get(oldNum);
    const diskOffset =
      parsed && parsed.kind === 'stream'
        ? parsed.streamFileStart
        : xr && xr.type === 1
          ? xr.field1
          : 0;
    emitOrder.push({ oldNum, newId, diskOffset });
  }
  emitOrder.sort((a, b) => a.diskOffset - b.diskOffset);

  // 3. Stream-decrypt & emit clean unencrypted PDF straight to OPFS disk (4-8 MB chunks, ~16-24 MB peak RAM!)
  const CHUNK_CAP = OPFS_STAGE_BYTES; // Exact multiple of 16 bytes for AES-CBC chaining!
  const writer = new OpfsDiskStreamWriter({
    expectedBytes: file.size,
    allowZeroCopyFallback: false,
  });
  const seqReader = new SequentialDiskReader(file);
  const offsets = new Float64Array(nextObjId);

  const streamDecryptedLargeSlice = async (
    fileStart: number,
    encLen: number,
    cipher: PdfCipherKind,
    oldObjNum: number,
    oldGenNum: number,
    aesKey: CryptoKey | null
  ) => {
    if (encLen <= 0) return;

    if (cipher === 'none') {
      await writer.writeFileSlice(file, fileStart, encLen, undefined, seqReader);
      return;
    }

    if (cipher === 'rc4') {
      const rc4 = new Rc4Cipher(computeObjectKey(sec, oldObjNum, oldGenNum, false));
      let pos = fileStart;
      const end = Math.min(file.size, fileStart + encLen);
      while (pos < end) {
        checkCancelled();
        const step = Math.min(CHUNK_CAP, end - pos);
        const encChunk = await seqReader.readRange(pos, step);
        await writer.writeBytes(rc4.process(encChunk));
        pos += step;
        await yieldIfNeeded();
      }
      return;
    }

    // Hardware-accelerated 4-8 MB chunked AES-128 / AES-256 CBC
    if (encLen < 32 || !aesKey) return;
    const alignedBodyLen = (encLen - 16) - ((encLen - 16) % 16);
    if (alignedBodyLen < 16) return;

    let iv = (await seqReader.readRange(fileStart, 16)).slice();
    let offset = 0;

    while (offset < alignedBodyLen) {
      checkCancelled();
      const remaining = alignedBodyLen - offset;
      const isFinal = remaining <= CHUNK_CAP;
      const step = isFinal ? remaining : CHUNK_CAP;
      const cipherChunk = await seqReader.readRange(fileStart + 16 + offset, step);
      if (isFinal) {
        const plain = await aesCbcDecryptWithPad(aesKey, iv, cipherChunk);
        await writer.writeBytes(plain);
      } else {
        const nextIv = cipherChunk.slice(cipherChunk.length - 16);
        const plain = await aesCbcDecryptNoPad(aesKey, iv, cipherChunk);
        await writer.writeBytes(plain);
        iv = nextIv;
        await yieldIfNeeded();
      }
      offset += step;
    }
  };

  try {
    // PDF 1.7 Binary Header
    await writer.writeBytes(
      new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])
    );

    // Object 1: Catalog
    offsets[1] = writer.byteCursor;
    await writer.writeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    // Object 2: Pages Root
    offsets[2] = writer.byteCursor;
    await writer.writeAscii(
      `2 0 obj\n<< /Type /Pages /Kids [${kidObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${kidObjIds.length} >>\nendobj\n`
    );

    const totalToEmit = emitOrder.length;
    let emitted = 0;

    for (let idx = 0; idx < totalToEmit; idx++) {
      if (idx % 16 === 0) checkCancelled();
      const { oldNum, newId } = emitOrder[idx];
      const parsed = parsedCache.get(oldNum);
      parsedCache.delete(oldNum);
      const xrefEntry = doc.xref.get(oldNum);
      // Objects extracted from /Type /ObjStm were already decrypted when ObjStm was decoded!
      const fromObjStm = xrefEntry?.type === 2;
      const oldGen = xrefEntry && xrefEntry.type === 1 ? xrefEntry.field2 : 0;

      offsets[newId] = writer.byteCursor;
      await writer.writeAscii(`${newId} 0 obj\n`);

      if (!parsed) {
        await writer.writeAscii('null\nendobj\n');
      } else if (parsed.kind === 'stream') {
        const actualEncLen = Math.max(0, Math.min(parsed.streamLen, file.size - parsed.streamFileStart));
        const skipStmDecrypt = isStreamUnencryptedByDict(parsed.dictVal.map, sec.encryptMetadata);
        const activeStmCipher: PdfCipherKind = skipStmDecrypt ? 'none' : sec.stmCipher;

        const decryptedDictBytes = fromObjStm
          ? parsed.dictBytes
          : await decryptStringsInPdfBytes(parsed.dictBytes, sec, oldNum, oldGen);

        // FAST PATH (99.5% of all PDF streams <= 4-8 MB):
        // Read & decrypt ONCE from SequentialDiskReader -> exact length known immediately (ZERO extra tail seek!)
        if (actualEncLen <= CHUNK_CAP) {
          let plainBytes: Uint8Array;
          if (actualEncLen === 0) {
            plainBytes = new Uint8Array(0);
          } else if (activeStmCipher === 'none') {
            plainBytes = await seqReader.readRange(parsed.streamFileStart, actualEncLen);
          } else if (activeStmCipher === 'rc4') {
            const rc4 = new Rc4Cipher(computeObjectKey(sec, oldNum, oldGen, false));
            const encBuf = await seqReader.readRange(parsed.streamFileStart, actualEncLen);
            plainBytes = rc4.process(encBuf);
          } else {
            // AES-128 / AES-256 single-shot hardware decrypt (eliminates computeExactAesDecryptedStreamLength seek!)
            if (actualEncLen < 32) {
              plainBytes = new Uint8Array(0);
            } else {
              const aesKey =
                activeStmCipher === 'aes256' && sec.aes256Key
                  ? sec.aes256Key
                  : await importAesCbcKey(computeObjectKey(sec, oldNum, oldGen, true), ['encrypt', 'decrypt']);
              const rawEnc = await seqReader.readRange(parsed.streamFileStart, actualEncLen);
              const alignedBodyLen = (rawEnc.length - 16) - ((rawEnc.length - 16) % 16);
              if (alignedBodyLen < 16) {
                plainBytes = new Uint8Array(0);
              } else {
                plainBytes = await aesCbcDecryptWithPad(
                  aesKey,
                  rawEnc.subarray(0, 16),
                  rawEnc.subarray(16, 16 + alignedBodyLen)
                );
              }
            }
          }

          const rewrittenDict = rewritePdfValueBytes(decryptedDictBytes, oldToNew, {
            exactStreamLen: plainBytes.byteLength,
          });
          await writer.writeBytes(rewrittenDict);
          await writer.writeAscii('\nstream\n');
          if (plainBytes.byteLength > 0) {
            await writer.writeBytes(plainBytes);
          }
          await writer.writeAscii('\nendstream\nendobj\n');
        } else {
          // GIANT STREAM (> 4-8 MB): stream-decrypt in 4-8 MB hardware chunks with ~0 extra RAM!
          let aesKey: CryptoKey | null = null;
          let exactPlainLen = actualEncLen;

          if (activeStmCipher === 'aes128' || activeStmCipher === 'aes256') {
            aesKey =
              activeStmCipher === 'aes256' && sec.aes256Key
                ? sec.aes256Key
                : await importAesCbcKey(computeObjectKey(sec, oldNum, oldGen, true), ['encrypt', 'decrypt']);
            exactPlainLen = await computeExactAesDecryptedStreamLength(
              file,
              parsed.streamFileStart,
              actualEncLen,
              aesKey
            );
          }

          const rewrittenDict = rewritePdfValueBytes(decryptedDictBytes, oldToNew, {
            exactStreamLen: exactPlainLen,
          });
          await writer.writeBytes(rewrittenDict);
          await writer.writeAscii('\nstream\n');
          await streamDecryptedLargeSlice(
            parsed.streamFileStart,
            actualEncLen,
            activeStmCipher,
            oldNum,
            oldGen,
            aesKey
          );
          await writer.writeAscii('\nendstream\nendobj\n');
        }
      } else {
        const pageMeta = primaryPageMetaByObj.get(oldNum);
        const decryptedRaw = fromObjStm
          ? parsed.rawBytes
          : await decryptStringsInPdfBytes(parsed.rawBytes, sec, oldNum, oldGen);
        const rewritten = rewritePdfValueBytes(decryptedRaw, oldToNew, {
          isPageDict: Boolean(pageMeta),
          inheritedRaw: pageMeta?.inheritedRaw,
        });
        await writer.writeBytes(rewritten);
        await writer.writeAscii('\nendobj\n');
      }

      emitted++;
      if (emitted % 64 === 0 || emitted === totalToEmit) {
        const pct = Math.min(97, 55 + Math.round((emitted / Math.max(1, totalToEmit)) * 42));
        onProgress?.(pct, `Decrypting & streaming PDF objects (${Math.round((emitted / Math.max(1, totalToEmit)) * 100)}%)...`);
        await yieldIfNeeded();
      }
    }

    // XRef Table (supports up to 10 GB offsets!)
    const xrefStart = writer.byteCursor;
    await writer.writeAscii(`xref\n0 ${nextObjId}\n0000000000 65535 f \n`);
    for (let start = 1; start < nextObjId; start += 2000) {
      const end = Math.min(nextObjId, start + 2000);
      let chunk = '';
      for (let id = start; id < end; id++) {
        chunk += `${String(Math.floor(offsets[id])).padStart(10, '0')} 00000 n \n`;
      }
      await writer.writeAscii(chunk);
    }

    checkCancelled();
    await writer.writeAscii(`trailer\n<< /Size ${nextObjId} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);
    const blob = await writer.finish('application/pdf');

    return {
      blob,
      pagesUnlocked: selectedMetas.length,
      usedRebuild: false,
    };
  } catch (err) {
    await writer.abort();
    throw err;
  } finally {
    seqReader.release();
    doc.clearReadCache();
  }
  } finally {
    unregisterCancel();
  }
}
