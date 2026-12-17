import JSZip from "jszip";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { fakeToken } from "../test/fixtures";
import {
  exportAllKeyPairsToZip,
  exportKeyPairToZip,
  exportTemplatesToJson,
  exportTemplateToJson,
  importKeyBundleFromZip,
  importKeyPairFromZip,
  importTemplatesFromJson,
} from "./file-utils";

const pair = { name: "my-key", publicKey: "  PUBLIC\n", privateKey: "\nPRIVATE  " };

async function zipFile(files: Record<string, string>, name: string) {
  const zip = new JSZip();
  for (const [path, body] of Object.entries(files)) zip.file(path, body);
  const blob = await zip.generateAsync({ type: "blob" });
  return new File([blob], name);
}

describe("exportKeyPairToZip", () => {
  afterEach(() => vi.restoreAllMocks());

  it("downloads <name>.zip with trimmed fixed-name PEM files", async () => {
    let captured: Blob | undefined;
    const createObjectURL = vi.fn((b: Blob) => ((captured = b), "blob:fake"));
    const revokeObjectURL = vi.fn();
    Object.assign(window.URL, { createObjectURL, revokeObjectURL });
    let download = "";
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      download = this.download;
    });

    await exportKeyPairToZip(pair);

    expect(click).toHaveBeenCalledOnce();
    expect(download).toBe("my-key.zip");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:fake");
    expect(document.querySelector("a[download]")).toBeNull(); // link cleaned up

    const zip = await JSZip.loadAsync(await captured!.arrayBuffer());
    expect(Object.keys(zip.files).sort()).toEqual(["private_key.pem", "public_key.pem"]);
    expect(await zip.file("public_key.pem")!.async("string")).toBe("PUBLIC");
    expect(await zip.file("private_key.pem")!.async("string")).toBe("PRIVATE");
  });
});

describe("importKeyPairFromZip", () => {
  it("reads both PEMs and names the pair after the zip file", async () => {
    const file = await zipFile(
      { "public_key.pem": "PUB", "private_key.pem": "PRIV" },
      "prod key.zip",
    );
    expect(await importKeyPairFromZip(file)).toEqual({
      name: "prod key",
      publicKey: "PUB",
      privateKey: "PRIV",
    });
  });

  it.each([[{ "public_key.pem": "PUB" }], [{ "private_key.pem": "PRIV" }], [{ "other.txt": "x" }]])(
    "rejects a zip missing expected files: %j",
    async (files) => {
      await expect(importKeyPairFromZip(await zipFile(files, "k.zip"))).rejects.toThrow(
        /Expected public_key.pem and private_key.pem/,
      );
    },
  );

  it("rejects a non-zip file", async () => {
    await expect(importKeyPairFromZip(new File(["not a zip"], "k.zip"))).rejects.toThrow();
  });

  it("round-trips with export", async () => {
    let captured: Blob | undefined;
    Object.assign(window.URL, {
      createObjectURL: (b: Blob) => ((captured = b), "blob:x"),
      revokeObjectURL: () => {},
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await exportKeyPairToZip({ name: "rt", publicKey: "A", privateKey: "B" });
    const back = await importKeyPairFromZip(new File([captured!], "rt.zip"));
    expect(back).toEqual({ name: "rt", publicKey: "A", privateKey: "B" });
  });

  it("exports and re-imports a multi-key bundle including verify-only keys", async () => {
    let captured: Blob | undefined;
    let download = "";
    Object.assign(window.URL, {
      createObjectURL: (b: Blob) => ((captured = b), "blob:keys"),
      revokeObjectURL: () => {},
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      download = this.download;
    });

    await exportAllKeyPairsToZip([
      { name: "Prod PQ", publicKey: "PUB1", privateKey: "PRIV1" },
      { name: "Support Verify", publicKey: "PUB2", privateKey: "" },
    ]);
    expect(download).toBe("ak-keys.zip");

    const imported = await importKeyBundleFromZip(new File([captured!], "ak-keys.zip"));
    expect(imported).toEqual([
      { name: "Prod-PQ", publicKey: "PUB1", privateKey: "PRIV1" },
      { name: "Support-Verify", publicKey: "PUB2", privateKey: "" },
    ]);
  });
});

describe("template JSON export / import", () => {
  const validJwt = fakeToken({ alg: "ML-DSA-65", typ: "JWT" }, { aud: "Anaphora", sub: "1" });
  const otherJwt = fakeToken({ alg: "ES512", typ: "JWT" }, { aud: "ReadonlyREST", sub: "2" });

  afterEach(() => vi.restoreAllMocks());

  const captureDownload = () => {
    let captured: Blob | undefined;
    let filename = "";
    Object.assign(window.URL, {
      createObjectURL: vi.fn((b: Blob) => ((captured = b), "blob:tpl")),
      revokeObjectURL: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      filename = this.download;
    });
    return { getBlob: () => captured!, getFilename: () => filename };
  };

  it("exports a single template and round-trips through importTemplatesFromJson", async () => {
    const dl = captureDownload();
    exportTemplateToJson({
      name: "  ROR Enterprise  ",
      description: "  Main template  ",
      activationKey: ` ${validJwt}\n`,
    });

    expect(dl.getFilename()).toBe("ROR-Enterprise.ak-template.json");
    const parsed = JSON.parse(await dl.getBlob().text());
    expect(parsed.version).toBe(1);
    expect(parsed.templates).toEqual([
      { name: "ROR Enterprise", description: "Main template", activationKey: validJwt },
    ]);

    const back = await importTemplatesFromJson(new File([dl.getBlob()], dl.getFilename()));
    expect(back).toEqual(parsed.templates);
  });

  it("exports multiple templates as ak-templates.json", async () => {
    const dl = captureDownload();
    exportTemplatesToJson([
      { name: "One", activationKey: validJwt },
      { name: "Two", description: "desc", activationKey: otherJwt },
    ]);
    expect(dl.getFilename()).toBe("ak-templates.json");
    const back = await importTemplatesFromJson(new File([dl.getBlob()], dl.getFilename()));
    expect(back).toEqual([
      { name: "One", activationKey: validJwt },
      { name: "Two", description: "desc", activationKey: otherJwt },
    ]);
  });

  it("accepts a plain array or single template JSON object", async () => {
    const arrFile = new File(
      [JSON.stringify([{ name: "Arr", activationKey: validJwt }])],
      "a.json",
    );
    expect(await importTemplatesFromJson(arrFile)).toEqual([
      { name: "Arr", activationKey: validJwt },
    ]);

    const objFile = new File([JSON.stringify({ name: "Obj", activationKey: validJwt })], "o.json");
    expect(await importTemplatesFromJson(objFile)).toEqual([
      { name: "Obj", activationKey: validJwt },
    ]);
  });

  it("rejects malformed JSON, empty lists, missing names, and invalid activation keys", async () => {
    await expect(importTemplatesFromJson(new File(["{not json"], "bad.json"))).rejects.toThrow(
      /Invalid JSON file/,
    );

    await expect(
      importTemplatesFromJson(new File([JSON.stringify({ templates: [] })], "empty.json")),
    ).rejects.toThrow(/no templates/);

    await expect(
      importTemplatesFromJson(new File([JSON.stringify({ other: 1 })], "wrong.json")),
    ).rejects.toThrow(/templates/);

    await expect(
      importTemplatesFromJson(
        new File([JSON.stringify([{ name: "", activationKey: validJwt }])], "noname.json"),
      ),
    ).rejects.toThrow(/missing a valid "name"/);

    await expect(
      importTemplatesFromJson(
        new File([JSON.stringify([{ name: "Bad", activationKey: "only.two" }])], "badjwt.json"),
      ),
    ).rejects.toThrow(/invalid activation key/i);

    await expect(
      importTemplatesFromJson(
        new File(
          [
            JSON.stringify([
              { name: "Dup", activationKey: validJwt },
              { name: "dup", activationKey: otherJwt },
            ]),
          ],
          "dup.json",
        ),
      ),
    ).rejects.toThrow(/Duplicate template name/);
  });

  it("sanitizes '..' key names when exporting a multi-key ZIP bundle", async () => {
    const dl = captureDownload();
    await exportAllKeyPairsToZip([{ name: "..", publicKey: "PUB", privateKey: "" }]);
    const zip = await JSZip.loadAsync(await dl.getBlob().arrayBuffer());
    const paths = Object.keys(zip.files);
    expect(paths).toContain("key/public_key.pem");
    expect(paths.some((p) => p.includes(".."))).toBe(false);
  });
});
