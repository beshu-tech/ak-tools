import * as jose from "jose";
import { describe, expect, it } from "vite-plus/test";
import {
  buildTemplateJwt,
  buildTemplatePayload,
  createDefaultTemplateFields,
  parseClaimValue,
  parseJwtToTemplateFields,
  validateTemplateFields,
} from "./templateBuilder";
import {
  generateKeyPair,
  validateActivationKeyFormat,
  validateJWTSignature,
} from "./activationKey";

describe("parseClaimValue", () => {
  it("parses booleans, null, numbers, JSON objects/arrays and plain strings", () => {
    expect(parseClaimValue("true")).toEqual({ value: true, type: "boolean" });
    expect(parseClaimValue("false")).toEqual({ value: false, type: "boolean" });
    expect(parseClaimValue("null")).toEqual({ value: null, type: "null" });
    expect(parseClaimValue("42")).toEqual({ value: 42, type: "number" });
    expect(parseClaimValue("-3.5")).toEqual({ value: -3.5, type: "number" });
    expect(parseClaimValue('["sso","audit"]')).toEqual({
      value: ["sso", "audit"],
      type: "json",
    });
    expect(parseClaimValue('{"nodes":5}')).toEqual({ value: { nodes: 5 }, type: "json" });
    expect(parseClaimValue("{bad json")).toEqual({ value: "{bad json", type: "string" });
    expect(parseClaimValue("hello")).toEqual({ value: "hello", type: "string" });
  });
});

describe("buildTemplatePayload & parseJwtToTemplateFields", () => {
  const fixedNow = new Date("2026-06-15T12:00:00Z");

  it("builds an expired template payload by default with product, edition and custom claims", () => {
    const fields = {
      ...createDefaultTemplateFields(),
      productName: "ReadonlyREST",
      edition: "ent",
      editionName: "Enterprise",
      isTrial: true,
      clusterUuid: "cluster-123",
      customClaims: [
        { id: "1", key: "max_nodes", value: "10" },
        { id: "2", key: "features", value: '["sso","ldap"]' },
        { id: "3", key: "__proto__", value: "ignored" },
      ],
    };

    const payload = buildTemplatePayload(fields, { now: fixedNow, jti: "ror_test" });
    expect(payload).toMatchObject({
      iss: "https://api.beshu.tech",
      aud: "ReadonlyREST",
      sub: "customer-id",
      jti: "ror_test",
      license: {
        edition: "ent",
        edition_name: "Enterprise",
        cluster_uuid: "cluster-123",
        isTrial: true,
      },
      max_nodes: 10,
      features: ["sso", "ldap"],
    });
    expect(payload.exp).toBeLessThan(Math.floor(fixedNow.getTime() / 1000));
    expect(payload.iat).toBeLessThan(payload.exp as number);
    expect(Object.prototype.hasOwnProperty.call(payload, "__proto__")).toBe(false);
  });

  it("builds an active payload when keepExpired is false", () => {
    const fields = {
      ...createDefaultTemplateFields(),
      keepExpired: false,
      validDays: 90,
    };
    const payload = buildTemplatePayload(fields, { now: fixedNow });
    expect((payload.exp as number) - (payload.iat as number)).toBe(90 * 86_400);
  });

  it("validates required fields and forbidden claim names", () => {
    const base = createDefaultTemplateFields();
    expect(validateTemplateFields(base)).toBeNull();
    expect(validateTemplateFields({ ...base, productName: "   " })).toMatch(/Product name/);
    expect(validateTemplateFields({ ...base, edition: "" })).toMatch(/Edition/);
    expect(validateTemplateFields({ ...base, keepExpired: false, validDays: 0 })).toMatch(
      /at least 1 day/,
    );
    expect(
      validateTemplateFields({
        ...base,
        customClaims: [{ id: "1", key: "constructor", value: "x" }],
      }),
    ).toMatch(/Invalid claim name/);
    expect(
      validateTemplateFields({
        ...base,
        customClaims: [{ id: "1", key: "exp", value: "99999999999" }],
      }),
    ).toMatch(/managed by the form/);
  });

  it("preserves nested licensor/licensee claims, jti, and dates when basePayload is passed", () => {
    const basePayload = {
      iss: "https://api.beshu.tech",
      aud: ["Anaphora", "Anaphora-CLI"],
      sub: "111",
      iat: 1_700_000_000,
      exp: 1_800_000_000,
      jti: "keep-me-jti",
      licensor: { name: "Anaphora", contact: ["a@b.com"], issuer: "a@b.com" },
      licensee: {
        name: "Acme",
        buying_for: "SubOrg",
        billing_email: "b@acme.com",
        alt_emails: ["c@acme.com"],
        address: ["1 Main St"],
      },
      license: { edition: "free", edition_name: "Free", cluster_uuid: "*", isTrial: false },
    };
    const fields = {
      ...createDefaultTemplateFields(),
      productName: "Anaphora",
      edition: "pro",
      editionName: "Pro",
      licensorName: "Anaphora",
      licensorIssuer: "a@b.com",
      licenseeName: "Acme",
      licenseeEmail: "b@acme.com",
      subject: "111",
    };

    const rebuilt = buildTemplatePayload(fields, { basePayload, preserveDates: true });
    expect(rebuilt).toMatchObject({
      aud: ["Anaphora", "Anaphora-CLI"],
      iat: 1_700_000_000,
      exp: 1_800_000_000,
      jti: "keep-me-jti",
      licensor: { name: "Anaphora", contact: ["a@b.com"], issuer: "a@b.com" },
      licensee: {
        name: "Acme",
        buying_for: "SubOrg",
        billing_email: "b@acme.com",
        alt_emails: ["c@acme.com"],
        address: ["1 Main St"],
      },
      license: { edition: "pro", edition_name: "Pro", cluster_uuid: "*", isTrial: false },
    });
  });

  it("builds an unsigned draft JWT when no signing key is given and round-trips through parser", async () => {
    const fields = {
      ...createDefaultTemplateFields(),
      productName: "MyCustomApp",
      customClaims: [{ id: "1", key: "tier", value: "gold" }],
    };

    const jwt = await buildTemplateJwt(fields, { algorithm: "ML-DSA-65", now: fixedNow });
    expect(validateActivationKeyFormat(jwt).isValid).toBe(true);
    expect(jose.decodeProtectedHeader(jwt).alg).toBe("ML-DSA-65");

    const parsed = parseJwtToTemplateFields(jwt, fixedNow);
    expect(parsed?.algorithm).toBe("ML-DSA-65");
    expect(parsed?.fields.productName).toBe("MyCustomApp");
    expect(parsed?.fields.keepExpired).toBe(true);
    expect(parsed?.fields.customClaims).toEqual([
      expect.objectContaining({ key: "tier", value: "gold" }),
    ]);
  });

  it("signs the built template JWT for real when a signing key pair is provided", async () => {
    const pqKey = await generateKeyPair("ML-DSA-65");
    const fields = {
      ...createDefaultTemplateFields(),
      productName: "ReadonlyREST",
      keepExpired: false,
      validDays: 30,
    };

    const jwt = await buildTemplateJwt(fields, { keyPair: pqKey });
    expect(jose.decodeProtectedHeader(jwt).alg).toBe("ML-DSA-65");
    expect(await validateJWTSignature(jwt, pqKey)).toEqual({
      isValid: true,
      error: null,
      errors: undefined,
    });
  });
});
