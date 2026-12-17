# Activation Key Tools

Browser-only tool for creating, decoding, editing, signing, and verifying JWT activation keys for ReadonlyREST, Anaphora, and other Authfish-powered Beshu products.

## Features

- **Fresh signing key creation**: Generate ES512 (ECDSA P-521) and post-quantum ML-DSA (`ML-DSA-44`, `ML-DSA-65`, `ML-DSA-87`) key pairs locally in the browser using WebCrypto and `@noble/post-quantum`.
- **Standard PEM formats**: Stores, imports, and exports standard SPKI (`PUBLIC KEY`) and PKCS#8 (`PRIVATE KEY`) PEMs (RFC 9881 seed-only on generation; accepts seed, expanded-key, and composite forms on import).
- **Activation key JWT editor**: Create fresh activation keys from scratch, paste existing tokens, or start from reusable templates; edit JSON claims and dates; sign and verify ES512 and RFC 9964 ML-DSA JWTs offline.
- **Privacy**: Key generation, signing, verification, and editing run completely client-side. Keys and templates stay in `localStorage`.

## Development

```bash
npm ci
npm run dev
```

## Verification

```bash
npm run check
npm run test:coverage
npm run build
npm run test:build
```

## License

2024 - All rights reserved.
