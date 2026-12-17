import { ml_dsa44, ml_dsa65, ml_dsa87, type DSA } from "@noble/post-quantum/ml-dsa.js";
import { equalBytes } from "@noble/post-quantum/utils.js";
import type { JWTPayload } from "jose";
import {
  type KeyPair,
  type MlDsaAlgorithm,
  type SupportedAlgorithm,
  type ValidationResult,
} from "../types/activationKey";

interface MlDsaSpec {
  signer: DSA;
  /** DER-encoded OID value bytes (without tag 0x06 or length). */
  oidValue: Uint8Array;
  publicKeyLen: number;
  secretKeyLen: number;
  signatureLen: number;
}

// RFC 9881 NIST ML-DSA OIDs: 2.16.840.1.101.3.4.3.{17,18,19}
const ML_DSA_SPECS: Record<MlDsaAlgorithm, MlDsaSpec> = {
  "ML-DSA-44": {
    signer: ml_dsa44,
    oidValue: Uint8Array.of(0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x03, 0x11),
    publicKeyLen: 1312,
    secretKeyLen: 2560,
    signatureLen: 2420,
  },
  "ML-DSA-65": {
    signer: ml_dsa65,
    oidValue: Uint8Array.of(0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x03, 0x12),
    publicKeyLen: 1952,
    secretKeyLen: 4032,
    signatureLen: 3309,
  },
  "ML-DSA-87": {
    signer: ml_dsa87,
    oidValue: Uint8Array.of(0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x03, 0x13),
    publicKeyLen: 2592,
    secretKeyLen: 4896,
    signatureLen: 4627,
  },
};

// Classical EC public key OID (1.2.840.10045.2.1) and secp521r1 curve OID (1.3.132.0.35)
const OID_EC_PUBLIC_KEY = Uint8Array.of(0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01);
const OID_SECP521R1 = Uint8Array.of(0x2b, 0x81, 0x04, 0x00, 0x23);

const SEED_LEN = 32;
const PEM_LINE_LEN = 64;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

// --- Base64 / Base64url / PEM helpers ---

const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
};

const base64ToBytes = (b64: string): Uint8Array => {
  const clean = b64.replace(/\s+/g, "");
  if (clean.length === 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) {
    throw new Error("Invalid base64 encoding");
  }
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
};

export const bytesToBase64Url = (bytes: Uint8Array): string =>
  bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export const base64UrlToBytes = (b64url: string): Uint8Array => {
  if (!/^[A-Za-z0-9_-]+$/.test(b64url)) {
    throw new Error("Invalid base64url encoding");
  }
  const padded = b64url.replace(/-/g, "+").replace(/_/g, "/");
  const mod = padded.length % 4;
  if (mod === 1) throw new Error("Invalid base64url length");
  const bytes = base64ToBytes(mod === 0 ? padded : padded + "=".repeat(4 - mod));
  // Reject non-canonical trailing bits so signatures cannot be malleated.
  if (bytesToBase64Url(bytes) !== b64url) {
    throw new Error("Non-canonical base64url encoding");
  }
  return bytes;
};

const encodePem = (label: "PUBLIC KEY" | "PRIVATE KEY", der: Uint8Array): string => {
  const b64 = bytesToBase64(der);
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += PEM_LINE_LEN) {
    lines.push(b64.slice(i, i + PEM_LINE_LEN));
  }
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----`;
};

const decodePem = (pem: string, expectedLabel: "PUBLIC KEY" | "PRIVATE KEY"): Uint8Array => {
  const trimmed = pem.trim();
  const begin = `-----BEGIN ${expectedLabel}-----`;
  const end = `-----END ${expectedLabel}-----`;
  if (!trimmed.startsWith(begin) || !trimmed.endsWith(end)) {
    throw new Error(`Expected PEM with ${begin} header`);
  }
  const body = trimmed.slice(begin.length, trimmed.length - end.length).trim();
  if (!body) throw new Error("Empty PEM body");
  return base64ToBytes(body);
};

// --- Minimal strict ASN.1 DER codec ---

const concat = (...parts: Uint8Array[]): Uint8Array => {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};

const derLength = (len: number): Uint8Array => {
  if (len < 0x80) return Uint8Array.of(len);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>>= 8;
  }
  return Uint8Array.of(0x80 | bytes.length, ...bytes);
};

const derWrap = (tag: number, content: Uint8Array): Uint8Array =>
  concat(Uint8Array.of(tag), derLength(content.length), content);

interface DerNode {
  tag: number;
  content: Uint8Array;
  nextOffset: number;
}

const readDerNode = (bytes: Uint8Array, offset: number): DerNode => {
  if (offset >= bytes.length) throw new Error("Unexpected end of DER input");
  const tag = bytes[offset];
  let pos = offset + 1;
  if (pos >= bytes.length) throw new Error("Truncated DER length");
  const firstLen = bytes[pos++];
  let length: number;
  if ((firstLen & 0x80) === 0) {
    length = firstLen;
  } else {
    const numOctets = firstLen & 0x7f;
    if (numOctets === 0 || numOctets > 4 || pos + numOctets > bytes.length) {
      throw new Error("Invalid DER length encoding");
    }
    length = 0;
    for (let i = 0; i < numOctets; i++) {
      // Enforce minimal DER length (no leading zero byte)
      if (i === 0 && bytes[pos + i] === 0) throw new Error("Non-canonical DER length");
      length = (length << 8) | bytes[pos + i];
    }
    if (length < 0x80) throw new Error("Non-canonical DER length");
    pos += numOctets;
  }
  if (pos + length > bytes.length) throw new Error("DER element exceeds input bounds");
  return {
    tag,
    content: bytes.subarray(pos, pos + length),
    nextOffset: pos + length,
  };
};

const expectExactDerNode = (bytes: Uint8Array, expectedTag: number): Uint8Array => {
  const node = readDerNode(bytes, 0);
  if (node.tag !== expectedTag) {
    throw new Error(
      `Expected DER tag 0x${expectedTag.toString(16)}, got 0x${node.tag.toString(16)}`,
    );
  }
  if (node.nextOffset !== bytes.length) {
    throw new Error("Trailing bytes in DER structure");
  }
  return node.content;
};

const matchMlDsaOid = (oidBytes: Uint8Array): MlDsaAlgorithm | null => {
  for (const [alg, spec] of Object.entries(ML_DSA_SPECS) as [MlDsaAlgorithm, MlDsaSpec][]) {
    if (equalBytes(oidBytes, spec.oidValue)) return alg;
  }
  return null;
};

const parseAlgorithmIdentifier = (content: Uint8Array): SupportedAlgorithm | null => {
  const oid = readDerNode(content, 0);
  if (oid.tag !== 0x06) return null;

  const mlDsa = matchMlDsaOid(oid.content);
  if (mlDsa) {
    // RFC 9881 requires AlgorithmIdentifier parameters to be absent for ML-DSA.
    return oid.nextOffset === content.length ? mlDsa : null;
  }

  if (equalBytes(oid.content, OID_EC_PUBLIC_KEY) && oid.nextOffset < content.length) {
    const param = readDerNode(content, oid.nextOffset);
    if (
      param.tag === 0x06 &&
      param.nextOffset === content.length &&
      equalBytes(param.content, OID_SECP521R1)
    ) {
      return "ES512";
    }
  }

  return null;
};

// --- Public PEM encoding / decoding (RFC 9881 SPKI & PKCS#8) ---

export const encodeMlDsaSpkiPem = (algorithm: MlDsaAlgorithm, publicKey: Uint8Array): string => {
  const spec = ML_DSA_SPECS[algorithm];
  if (publicKey.length !== spec.publicKeyLen) {
    throw new Error(`Invalid ${algorithm} public key length: ${publicKey.length}`);
  }
  const algId = derWrap(0x30, derWrap(0x06, spec.oidValue));
  // BIT STRING has a leading 0x00 unused-bits byte
  const bitString = derWrap(0x03, concat(Uint8Array.of(0x00), publicKey));
  return encodePem("PUBLIC KEY", derWrap(0x30, concat(algId, bitString)));
};

/** Encodes an ML-DSA private key as RFC 9881 PKCS#8 seed-only form (RECOMMENDED). */
export const encodeMlDsaPkcs8Pem = (algorithm: MlDsaAlgorithm, seed: Uint8Array): string => {
  const spec = ML_DSA_SPECS[algorithm];
  if (seed.length !== SEED_LEN) {
    throw new Error(`Invalid ${algorithm} seed length: ${seed.length}`);
  }
  const version = derWrap(0x02, Uint8Array.of(0x00));
  const algId = derWrap(0x30, derWrap(0x06, spec.oidValue));
  // RFC 9881 Form A: [0] IMPLICIT OCTET STRING (SIZE 32) inside PKCS#8 privateKey OCTET STRING
  const privateKey = derWrap(0x04, derWrap(0x80, seed));
  return encodePem("PRIVATE KEY", derWrap(0x30, concat(version, algId, privateKey)));
};

export interface DecodedMlDsaPublicKey {
  algorithm: MlDsaAlgorithm;
  publicKey: Uint8Array;
}

export const decodeMlDsaSpkiPem = (pem: string): DecodedMlDsaPublicKey => {
  const der = decodePem(pem, "PUBLIC KEY");
  const seq = expectExactDerNode(der, 0x30);
  const algNode = readDerNode(seq, 0);
  if (algNode.tag !== 0x30) throw new Error("Invalid SPKI AlgorithmIdentifier");
  const algorithm = parseAlgorithmIdentifier(algNode.content);
  if (!algorithm || !(algorithm in ML_DSA_SPECS)) {
    throw new Error("SPKI key is not an ML-DSA public key");
  }
  const mlDsaAlg = algorithm as MlDsaAlgorithm;
  const spec = ML_DSA_SPECS[mlDsaAlg];

  const bitNode = readDerNode(seq, algNode.nextOffset);
  if (bitNode.tag !== 0x03 || bitNode.nextOffset !== seq.length) {
    throw new Error("Invalid SPKI subjectPublicKey BIT STRING");
  }
  if (bitNode.content.length !== spec.publicKeyLen + 1 || bitNode.content[0] !== 0x00) {
    throw new Error(`Invalid ${mlDsaAlg} public key byte length`);
  }
  return { algorithm: mlDsaAlg, publicKey: bitNode.content.subarray(1) };
};

export interface DecodedMlDsaPrivateKey {
  algorithm: MlDsaAlgorithm;
  secretKey: Uint8Array;
  seed?: Uint8Array;
}

/**
 * Decodes an RFC 9881 ML-DSA PKCS#8 private key PEM.
 * Accepts all three RFC 9881 CHOICE tags: 0x80 (seed), 0x04 (expandedKey), 0x30 (both).
 */
export const decodeMlDsaPkcs8Pem = (pem: string): DecodedMlDsaPrivateKey => {
  const der = decodePem(pem, "PRIVATE KEY");
  const seq = expectExactDerNode(der, 0x30);

  const versionNode = readDerNode(seq, 0);
  if (
    versionNode.tag !== 0x02 ||
    versionNode.content.length !== 1 ||
    (versionNode.content[0] !== 0x00 && versionNode.content[0] !== 0x01)
  ) {
    throw new Error("Invalid PKCS#8 version");
  }

  const algNode = readDerNode(seq, versionNode.nextOffset);
  if (algNode.tag !== 0x30) throw new Error("Invalid PKCS#8 AlgorithmIdentifier");
  const algorithm = parseAlgorithmIdentifier(algNode.content);
  if (!algorithm || !(algorithm in ML_DSA_SPECS)) {
    throw new Error("PKCS#8 key is not an ML-DSA private key");
  }
  const mlDsaAlg = algorithm as MlDsaAlgorithm;
  const spec = ML_DSA_SPECS[mlDsaAlg];

  const pkNode = readDerNode(seq, algNode.nextOffset);
  if (pkNode.tag !== 0x04) throw new Error("Invalid PKCS#8 privateKey OCTET STRING");

  // RFC 5958 allows optional [0] attributes and [1] publicKey after privateKey; reject anything else.
  let trailing = pkNode.nextOffset;
  while (trailing < seq.length) {
    const opt = readDerNode(seq, trailing);
    if (opt.tag !== 0xa0 && opt.tag !== 0x81 && opt.tag !== 0xa1) {
      throw new Error("Unexpected trailing field in PKCS#8 structure");
    }
    trailing = opt.nextOffset;
  }

  // RFC 9881 CHOICE inside privateKey OCTET STRING, discriminated strictly by ASN.1 tag.
  const choice = readDerNode(pkNode.content, 0);
  if (choice.nextOffset !== pkNode.content.length) {
    throw new Error("Trailing bytes inside ML-DSA private key");
  }

  if (choice.tag === 0x80) {
    // Form A: seed-only
    if (choice.content.length !== SEED_LEN) {
      throw new Error(`Invalid ${mlDsaAlg} seed length: ${choice.content.length}`);
    }
    const { secretKey } = spec.signer.keygen(choice.content);
    return { algorithm: mlDsaAlg, secretKey, seed: choice.content };
  }

  if (choice.tag === 0x04) {
    // Form B: expandedKey-only
    if (choice.content.length !== spec.secretKeyLen) {
      throw new Error(`Invalid ${mlDsaAlg} expanded private key length: ${choice.content.length}`);
    }
    return { algorithm: mlDsaAlg, secretKey: choice.content };
  }

  if (choice.tag === 0x30) {
    // Form C: both (seed + expandedKey) — verify consistency before accepting.
    const seedNode = readDerNode(choice.content, 0);
    if (seedNode.tag !== 0x04 || seedNode.content.length !== SEED_LEN) {
      throw new Error(`Invalid ${mlDsaAlg} seed in composite private key`);
    }
    const expandedNode = readDerNode(choice.content, seedNode.nextOffset);
    if (
      expandedNode.tag !== 0x04 ||
      expandedNode.nextOffset !== choice.content.length ||
      expandedNode.content.length !== spec.secretKeyLen
    ) {
      throw new Error(`Invalid ${mlDsaAlg} expandedKey in composite private key`);
    }
    const derived = spec.signer.keygen(seedNode.content).secretKey;
    if (!equalBytes(derived, expandedNode.content)) {
      throw new Error("ML-DSA private key seed does not match expandedKey");
    }
    return { algorithm: mlDsaAlg, secretKey: expandedNode.content, seed: seedNode.content };
  }

  throw new Error(`Unsupported ML-DSA private key ASN.1 tag 0x${choice.tag.toString(16)}`);
};

/**
 * Inspects a SPKI or PKCS#8 PEM and returns its algorithm, or null when unrecognised.
 */
export const detectKeyAlgorithm = (pem: string): SupportedAlgorithm | null => {
  const trimmed = pem.trim();
  try {
    if (trimmed.startsWith("-----BEGIN PUBLIC KEY-----")) {
      const der = decodePem(trimmed, "PUBLIC KEY");
      const seq = expectExactDerNode(der, 0x30);
      const algNode = readDerNode(seq, 0);
      return algNode.tag === 0x30 ? parseAlgorithmIdentifier(algNode.content) : null;
    }
    if (trimmed.startsWith("-----BEGIN PRIVATE KEY-----")) {
      const der = decodePem(trimmed, "PRIVATE KEY");
      const seq = expectExactDerNode(der, 0x30);
      const versionNode = readDerNode(seq, 0);
      if (versionNode.tag !== 0x02) return null;
      const algNode = readDerNode(seq, versionNode.nextOffset);
      return algNode.tag === 0x30 ? parseAlgorithmIdentifier(algNode.content) : null;
    }
    return null;
  } catch {
    return null;
  }
};

// --- Key generation & public key extraction ---

export const generateMlDsaKeyPair = (algorithm: MlDsaAlgorithm): KeyPair => {
  const spec = ML_DSA_SPECS[algorithm];
  const seed = new Uint8Array(SEED_LEN);
  crypto.getRandomValues(seed);
  const { publicKey } = spec.signer.keygen(seed);

  return {
    id: crypto.randomUUID(),
    name: `Generated ${algorithm} Key Pair`,
    privateKey: encodeMlDsaPkcs8Pem(algorithm, seed),
    publicKey: encodeMlDsaSpkiPem(algorithm, publicKey),
    createdAt: new Date().toISOString(),
  };
};

export const extractMlDsaPublicKeyFromPrivate = (privateKeyPem: string): string => {
  const decoded = decodeMlDsaPkcs8Pem(privateKeyPem);
  const spec = ML_DSA_SPECS[decoded.algorithm];
  const publicKey = spec.signer.getPublicKey(decoded.secretKey);
  return encodeMlDsaSpkiPem(decoded.algorithm, publicKey);
};

// --- RFC 9964 JWS / JWT signing & verification ---

export const signMlDsaJwt = (
  payload: JWTPayload,
  algorithm: MlDsaAlgorithm,
  privateKeyPem: string,
  expiryDate?: Date,
): string => {
  const decoded = decodeMlDsaPkcs8Pem(privateKeyPem);
  if (decoded.algorithm !== algorithm) {
    throw new Error(
      `Private key algorithm (${decoded.algorithm}) does not match requested algorithm (${algorithm})`,
    );
  }
  const spec = ML_DSA_SPECS[algorithm];

  const claims: JWTPayload = { ...payload };
  if (claims.iat === undefined) {
    claims.iat = Math.floor(Date.now() / 1000);
  }
  if (expiryDate) {
    claims.exp = Math.floor(expiryDate.getTime() / 1000);
  }

  const headerPart = bytesToBase64Url(textEncoder.encode(JSON.stringify({ alg: algorithm })));
  const payloadPart = bytesToBase64Url(textEncoder.encode(JSON.stringify(claims)));
  const signingInput = textEncoder.encode(`${headerPart}.${payloadPart}`);
  const signature = spec.signer.sign(signingInput, decoded.secretKey);

  return `${headerPart}.${payloadPart}.${bytesToBase64Url(signature)}`;
};

export const verifyMlDsaJwt = (
  jwt: string,
  algorithm: MlDsaAlgorithm,
  publicKeyPem: string,
): ValidationResult => {
  try {
    const parts = jwt.trim().split(".");
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
      return {
        isValid: false,
        error: "Invalid Compact JWS",
        errors: { signature: true, expired: false, message: "Invalid Compact JWS" },
      };
    }

    const [headerPart, payloadPart, signaturePart] = parts;
    const header = JSON.parse(textDecoder.decode(base64UrlToBytes(headerPart))) as Record<
      string,
      unknown
    >;
    if (header.crit !== undefined) {
      const message = 'Unsupported "crit" header parameter';
      return {
        isValid: false,
        error: message,
        errors: { signature: true, expired: false, message },
      };
    }

    const decodedKey = decodeMlDsaSpkiPem(publicKeyPem);
    if (decodedKey.algorithm !== algorithm) {
      const message = `Key algorithm (${decodedKey.algorithm}) does not match token algorithm (${algorithm})`;
      return {
        isValid: false,
        error: message,
        errors: { signature: true, expired: false, message },
      };
    }

    const spec = ML_DSA_SPECS[algorithm];
    const sigBytes = base64UrlToBytes(signaturePart);
    if (sigBytes.length !== spec.signatureLen) {
      const message = "signature verification failed";
      return {
        isValid: false,
        error: message,
        errors: { signature: true, expired: false, message },
      };
    }

    const signingInput = textEncoder.encode(`${headerPart}.${payloadPart}`);
    const verified = spec.signer.verify(sigBytes, signingInput, decodedKey.publicKey);
    if (!verified) {
      const message = "signature verification failed";
      return {
        isValid: false,
        error: message,
        errors: { signature: true, expired: false, message },
      };
    }

    const claims = JSON.parse(textDecoder.decode(base64UrlToBytes(payloadPart))) as Record<
      string,
      unknown
    >;
    for (const field of ["exp", "nbf", "iat"] as const) {
      const val = claims[field];
      if (val !== undefined && (typeof val !== "number" || !Number.isFinite(val))) {
        const message = `"${field}" claim must be a number`;
        return {
          isValid: false,
          error: message,
          errors: { signature: true, expired: false, message },
        };
      }
    }

    const now = Math.floor(Date.now() / 1000);

    if (typeof claims.nbf === "number" && now < claims.nbf) {
      const message = '"nbf" claim timestamp check failed';
      return {
        isValid: false,
        error: message,
        errors: { signature: true, expired: false, message },
      };
    }

    if (typeof claims.exp === "number" && now >= claims.exp) {
      const message = '"exp" claim timestamp check failed';
      return {
        isValid: false,
        error: message,
        errors: { signature: false, expired: true, message },
      };
    }

    return {
      isValid: true,
      error: null,
      errors: undefined,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return {
      isValid: false,
      error: message,
      errors: { signature: true, expired: false, message },
    };
  }
};
