import * as jose from "jose";
import {
  type KeyPair,
  type SupportedAlgorithm,
  isSupportedAlgorithm,
} from "../types/activationKey";
import { detectKeyPairAlgorithm, signJWT, toEpochSeconds } from "./activationKey";
import { bytesToBase64Url } from "./mldsa";

export const PRODUCT_PRESETS = ["ReadonlyREST", "Anaphora"] as const;

export const EDITION_PRESETS = [
  { id: "free", label: "Free" },
  { id: "pro", label: "Pro" },
  { id: "ent", label: "Enterprise" },
] as const;

export interface CustomClaimRow {
  id: string;
  key: string;
  value: string;
}

export interface TemplateDraftFields {
  productName: string;
  edition: string;
  editionName: string;
  isTrial: boolean;
  clusterUuid: string;
  issuerUrl: string;
  licensorName: string;
  licensorIssuer: string;
  subject: string;
  licenseeName: string;
  licenseeEmail: string;
  keepExpired: boolean;
  validDays: number;
  customClaims: CustomClaimRow[];
}

export type ParsedClaimType = "string" | "number" | "boolean" | "null" | "json";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const STANDARD_TOP_KEYS = new Set([
  "iss",
  "aud",
  "sub",
  "iat",
  "exp",
  "nbf",
  "jti",
  "licensor",
  "licensee",
  "license",
]);

const textEncoder = new TextEncoder();

export const createDefaultTemplateFields = (): TemplateDraftFields => ({
  productName: "Anaphora",
  edition: "pro",
  editionName: "Pro",
  isTrial: false,
  clusterUuid: "*",
  issuerUrl: "https://api.beshu.tech",
  licensorName: "Beshu Tech",
  licensorIssuer: "support@readonlyrest.com",
  subject: "customer-id",
  licenseeName: "Customer Name",
  licenseeEmail: "",
  keepExpired: true,
  validDays: 365,
  customClaims: [],
});

/** Infers a typed JSON value from user text so numbers, booleans, arrays and objects stay typed. */
export const parseClaimValue = (raw: string): { value: unknown; type: ParsedClaimType } => {
  const trimmed = raw.trim();
  if (!trimmed) return { value: "", type: "string" };
  if (trimmed === "true") return { value: true, type: "boolean" };
  if (trimmed === "false") return { value: false, type: "boolean" };
  if (trimmed === "null") return { value: null, type: "null" };
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return { value: n, type: "number" };
  }
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      return { value: JSON.parse(trimmed), type: "json" };
    } catch {
      return { value: raw, type: "string" };
    }
  }
  return { value: raw, type: "string" };
};

const formatClaimValue = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (value === null || typeof value === "boolean" || typeof value === "number") {
    return String(value);
  }
  return JSON.stringify(value);
};

const slugify = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "") || "product";

export const editionLabelFor = (editionId: string): string => {
  const preset = EDITION_PRESETS.find((e) => e.id === editionId);
  if (preset) return preset.label;
  const trimmed = editionId.trim();
  return trimmed ? trimmed[0].toUpperCase() + trimmed.slice(1) : "";
};

export interface BuildTemplatePayloadOptions {
  now?: Date;
  jti?: string;
  /** Original payload when editing an existing template: unedited nested claims are preserved. */
  basePayload?: Record<string, unknown>;
  /** Keep original `iat`/`exp` from `basePayload` until the user changes expiry settings. */
  preserveDates?: boolean;
}

const cloneObject = (val: unknown): Record<string, unknown> =>
  val && typeof val === "object" && !Array.isArray(val)
    ? (structuredClone(val) as Record<string, unknown>)
    : {};

/** Builds a Beshu activation key JWT payload from structured template fields. */
export const buildTemplatePayload = (
  fields: TemplateDraftFields,
  options: BuildTemplatePayloadOptions = {},
): jose.JWTPayload => {
  const now = options.now ?? new Date();
  const nowSec = toEpochSeconds(now);
  const DAY = 86_400;
  const base = options.basePayload ? cloneObject(options.basePayload) : undefined;

  let iat: number;
  let exp: number;
  if (
    options.preserveDates &&
    base &&
    typeof base.iat === "number" &&
    typeof base.exp === "number"
  ) {
    iat = base.iat;
    exp = base.exp;
  } else if (fields.keepExpired) {
    // Keep expired templates safely in the past while preserving iat < exp.
    exp = nowSec - DAY;
    iat = exp - 3600;
  } else {
    const days = Number.isFinite(fields.validDays) && fields.validDays > 0 ? fields.validDays : 365;
    iat = nowSec;
    exp = nowSec + Math.round(days * DAY);
  }

  const product = fields.productName.trim();
  const issuerUrl = fields.issuerUrl.trim();
  const subject = fields.subject.trim();
  const edition = fields.edition.trim() || "pro";
  const editionName = fields.editionName.trim() || editionLabelFor(edition);
  const clusterUuid = fields.clusterUuid.trim() || "*";

  // Preserve original array `aud` if the first entry was not modified.
  let audValue: unknown = product || undefined;
  if (
    base &&
    Array.isArray(base.aud) &&
    typeof base.aud[0] === "string" &&
    base.aud[0] === product
  ) {
    audValue = structuredClone(base.aud);
  }

  const existingJti = base && typeof base.jti === "string" ? base.jti : undefined;
  const payload: Record<string, unknown> = {
    ...(issuerUrl ? { iss: issuerUrl } : {}),
    ...(audValue !== undefined ? { aud: audValue } : {}),
    ...(subject ? { sub: subject } : {}),
    iat,
    exp,
    ...(base && typeof base.nbf === "number" ? { nbf: base.nbf } : {}),
    jti: options.jti ?? existingJti ?? `${slugify(product)}_lic_${crypto.randomUUID()}`,
  };

  // Preserve extra nested fields from basePayload (e.g. licensor.contact, licensee.address).
  const licensor = cloneObject(base?.licensor);
  if (fields.licensorName.trim()) licensor.name = fields.licensorName.trim();
  else delete licensor.name;
  if (fields.licensorIssuer.trim()) licensor.issuer = fields.licensorIssuer.trim();
  else delete licensor.issuer;
  if (Object.keys(licensor).length > 0) payload.licensor = licensor;

  const licensee = cloneObject(base?.licensee);
  if (fields.licenseeName.trim()) licensee.name = fields.licenseeName.trim();
  else delete licensee.name;
  if (fields.licenseeEmail.trim()) licensee.billing_email = fields.licenseeEmail.trim();
  else delete licensee.billing_email;
  if (Object.keys(licensee).length > 0) payload.licensee = licensee;

  const license = cloneObject(base?.license);
  license.edition = edition;
  license.edition_name = editionName;
  license.cluster_uuid = clusterUuid;
  license.isTrial = fields.isTrial;
  payload.license = license;

  for (const row of fields.customClaims) {
    const key = row.key.trim();
    if (!key || FORBIDDEN_KEYS.has(key) || STANDARD_TOP_KEYS.has(key)) continue;
    payload[key] = parseClaimValue(row.value).value;
  }

  return payload as jose.JWTPayload;
};

/** Decodes an existing JWT into TemplateDraftFields so templates can be edited visually. */
export const parseJwtToTemplateFields = (
  jwt: string,
  now = new Date(),
): {
  fields: TemplateDraftFields;
  algorithm: SupportedAlgorithm;
  basePayload: Record<string, unknown>;
} | null => {
  try {
    const raw = jose.decodeJwt(jwt) as Record<string, unknown>;
    const headerAlg = jose.decodeProtectedHeader(jwt).alg;
    const algorithm: SupportedAlgorithm = isSupportedAlgorithm(headerAlg) ? headerAlg : "ES512";

    const licensor =
      raw.licensor && typeof raw.licensor === "object"
        ? (raw.licensor as Record<string, unknown>)
        : {};
    const licensee =
      raw.licensee && typeof raw.licensee === "object"
        ? (raw.licensee as Record<string, unknown>)
        : {};
    const license =
      raw.license && typeof raw.license === "object"
        ? (raw.license as Record<string, unknown>)
        : {};

    const nowSec = toEpochSeconds(now);
    const expSec = typeof raw.exp === "number" ? raw.exp : undefined;
    const iatSec = typeof raw.iat === "number" ? raw.iat : nowSec;
    const keepExpired = expSec === undefined ? true : expSec <= nowSec;
    const validDays =
      !keepExpired && expSec !== undefined
        ? Math.max(1, Math.round((expSec - iatSec) / 86_400))
        : 365;

    const aud =
      typeof raw.aud === "string"
        ? raw.aud
        : Array.isArray(raw.aud) && typeof raw.aud[0] === "string"
          ? raw.aud[0]
          : "";
    const edition = typeof license.edition === "string" ? license.edition : "pro";

    const customClaims: CustomClaimRow[] = Object.entries(raw)
      .filter(([k]) => !STANDARD_TOP_KEYS.has(k) && !FORBIDDEN_KEYS.has(k))
      .map(([k, v]) => ({
        id: crypto.randomUUID(),
        key: k,
        value: formatClaimValue(v),
      }));

    return {
      algorithm,
      basePayload: raw,
      fields: {
        productName: aud,
        edition,
        editionName:
          typeof license.edition_name === "string"
            ? license.edition_name
            : editionLabelFor(edition),
        isTrial: Boolean(license.isTrial),
        clusterUuid: typeof license.cluster_uuid === "string" ? license.cluster_uuid : "*",
        issuerUrl: typeof raw.iss === "string" ? raw.iss : "",
        licensorName: typeof licensor.name === "string" ? licensor.name : "",
        licensorIssuer: typeof licensor.issuer === "string" ? licensor.issuer : "",
        subject: typeof raw.sub === "string" ? raw.sub : "",
        licenseeName: typeof licensee.name === "string" ? licensee.name : "",
        licenseeEmail: typeof licensee.billing_email === "string" ? licensee.billing_email : "",
        keepExpired,
        validDays,
        customClaims,
      },
    };
  } catch {
    return null;
  }
};

/** Validates required builder fields. Returns an error string or null when valid. */
export const validateTemplateFields = (fields: TemplateDraftFields): string | null => {
  if (!fields.productName.trim()) {
    return "Product name is required";
  }
  if (!fields.edition.trim()) {
    return "Edition is required";
  }
  if (!fields.keepExpired && (!Number.isFinite(fields.validDays) || fields.validDays < 1)) {
    return "Validity duration must be at least 1 day";
  }
  for (const row of fields.customClaims) {
    const key = row.key.trim();
    if (!key) continue;
    if (FORBIDDEN_KEYS.has(key)) {
      return `Invalid claim name: ${key}`;
    }
    if (STANDARD_TOP_KEYS.has(key)) {
      return `Claim "${key}" is managed by the form above and cannot be overridden as a custom claim`;
    }
  }
  return null;
};

/**
 * Builds a compact JWT from template fields. Signs with `keyPair` when provided,
 * or emits a placeholder-signed draft JWT so templates can be created before keys exist.
 */
export const buildTemplateJwt = async (
  fields: TemplateDraftFields,
  options: {
    keyPair?: KeyPair;
    algorithm?: SupportedAlgorithm;
    now?: Date;
    basePayload?: Record<string, unknown>;
    preserveDates?: boolean;
  } = {},
): Promise<string> => {
  const payload = buildTemplatePayload(fields, {
    now: options.now,
    basePayload: options.basePayload,
    preserveDates: options.preserveDates,
  });
  const expDate = typeof payload.exp === "number" ? new Date(payload.exp * 1000) : undefined;

  if (options.keyPair) {
    const alg = detectKeyPairAlgorithm(options.keyPair) ?? options.algorithm ?? "ES512";
    return signJWT(payload, alg, options.keyPair, expDate);
  }

  const alg = options.algorithm ?? "ML-DSA-65";
  const headerPart = bytesToBase64Url(textEncoder.encode(JSON.stringify({ alg, typ: "JWT" })));
  const payloadPart = bytesToBase64Url(textEncoder.encode(JSON.stringify(payload)));
  const placeholderSig = bytesToBase64Url(textEncoder.encode("unsigned-template"));
  return `${headerPart}.${payloadPart}.${placeholderSig}`;
};
