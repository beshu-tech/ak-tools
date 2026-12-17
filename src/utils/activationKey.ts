import * as jose from "jose";
import { formatDistanceToNow, formatDistanceToNowStrict } from "date-fns";
import {
  ActivationKeyMetadata,
  KeyPair,
  Algorithm,
  SupportedAlgorithm,
  ValidationResult,
  isMlDsaAlgorithm,
} from "../types/activationKey";
import {
  detectKeyAlgorithm,
  extractMlDsaPublicKeyFromPrivate,
  generateMlDsaKeyPair,
  signMlDsaJwt,
  verifyMlDsaJwt,
} from "./mldsa";

/** Epoch seconds as used by the JWT `iat` / `exp` claims. */
export const toEpochSeconds = (date: Date): number => Math.floor(date.getTime() / 1000);

const fromEpochSeconds = (seconds: number | undefined): Date | null =>
  seconds ? new Date(seconds * 1000) : null;

/** Reads algorithm, issue and expiry dates. Throws when `token` is not a decodable JWT. */
const readMetadata = (token: string): ActivationKeyMetadata => {
  const claims = jose.decodeJwt(token);
  return {
    algorithm: jose.decodeProtectedHeader(token).alg ?? null,
    issuedAt: fromEpochSeconds(claims.iat),
    expiresAt: fromEpochSeconds(claims.exp),
  };
};

export const getJwtMetadata = (token: string): ActivationKeyMetadata | null => {
  try {
    return readMetadata(token);
  } catch {
    return null;
  }
};

/** Decoded protected header object, or null when `token` is not a decodable JWT. */
export const getJwtHeader = (token: string): Record<string, unknown> | null => {
  try {
    return jose.decodeProtectedHeader(token) as Record<string, unknown>;
  } catch {
    return null;
  }
};

export interface AkValidationError {
  isValid: false;
  errorType: "empty" | "format" | "header" | "payload" | "structure";
  message: string;
  details?: string;
}

export interface AkValidationSuccess {
  isValid: true;
  metadata: ActivationKeyMetadata;
}

export type AkValidationResult = AkValidationError | AkValidationSuccess;

/**
 * Validates an activation key format with verbose error messages
 */
export const validateActivationKeyFormat = (token: string): AkValidationResult => {
  const trimmedToken = token.trim();

  // Check if empty
  if (!trimmedToken) {
    return {
      isValid: false,
      errorType: "empty",
      message: "Activation key is required",
      details: "Please paste a valid activation key in the input field.",
    };
  }

  // Check basic structure (should have 3 parts separated by dots)
  const parts = trimmedToken.split(".");
  if (parts.length !== 3) {
    return {
      isValid: false,
      errorType: "structure",
      message: "Invalid activation key structure",
      details: `Expected 3 parts separated by dots (header.payload.signature), but found ${parts.length} part${parts.length === 1 ? "" : "s"}. Make sure you copied the complete activation key.`,
    };
  }

  // Check if parts are valid base64url
  const [headerPart, payloadPart, signaturePart] = parts;

  // Validate header
  try {
    const headerJson = atob(headerPart.replace(/-/g, "+").replace(/_/g, "/"));
    const header = JSON.parse(headerJson);

    if (!header.alg) {
      return {
        isValid: false,
        errorType: "header",
        message: "Missing algorithm in header",
        details:
          'The activation key header is missing the "alg" (algorithm) field. This is required for signature verification.',
      };
    }

    // Validate typ if present - it should be 'JWT' or absent
    if (header.typ !== undefined && header.typ !== "JWT") {
      return {
        isValid: false,
        errorType: "header",
        message: "Invalid token type in header",
        details: `Expected type "JWT" but found "${header.typ}".`,
      };
    }
  } catch {
    return {
      isValid: false,
      errorType: "header",
      message: "Invalid activation key header",
      details:
        "The header section could not be decoded. It should be valid base64url-encoded JSON. The activation key may be corrupted or truncated.",
    };
  }

  // Validate payload
  try {
    const payloadJson = atob(payloadPart.replace(/-/g, "+").replace(/_/g, "/"));
    JSON.parse(payloadJson);
  } catch {
    return {
      isValid: false,
      errorType: "payload",
      message: "Invalid activation key payload",
      details:
        "The payload section could not be decoded. It should be valid base64url-encoded JSON. The activation key may be corrupted or truncated.",
    };
  }

  // Validate signature exists (jose library handles detailed validation)
  if (!signaturePart) {
    return {
      isValid: false,
      errorType: "structure",
      message: "Missing signature",
      details:
        "The signature section is missing. Make sure you copied the complete activation key.",
    };
  }

  // If we get here, try to extract full metadata
  try {
    return { isValid: true, metadata: readMetadata(trimmedToken) };
  } catch (e) {
    return {
      isValid: false,
      errorType: "format",
      message: "Failed to parse activation key",
      details:
        e instanceof Error
          ? e.message
          : "An unexpected error occurred while parsing the activation key.",
    };
  }
};

export const formatRelativeTime = (date: Date | null, isExpiry = false): string => {
  if (!date) return "Not specified";

  const now = new Date();
  const isPast = date < now;

  if (isExpiry) {
    return isPast
      ? `Expired ${formatDistanceToNow(date, { addSuffix: true })}`
      : `${formatDistanceToNowStrict(date, { addSuffix: true })}`;
  }

  return `${formatDistanceToNow(date, { addSuffix: true })}`;
};

/** Pretty-printed JWT payload, or "{}" when `token` is not decodable. */
export const getPayloadJson = (token: string): string => {
  try {
    return JSON.stringify(jose.decodeJwt(token), null, 2);
  } catch {
    return "{}";
  }
};

const assertPkcs8 = (privateKey: string): void => {
  if (privateKey.includes("-----BEGIN EC PRIVATE KEY-----")) {
    throw new Error(
      "Only PKCS8 format private keys are supported. Please convert your SEC1 key to PKCS8 format.",
    );
  }
};

export const detectKeyPairAlgorithm = (
  keyPair: Pick<KeyPair, "privateKey" | "publicKey"> | undefined,
): SupportedAlgorithm | null => {
  if (!keyPair) return null;
  return detectKeyAlgorithm(keyPair.privateKey) ?? detectKeyAlgorithm(keyPair.publicKey);
};

const pemBody = (pem: string): string =>
  pem
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "");

/**
 * Verifies that `publicKeyPem` matches `privateKeyPem` and that the pair actually
 * signs and verifies cleanly (catches inconsistent RFC 9881 expandedKey PEMs and
 * damaged ES512 keys). Returns null when neither key parses as a supported algorithm
 * (e.g. stub PEMs in tests).
 */
export const verifyKeyPairMatch = async (
  publicKeyPem: string,
  privateKeyPem: string,
): Promise<boolean | null> => {
  const privAlg = detectKeyAlgorithm(privateKeyPem);
  const pubAlg = detectKeyAlgorithm(publicKeyPem);
  if (!privAlg || !pubAlg) return null;
  if (privAlg !== pubAlg) return false;
  try {
    const derived = await extractPublicKeyFromPrivate(privateKeyPem);
    if (pemBody(derived) !== pemBody(publicKeyPem)) return false;

    const probePair: KeyPair = {
      id: "probe",
      name: "probe",
      publicKey: publicKeyPem,
      privateKey: privateKeyPem,
      createdAt: "",
    };
    const token = await signJWT(
      { sub: "key-match-probe" },
      privAlg,
      probePair,
      new Date(Date.now() + 60_000),
    );
    const verified = await validateJWTSignature(token, probePair);
    return verified.isValid;
  } catch {
    return false;
  }
};

/** Short SHA-256 fingerprint of an SPKI public key PEM (first 8 bytes), or null if invalid. */
export const computePublicKeyFingerprint = async (publicKeyPem: string): Promise<string | null> => {
  const body = pemBody(publicKeyPem);
  if (!body) return null;
  try {
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const hex = Array.from(digest.subarray(0, 8), (b) => b.toString(16).padStart(2, "0"))
      .join(":")
      .toUpperCase();
    return `SHA256:${hex}`;
  } catch {
    return null;
  }
};

/**
 * Finds the first stored key pair (signing or verify-only) that cryptographically verifies `jwt`.
 * An expired token with a valid signature still counts as a match.
 */
export const findMatchingKeyPair = async (
  jwt: string,
  keyPairs: KeyPair[],
): Promise<{ keyPair: KeyPair; result: ValidationResult } | null> => {
  if (!jwt || keyPairs.length === 0) return null;
  const tokenAlg = getJwtHeader(jwt)?.alg;
  // Check keys with matching algorithm first so we avoid unnecessary checks.
  const ordered = [...keyPairs].sort((a, b) => {
    const aMatch = detectKeyPairAlgorithm(a) === tokenAlg ? 0 : 1;
    const bMatch = detectKeyPairAlgorithm(b) === tokenAlg ? 0 : 1;
    return aMatch - bMatch;
  });

  for (const keyPair of ordered) {
    const result = await validateJWTSignature(jwt, keyPair);
    if (result.isValid || (result.errors?.expired && !result.errors?.signature)) {
      return { keyPair, result };
    }
  }
  return null;
};

export const signJWT = async (
  payload: jose.JWTPayload,
  algorithm: Algorithm,
  keyPair: KeyPair,
  /** When omitted the token gets the `exp` of the payload, if any. */
  expiryDate?: Date,
): Promise<string> => {
  try {
    if (!keyPair?.privateKey) {
      throw new Error("Private key is required");
    }
    assertPkcs8(keyPair.privateKey);

    if (isMlDsaAlgorithm(algorithm)) {
      return signMlDsaJwt(payload, algorithm, keyPair.privateKey, expiryDate);
    }

    const privateKey = await jose.importPKCS8(keyPair.privateKey, algorithm);

    const builder = new jose.SignJWT(payload)
      .setProtectedHeader({ alg: algorithm })
      // Honour an explicit iat (e.g. the Issued date picker); default to now.
      .setIssuedAt(payload.iat);
    if (expiryDate) builder.setExpirationTime(expiryDate);

    return await builder.sign(privateKey);
  } catch (error) {
    console.error("Signing error:", error);
    throw error;
  }
};

export const validateJWTSignature = async (
  jwt: string,
  keyPair: KeyPair | undefined,
): Promise<ValidationResult> => {
  if (!keyPair) {
    return {
      isValid: false,
      error: "No matching key found in your list of keys",
      errors: {
        signature: true,
        message: "No matching key found in your list of keys",
      },
    };
  }

  try {
    const { alg } = jose.decodeProtectedHeader(jwt);
    const keyAlg = detectKeyAlgorithm(keyPair.publicKey);
    if (keyAlg && alg && keyAlg !== alg) {
      const message = `Key algorithm (${keyAlg}) does not match token algorithm (${alg})`;
      return {
        isValid: false,
        error: message,
        errors: { signature: true, expired: false, message },
      };
    }

    if (isMlDsaAlgorithm(alg)) {
      return verifyMlDsaJwt(jwt, alg, keyPair.publicKey);
    }

    const publicKey = await jose.importSPKI(keyPair.publicKey, alg ?? "");
    await jose.jwtVerify(jwt, publicKey);

    return {
      isValid: true,
      error: null,
      errors: undefined,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    // An expired token still has a good signature: only other failures are signature problems.
    const expired = (error as { code?: string })?.code === "ERR_JWT_EXPIRED";
    return {
      isValid: false,
      error: message,
      errors: { signature: !expired, expired, message },
    };
  }
};

export const generateEC512KeyPair = async (): Promise<KeyPair> => {
  try {
    const { privateKey, publicKey } = await jose.generateKeyPair("ES512", {
      extractable: true, // Make sure keys are extractable
    });

    // Export keys in PKCS8 (private) and SPKI (public) formats
    const exportedPrivateKey = await jose.exportPKCS8(privateKey);
    const exportedPublicKey = await jose.exportSPKI(publicKey);

    return {
      id: crypto.randomUUID(),
      name: "Generated ES512 Key Pair",
      privateKey: exportedPrivateKey,
      publicKey: exportedPublicKey,
      createdAt: new Date().toISOString(),
    };
  } catch (error) {
    console.error("Key pair generation error:", error);
    throw error;
  }
};

/** Generates a fresh key pair in PKCS#8 / SPKI PEM format for any supported algorithm. */
export const generateKeyPair = async (
  algorithm: SupportedAlgorithm = "ES512",
): Promise<KeyPair> => {
  if (isMlDsaAlgorithm(algorithm)) {
    return generateMlDsaKeyPair(algorithm);
  }
  return generateEC512KeyPair();
};

// Optional helper to extract public key from private key
export const extractPublicKeyFromPrivate = async (privateKeyString: string): Promise<string> => {
  try {
    const detected = detectKeyAlgorithm(privateKeyString);
    if (isMlDsaAlgorithm(detected)) {
      return extractMlDsaPublicKeyFromPrivate(privateKeyString);
    }
    const privateKey = await jose.importPKCS8(privateKeyString, "ES512", { extractable: true });
    // A private key cannot be exported as SPKI directly: drop the private part of its JWK first.
    const jwk = await jose.exportJWK(privateKey);
    delete jwk.d;
    return await jose.exportSPKI((await jose.importJWK(jwk, "ES512")) as CryptoKey);
  } catch (error) {
    console.error("Public key extraction error:", error);
    throw error;
  }
};
