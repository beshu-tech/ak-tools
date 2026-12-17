export type Algorithm = string;

export const ML_DSA_ALGORITHMS = ["ML-DSA-44", "ML-DSA-65", "ML-DSA-87"] as const;
export type MlDsaAlgorithm = (typeof ML_DSA_ALGORITHMS)[number];

export const SUPPORTED_ALGORITHMS = ["ES512", ...ML_DSA_ALGORITHMS] as const;
export type SupportedAlgorithm = (typeof SUPPORTED_ALGORITHMS)[number];

export const isMlDsaAlgorithm = (alg: string | null | undefined): alg is MlDsaAlgorithm =>
  typeof alg === "string" && (ML_DSA_ALGORITHMS as readonly string[]).includes(alg);

export const isSupportedAlgorithm = (alg: string | null | undefined): alg is SupportedAlgorithm =>
  typeof alg === "string" && (SUPPORTED_ALGORITHMS as readonly string[]).includes(alg);

export interface AlgorithmInfo {
  id: SupportedAlgorithm;
  label: string;
  family: "Classical" | "Post-quantum";
  standard: string;
  securityLevel: string;
  summary: string;
  publicKeyBytes: number;
  signatureBytes: number;
}

/** Single source of truth for algorithm selectors and UI documentation. */
export const ALGORITHM_INFO: Record<SupportedAlgorithm, AlgorithmInfo> = {
  ES512: {
    id: "ES512",
    label: "ES512 (ECDSA P-521)",
    family: "Classical",
    standard: "NIST P-521 / RFC 7518",
    securityLevel: "Classical 256-bit",
    summary: "Compact elliptic-curve signatures used by existing Beshu activation keys.",
    publicKeyBytes: 133,
    signatureBytes: 132,
  },
  "ML-DSA-44": {
    id: "ML-DSA-44",
    label: "ML-DSA-44 (Post-quantum, Level 2)",
    family: "Post-quantum",
    standard: "NIST FIPS 204 / RFC 9881 / RFC 9964",
    securityLevel: "NIST Category 2 (128-bit PQ)",
    summary: "Smallest post-quantum lattice keys and signatures.",
    publicKeyBytes: 1312,
    signatureBytes: 2420,
  },
  "ML-DSA-65": {
    id: "ML-DSA-65",
    label: "ML-DSA-65 (Post-quantum, Level 3)",
    family: "Post-quantum",
    standard: "NIST FIPS 204 / RFC 9881 / RFC 9964",
    securityLevel: "NIST Category 3 (192-bit PQ)",
    summary: "Recommended post-quantum default for general enterprise licences.",
    publicKeyBytes: 1952,
    signatureBytes: 3309,
  },
  "ML-DSA-87": {
    id: "ML-DSA-87",
    label: "ML-DSA-87 (Post-quantum, Level 5)",
    family: "Post-quantum",
    standard: "NIST FIPS 204 / RFC 9881 / RFC 9964",
    securityLevel: "NIST Category 5 (256-bit PQ / CNSA 2.0)",
    summary: "Highest post-quantum margin; matches CNSA 2.0 requirements.",
    publicKeyBytes: 2592,
    signatureBytes: 4627,
  },
};

/**
 * Metadata for activation key JWT tokens
 */
export interface ActivationKeyMetadata {
  algorithm: Algorithm | null;
  issuedAt: Date | null;
  expiresAt: Date | null;
}

/**
 * Structure for public/private key pairs.
 * An empty `privateKey` represents a verify-only (public key) entry.
 */
export interface KeyPair {
  id: string;
  name: string;
  privateKey: string;
  publicKey: string;
  createdAt: string;
}

export const isVerifyOnlyKeyPair = (pair: Pick<KeyPair, "privateKey"> | undefined): boolean =>
  !pair?.privateKey?.trim();

/**
 * Result of verifying an activation key's signature against a key pair.
 */
export interface ValidationResult {
  isValid: boolean;
  error: string | null;
  keyName?: string;
  errors?: {
    expired?: boolean;
    signature?: boolean;
    message?: string;
  };
}
