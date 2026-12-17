import { getPayloadJson, toEpochSeconds } from "./activationKey";

export type Payload = Record<string, unknown>;
export type DateClaim = "exp" | "iat";

/** Starter claims for a brand-new activation key created in the editor. */
export const createStarterPayload = (now = new Date()): Payload => {
  const iat = toEpochSeconds(now);
  const expDate = new Date(now);
  expDate.setFullYear(expDate.getFullYear() + 1);
  return {
    iss: "https://api.beshu.tech",
    aud: "Anaphora",
    sub: "customer-id",
    iat,
    exp: toEpochSeconds(expDate),
    licensor: {
      name: "Beshu Tech",
    },
    licensee: {
      name: "Customer Name",
    },
    license: {
      edition: "pro",
      cluster_uuid: "*",
      isTrial: false,
    },
  };
};

/** Parses the editor text. Returns null unless it is a JSON object. */
export const parsePayload = (json: string): Payload | null => {
  try {
    const value: unknown = JSON.parse(json);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Payload) : null;
  } catch {
    return null;
  }
};

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([key, inner]) => [key, canonical(inner)]),
    );
  }
  return value;
};

/** Same claims, ignoring key order and formatting. */
export const samePayload = (a: Payload, b: Payload): boolean =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

export const claimDate = (payload: Payload, claim: DateClaim): Date | undefined => {
  const seconds = payload[claim];
  return typeof seconds === "number" ? new Date(seconds * 1000) : undefined;
};

/**
 * Sets `exp` or `iat` in the editor text to the picked day. The time of day of
 * the existing claim is kept. Returns null when the text is not a JSON object.
 */
export const withClaimDate = (json: string, claim: DateClaim, picked: Date): string | null => {
  const payload = parsePayload(json);
  if (!payload) return null;
  const next = new Date(picked);
  const previous = claimDate(payload, claim);
  if (previous) next.setHours(previous.getHours(), previous.getMinutes(), previous.getSeconds(), 0);
  payload[claim] = toEpochSeconds(next);
  return JSON.stringify(payload, null, 2);
};

export interface EditorDraft {
  /** The payload in the editor, or null when the text is not a JSON object. */
  payload: Payload | null;
  /** True when the editor differs from what the current key encodes. */
  hasEdits: boolean;
}

export const deriveDraft = (editorValue: string, jwt: string): EditorDraft => {
  const payload = parsePayload(editorValue);
  const signed = parsePayload(getPayloadJson(jwt));
  return { payload, hasEdits: !payload || !signed || !samePayload(payload, signed) };
};

export type SigningStatus =
  | "invalid-json"
  | "no-key"
  | "verify-only-key"
  | "unsigned"
  | "edited"
  | "key-mismatch"
  | "up-to-date";

/** What the Generate button and the status line tell the user. */
export const signingStatus = (input: {
  draft: EditorDraft;
  hasSigningKey: boolean;
  signatureMismatch: boolean;
  /** False when drafting a brand-new activation key that has not been signed yet. */
  hasToken?: boolean;
  /** True when the selected key has no private key, so it can only verify. */
  isVerifyOnlyKey?: boolean;
}): SigningStatus => {
  if (!input.draft.payload) return "invalid-json";
  if (!input.hasSigningKey) return "no-key";
  if (input.isVerifyOnlyKey) return "verify-only-key";
  if (input.hasToken === false) return "unsigned";
  if (input.draft.hasEdits) return "edited";
  if (input.signatureMismatch) return "key-mismatch";
  return "up-to-date";
};

export const canGenerate = (status: SigningStatus) =>
  status === "unsigned" || status === "edited" || status === "key-mismatch";

const DAY_SECONDS = 86_400;

const slug = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");

const isPlainObject = (value: unknown): value is Payload =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

/**
 * Applies `updater` to a fresh copy of the payload in the editor text and returns it as pretty
 * JSON. Claims the updater does not touch are kept. Returns null when the text is not a JSON object.
 */
export const updatePayloadField = (
  json: string,
  updater: (draft: Payload) => void,
): string | null => {
  const draft = parsePayload(json);
  if (!draft) return null;
  updater(draft);
  return JSON.stringify(draft, null, 2);
};

/**
 * Sets the claim at `path` (e.g. ["license", "edition"]), making parent objects as needed.
 * `undefined` removes the claim, and a parent object it leaves empty.
 */
export const setClaim = (draft: Payload, path: readonly string[], value: unknown): void => {
  const [head, ...rest] = path;
  if (head === undefined) return;
  if (rest.length === 0) {
    if (value === undefined) delete draft[head];
    else draft[head] = value;
    return;
  }
  const current = draft[head];
  if (value === undefined && !isPlainObject(current)) return;
  const child: Payload = isPlainObject(current) ? current : {};
  setClaim(child, rest, value);
  if (value === undefined && Object.keys(child).length === 0) delete draft[head];
  else draft[head] = child;
};

/** Reads the claim at `path`, or undefined when a part of the path is missing. */
export const getClaim = (payload: Payload, path: readonly string[]): unknown => {
  let current: unknown = payload;
  for (const part of path) {
    if (!isPlainObject(current)) return undefined;
    current = current[part];
  }
  return current;
};

/** New licence ID: `<aud-slug>_lic_<uuid>`, or `lic_<uuid>` when there is no product. */
export const newJti = (aud: unknown): string => {
  const product = typeof aud === "string" ? slug(aud) : "";
  return `${product ? `${product}_` : ""}lic_${crypto.randomUUID()}`;
};

/** Replaces `jti` with a new licence ID. Returns null when the text is not a JSON object. */
export const regenerateJti = (json: string): string | null =>
  updatePayloadField(json, (draft) => {
    draft.jti = newJti(draft.aud);
  });

/**
 * Sets `exp` to `now + days` (and `iat` to `now` when it is missing).
 * Returns null when the text is not a JSON object.
 */
export const applyExpiryPreset = (json: string, days: number, now = new Date()): string | null =>
  updatePayloadField(json, (draft) => {
    const nowSeconds = toEpochSeconds(now);
    if (typeof draft.iat !== "number") draft.iat = nowSeconds;
    draft.exp = nowSeconds + Math.round(days * DAY_SECONDS);
  });
