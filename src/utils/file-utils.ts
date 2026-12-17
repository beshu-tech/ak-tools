import JSZip from "jszip";
import { validateActivationKeyFormat } from "./activationKey";

const triggerBlobDownload = (blob: Blob, filename: string) => {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;

  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.URL.revokeObjectURL(url);
};

export const exportKeyPairToZip = async (keyPair: {
  name: string;
  publicKey: string;
  privateKey: string;
}) => {
  const zip = new JSZip();

  // Add files to zip with fixed names
  zip.file("public_key.pem", keyPair.publicKey.trim());
  zip.file("private_key.pem", keyPair.privateKey.trim());

  const content = await zip.generateAsync({ type: "blob" });
  triggerBlobDownload(content, `${keyPair.name}.zip`);
};

export const importKeyPairFromZip = async (
  file: File,
): Promise<{ name: string; publicKey: string; privateKey: string }> => {
  const zip = new JSZip();
  const contents = await zip.loadAsync(file);

  // Get name from zip filename (remove .zip extension)
  const name = file.name.replace(/\.zip$/, "");

  // Look for fixed filenames
  const publicKeyFile = contents.files["public_key.pem"];
  const privateKeyFile = contents.files["private_key.pem"];

  if (!publicKeyFile || !privateKeyFile) {
    throw new Error("Invalid zip file format. Expected public_key.pem and private_key.pem files.");
  }

  const publicKey = await publicKeyFile.async("string");
  const privateKey = await privateKeyFile.async("string");

  return { name, publicKey, privateKey };
};

export interface ExportedTemplate {
  name: string;
  description?: string;
  activationKey: string;
}

export interface TemplatesExportBundle {
  version: 1;
  exportedAt: string;
  templates: ExportedTemplate[];
}

const sanitizeFilename = (name: string): string =>
  name
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, "-") || "template";

const toExportedTemplate = (t: ExportedTemplate): ExportedTemplate => ({
  name: t.name.trim(),
  ...(t.description?.trim() ? { description: t.description.trim() } : {}),
  activationKey: t.activationKey.trim(),
});

/** Downloads one or more templates as a versioned JSON file. */
export const exportTemplatesToJson = (
  templates: ExportedTemplate[],
  filename = "ak-templates.json",
) => {
  const bundle: TemplatesExportBundle = {
    version: 1,
    exportedAt: new Date().toISOString(),
    templates: templates.map(toExportedTemplate),
  };
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
  triggerBlobDownload(blob, filename);
};

/** Downloads a single template as `<name>.ak-template.json`. */
export const exportTemplateToJson = (template: ExportedTemplate) => {
  exportTemplatesToJson([template], `${sanitizeFilename(template.name)}.ak-template.json`);
};

const parseTemplateEntry = (entry: unknown, index: number): ExportedTemplate => {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    throw new Error(`Invalid template at index ${index}: expected an object.`);
  }
  const obj = entry as Record<string, unknown>;
  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  if (!name) {
    throw new Error(`Template at index ${index} is missing a valid "name".`);
  }
  const activationKey = typeof obj.activationKey === "string" ? obj.activationKey.trim() : "";
  const validation = validateActivationKeyFormat(activationKey);
  if (!validation.isValid) {
    throw new Error(`Template "${name}" has an invalid activation key: ${validation.message}.`);
  }
  const description =
    typeof obj.description === "string" && obj.description.trim()
      ? obj.description.trim()
      : undefined;

  return { name, ...(description ? { description } : {}), activationKey };
};

/**
 * Parses and validates templates from a JSON file.
 * Accepts `{ version, templates: [...] }`, a JSON array of templates, or a single template object.
 */
export const importTemplatesFromJson = async (file: File): Promise<ExportedTemplate[]> => {
  const text = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Invalid JSON file. Expected a valid templates JSON export.");
  }

  let rawList: unknown[];
  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.templates)) {
      rawList = obj.templates;
    } else if ("name" in obj || "activationKey" in obj) {
      rawList = [obj];
    } else {
      throw new Error('Invalid templates JSON format. Expected a "templates" array.');
    }
  } else {
    throw new Error('Invalid templates JSON format. Expected a "templates" array.');
  }

  if (rawList.length === 0) {
    throw new Error("The selected file contains no templates.");
  }

  return rawList.map((entry, idx) => parseTemplateEntry(entry, idx));
};
