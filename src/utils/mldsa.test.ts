import nodeCrypto from "node:crypto";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { describe, expect, it } from "vite-plus/test";
import { ML_DSA_ALGORITHMS, type MlDsaAlgorithm } from "../types/activationKey";
import { makeKeyPair } from "../test/fixtures";
import {
  detectKeyPairAlgorithm,
  extractPublicKeyFromPrivate,
  generateKeyPair,
  getJwtMetadata,
  getPayloadJson,
  signJWT,
  validateActivationKeyFormat,
  validateJWTSignature,
  verifyKeyPairMatch,
} from "./activationKey";
import {
  base64UrlToBytes,
  bytesToBase64Url,
  decodeMlDsaPkcs8Pem,
  decodeMlDsaSpkiPem,
  detectKeyAlgorithm,
  encodeMlDsaPkcs8Pem,
  encodeMlDsaSpkiPem,
} from "./mldsa";

const NODE_ALG: Record<MlDsaAlgorithm, "ml-dsa-44" | "ml-dsa-65" | "ml-dsa-87"> = {
  "ML-DSA-44": "ml-dsa-44",
  "ML-DSA-65": "ml-dsa-65",
  "ML-DSA-87": "ml-dsa-87",
};

const NOBLE_SIGNER = {
  "ML-DSA-44": ml_dsa44,
  "ML-DSA-65": ml_dsa65,
  "ML-DSA-87": ml_dsa87,
};

const OID_BYTES: Record<MlDsaAlgorithm, Uint8Array> = {
  "ML-DSA-44": Uint8Array.of(0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x03, 0x11),
  "ML-DSA-65": Uint8Array.of(0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x03, 0x12),
  "ML-DSA-87": Uint8Array.of(0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x03, 0x13),
};

const derLen = (n: number): Uint8Array => {
  if (n < 0x80) return Uint8Array.of(n);
  const out: number[] = [];
  for (let v = n; v > 0; v >>>= 8) out.unshift(v & 0xff);
  return Uint8Array.of(0x80 | out.length, ...out);
};

const derTlv = (tag: number, content: Uint8Array): Uint8Array => {
  const len = derLen(content.length);
  const res = new Uint8Array(1 + len.length + content.length);
  res[0] = tag;
  res.set(len, 1);
  res.set(content, 1 + len.length);
  return res;
};

const joinBytes = (...parts: Uint8Array[]): Uint8Array => {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
};

const toPkcs8Pem = (algorithm: MlDsaAlgorithm, innerPrivateKeyDer: Uint8Array): string => {
  const version = derTlv(0x02, Uint8Array.of(0x00));
  const algId = derTlv(0x30, derTlv(0x06, OID_BYTES[algorithm]));
  const pk = derTlv(0x04, innerPrivateKeyDer);
  const der = derTlv(0x30, joinBytes(version, algId, pk));
  const b64 = Buffer.from(der).toString("base64");
  const lines = b64.match(/.{1,64}/g)?.join("\n") ?? b64;
  return `-----BEGIN PRIVATE KEY-----\n${lines}\n-----END PRIVATE KEY-----`;
};

describe("ML-DSA key generation, RFC 9881 PEM & RFC 9964 JWT", () => {
  it.each(ML_DSA_ALGORITHMS)(
    "%s: generates valid PEMs, detects algorithm, signs and verifies JWTs",
    async (alg) => {
      const pair = await generateKeyPair(alg);
      expect(pair.name).toBe(`Generated ${alg} Key Pair`);
      expect(pair.publicKey).toContain("-----BEGIN PUBLIC KEY-----");
      expect(pair.privateKey).toContain("-----BEGIN PRIVATE KEY-----");
      expect(detectKeyAlgorithm(pair.publicKey)).toBe(alg);
      expect(detectKeyAlgorithm(pair.privateKey)).toBe(alg);
      expect(detectKeyPairAlgorithm(pair)).toBe(alg);

      // Extracting public key from private key reproduces exact SPKI PEM.
      expect(await extractPublicKeyFromPrivate(pair.privateKey)).toBe(pair.publicKey);

      const exp = new Date(Date.now() + 3600_000);
      const token = await signJWT(
        { sub: "acme", license: { edition: "enterprise" } },
        alg,
        pair,
        exp,
      );

      const format = validateActivationKeyFormat(token);
      expect(format.isValid).toBe(true);
      expect(getJwtMetadata(token)?.algorithm).toBe(alg);
      expect(JSON.parse(getPayloadJson(token))).toMatchObject({
        sub: "acme",
        license: { edition: "enterprise" },
      });

      expect(await validateJWTSignature(token, pair)).toEqual({
        isValid: true,
        error: null,
        errors: undefined,
      });
    },
  );

  it("detects ES512 from WebCrypto SPKI and PKCS#8 PEMs", async () => {
    const es = await makeKeyPair("ES key");
    expect(detectKeyAlgorithm(es.publicKey)).toBe("ES512");
    expect(detectKeyAlgorithm(es.privateKey)).toBe("ES512");
    expect(detectKeyPairAlgorithm(es)).toBe("ES512");
  });

  it("rejects tampered payloads, tampered signatures, wrong keys, and algorithm mismatches", async () => {
    const key65 = await generateKeyPair("ML-DSA-65");
    const other65 = await generateKeyPair("ML-DSA-65");
    const key44 = await generateKeyPair("ML-DSA-44");
    const esKey = await makeKeyPair("ES512");
    const exp = new Date(Date.now() + 3600_000);

    const token65 = await signJWT({ sub: "ok" }, "ML-DSA-65", key65, exp);
    const [h, p, s] = token65.split(".");

    // Tampered payload
    const forgedPayload = bytesToBase64Url(
      new TextEncoder().encode(JSON.stringify({ sub: "bad" })),
    );
    const tamperedPayload = await validateJWTSignature(`${h}.${forgedPayload}.${s}`, key65);
    expect(tamperedPayload.isValid).toBe(false);
    expect(tamperedPayload.errors?.signature).toBe(true);

    // Tampered signature (flip one byte)
    const sigBytes = base64UrlToBytes(s);
    sigBytes[0] ^= 0xff;
    const tamperedSig = await validateJWTSignature(
      `${h}.${p}.${bytesToBase64Url(sigBytes)}`,
      key65,
    );
    expect(tamperedSig.isValid).toBe(false);
    expect(tamperedSig.errors?.signature).toBe(true);

    // Non-canonical trailing base64url bits on ML-DSA-44 signature (2420 % 3 !== 0)
    const token44 = await signJWT({ sub: "ok" }, "ML-DSA-44", key44, exp);
    const [h44, p44, s44] = token44.split(".");
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const lastIdx = alphabet.indexOf(s44[s44.length - 1]);
    const malleatedChar = alphabet[lastIdx ^ 1];
    const malleated = await validateJWTSignature(
      `${h44}.${p44}.${s44.slice(0, -1)}${malleatedChar}`,
      key44,
    );
    expect(malleated.isValid).toBe(false);
    expect(malleated.error).toMatch(/Non-canonical/);

    // Rejects unsupported crit header and non-numeric exp
    const critHeader = bytesToBase64Url(
      new TextEncoder().encode(JSON.stringify({ alg: "ML-DSA-44", crit: ["x"] })),
    );
    const critCheck = await validateJWTSignature(`${critHeader}.${p44}.${s44}`, key44);
    expect(critCheck.isValid).toBe(false);
    expect(critCheck.error).toMatch(/crit/);

    const strExpToken = await signJWT(
      { sub: "bad-exp", exp: "9999999999" as unknown as number },
      "ML-DSA-44",
      key44,
    );
    const strExpCheck = await validateJWTSignature(strExpToken, key44);
    expect(strExpCheck.isValid).toBe(false);
    expect(strExpCheck.error).toMatch(/"exp" claim must be a number/);

    // Corrupted `tr` inside an expandedKey-only Form B PKCS#8 fails verifyKeyPairMatch
    const seed = new Uint8Array(32).fill(9);
    const { secretKey, publicKey } = NOBLE_SIGNER["ML-DSA-65"].keygen(seed);
    const pubPem = encodeMlDsaSpkiPem("ML-DSA-65", publicKey);
    const brokenExpanded = new Uint8Array(secretKey);
    brokenExpanded[64] ^= 0xff; // `tr` starts at byte 64 (after rho[32] + K[32])
    const brokenFormB = toPkcs8Pem("ML-DSA-65", derTlv(0x04, brokenExpanded));
    expect(await verifyKeyPairMatch(pubPem, brokenFormB)).toBe(false);

    // Wrong key of same algorithm
    const wrongKey = await validateJWTSignature(token65, other65);
    expect(wrongKey.isValid).toBe(false);
    expect(wrongKey.errors?.signature).toBe(true);

    // Wrong ML-DSA variant
    const wrongVariant = await validateJWTSignature(token65, key44);
    expect(wrongVariant.isValid).toBe(false);
    expect(wrongVariant.error).toMatch(/does not match/);

    // ES512 key against ML-DSA-65 token
    const esAgainstPq = await validateJWTSignature(token65, esKey);
    expect(esAgainstPq.isValid).toBe(false);
    expect(esAgainstPq.error).toMatch(/ES512.*ML-DSA-65/);

    // ML-DSA-65 key against ES512 token
    const esToken = await signJWT({ sub: "ok" }, "ES512", esKey, exp);
    const pqAgainstEs = await validateJWTSignature(esToken, key65);
    expect(pqAgainstEs.isValid).toBe(false);
    expect(pqAgainstEs.error).toMatch(/ML-DSA-65.*ES512/);
  });

  it("distinguishes expired ML-DSA tokens from signature failures", async () => {
    const key = await generateKeyPair("ML-DSA-65");
    const expiredToken = await signJWT(
      { sub: "old" },
      "ML-DSA-65",
      key,
      new Date(Date.now() - 3600_000),
    );
    const res = await validateJWTSignature(expiredToken, key);
    expect(res.isValid).toBe(false);
    expect(res.errors?.expired).toBe(true);
    expect(res.errors?.signature).toBe(false);
  });

  it("rejects ML-DSA tokens with nbf in the future", async () => {
    const key = await generateKeyPair("ML-DSA-44");
    const futureNbf = Math.floor(Date.now() / 1000) + 3600;
    const token = await signJWT({ sub: "future", nbf: futureNbf }, "ML-DSA-44", key);
    const res = await validateJWTSignature(token, key);
    expect(res.isValid).toBe(false);
    expect(res.error).toMatch(/nbf/i);
  });

  it("accepts all three RFC 9881 PKCS#8 private key forms and rejects inconsistent composite keys", async () => {
    const seed = new Uint8Array(32).fill(7);
    const { secretKey, publicKey } = NOBLE_SIGNER["ML-DSA-65"].keygen(seed);
    const pubPem = encodeMlDsaSpkiPem("ML-DSA-65", publicKey);

    // Form A: seed-only (0x80)
    const formA = encodeMlDsaPkcs8Pem("ML-DSA-65", seed);
    expect(decodeMlDsaPkcs8Pem(formA).secretKey).toEqual(secretKey);

    // Form B: expandedKey-only (0x04)
    const formB = toPkcs8Pem("ML-DSA-65", derTlv(0x04, secretKey));
    const decodedB = decodeMlDsaPkcs8Pem(formB);
    expect(decodedB.algorithm).toBe("ML-DSA-65");
    expect(decodedB.secretKey).toEqual(secretKey);
    expect(await extractPublicKeyFromPrivate(formB)).toBe(pubPem);

    // Form C: both (0x30 SEQUENCE { seed, expandedKey })
    const formC = toPkcs8Pem(
      "ML-DSA-65",
      derTlv(0x30, joinBytes(derTlv(0x04, seed), derTlv(0x04, secretKey))),
    );
    expect(decodeMlDsaPkcs8Pem(formC).secretKey).toEqual(secretKey);

    // Form C with mismatched expandedKey fails closed
    const badExpanded = new Uint8Array(secretKey);
    badExpanded[0] ^= 0xff;
    const inconsistentFormC = toPkcs8Pem(
      "ML-DSA-65",
      derTlv(0x30, joinBytes(derTlv(0x04, seed), derTlv(0x04, badExpanded))),
    );
    expect(() => decodeMlDsaPkcs8Pem(inconsistentFormC)).toThrow(/does not match/);
  });

  it("rejects malformed SPKI and PKCS#8 DER structures", () => {
    expect(() => decodeMlDsaSpkiPem("not a pem")).toThrow();
    expect(() =>
      decodeMlDsaSpkiPem("-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----"),
    ).toThrow();
    expect(() => decodeMlDsaPkcs8Pem("not a pem")).toThrow();
    expect(() =>
      decodeMlDsaPkcs8Pem("-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----"),
    ).toThrow();
  });

  it.each(ML_DSA_ALGORITHMS)(
    "%s: interoperates byte-for-byte with Node.js native OpenSSL crypto (RFC 9881 + RFC 9964)",
    async (alg) => {
      // 1. Key generated by @noble/post-quantum imports into Node crypto and JWT verifies natively.
      const pair = await generateKeyPair(alg);
      const nodePub = nodeCrypto.createPublicKey(pair.publicKey);
      const nodePriv = nodeCrypto.createPrivateKey(pair.privateKey);
      expect(nodePub.asymmetricKeyType).toBe(NODE_ALG[alg]);
      expect(nodePriv.asymmetricKeyType).toBe(NODE_ALG[alg]);

      const token = await signJWT(
        { sub: "interop", edition: "enterprise" },
        alg,
        pair,
        new Date(Date.now() + 3600_000),
      );
      const [h, p, s] = token.split(".");
      const nativeVerified = nodeCrypto.verify(
        null,
        Buffer.from(`${h}.${p}`, "ascii"),
        nodePub,
        Buffer.from(base64UrlToBytes(s)),
      );
      expect(nativeVerified).toBe(true);

      // 2. Key generated and signed natively by Node crypto verifies in our app.
      const nativePair = nodeCrypto.generateKeyPairSync(NODE_ALG[alg]);
      const importedPair = {
        id: "node-native",
        name: "Native Node Key",
        publicKey: nativePair.publicKey.export({ type: "spki", format: "pem" }).toString(),
        privateKey: nativePair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
        createdAt: new Date().toISOString(),
      };
      expect(detectKeyPairAlgorithm(importedPair)).toBe(alg);

      const headerB64 = bytesToBase64Url(new TextEncoder().encode(JSON.stringify({ alg })));
      const payloadB64 = bytesToBase64Url(
        new TextEncoder().encode(
          JSON.stringify({ sub: "from-node", exp: Math.floor(Date.now() / 1000) + 3600 }),
        ),
      );
      const nativeSig = nodeCrypto.sign(
        null,
        Buffer.from(`${headerB64}.${payloadB64}`, "ascii"),
        nativePair.privateKey,
      );
      const nativeToken = `${headerB64}.${payloadB64}.${bytesToBase64Url(nativeSig)}`;
      expect(await validateJWTSignature(nativeToken, importedPair)).toEqual({
        isValid: true,
        error: null,
        errors: undefined,
      });
    },
  );
});
