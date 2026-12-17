import { useId, useMemo, useState } from "react";
import { ChevronRight, Plus, Trash2 } from "lucide-react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import {
  ALGORITHM_INFO,
  SUPPORTED_ALGORITHMS,
  isVerifyOnlyKeyPair,
  type KeyPair,
  type SupportedAlgorithm,
} from "../../types/activationKey";
import { detectKeyPairAlgorithm } from "../../utils/activationKey";
import {
  EDITION_PRESETS,
  PRODUCT_PRESETS,
  buildTemplatePayload,
  editionLabelFor,
  parseClaimValue,
  type CustomClaimRow,
  type TemplateDraftFields,
} from "../../utils/templateBuilder";

export const UNSIGNED_KEY_VALUE = "__unsigned__";
const CUSTOM_EDITION_VALUE = "__custom__";

export interface TemplateBuilderProps {
  fields: TemplateDraftFields;
  onChange: (next: TemplateDraftFields) => void;
  keyPairs: KeyPair[];
  selectedKeyId: string;
  onSelectedKeyChange: (keyId: string) => void;
  algorithm: SupportedAlgorithm;
  onAlgorithmChange: (alg: SupportedAlgorithm) => void;
  /** Inline error message shown when builder validation fails. */
  error?: string | null;
  /** Original decoded payload when editing an existing template, for accurate preview. */
  basePayload?: Record<string, unknown>;
  /** True while original dates from `basePayload` should stay untouched. */
  preserveDates?: boolean;
}

export function TemplateBuilder({
  fields,
  onChange,
  keyPairs,
  selectedKeyId,
  onSelectedKeyChange,
  algorithm,
  onAlgorithmChange,
  error,
  basePayload,
  preserveDates,
}: TemplateBuilderProps) {
  const uid = useId();
  const [showOrgDetails, setShowOrgDetails] = useState(false);

  const ids = {
    productName: `${uid}-product`,
    edition: `${uid}-edition`,
    customEdition: `${uid}-custom-edition`,
    isTrial: `${uid}-trial`,
    clusterUuid: `${uid}-cluster`,
    subject: `${uid}-subject`,
    issuerUrl: `${uid}-iss`,
    licensorName: `${uid}-licensor-name`,
    licensorIssuer: `${uid}-licensor-issuer`,
    licenseeName: `${uid}-licensee-name`,
    licenseeEmail: `${uid}-licensee-email`,
    orgPanel: `${uid}-org-panel`,
    keepExpired: `${uid}-keep-expired`,
    validDays: `${uid}-valid-days`,
    signingKey: `${uid}-signing-key`,
    algorithm: `${uid}-algorithm`,
    error: `${uid}-error`,
  };

  const isPresetEdition = EDITION_PRESETS.some((p) => p.id === fields.edition);
  const selectEditionValue = isPresetEdition ? fields.edition : CUSTOM_EDITION_VALUE;

  const update = (patch: Partial<TemplateDraftFields>) => onChange({ ...fields, ...patch });

  const addCustomClaim = () => {
    const row: CustomClaimRow = { id: crypto.randomUUID(), key: "", value: "" };
    update({ customClaims: [...fields.customClaims, row] });
  };

  const updateCustomClaim = (id: string, patch: Partial<CustomClaimRow>) => {
    update({
      customClaims: fields.customClaims.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    });
  };

  const removeCustomClaim = (id: string) => {
    update({ customClaims: fields.customClaims.filter((row) => row.id !== id) });
  };

  const signingKeys = useMemo(
    () => keyPairs.filter((pair) => !isVerifyOnlyKeyPair(pair)),
    [keyPairs],
  );

  const previewJson = useMemo(() => {
    const payload = buildTemplatePayload(fields, {
      jti:
        basePayload && typeof basePayload.jti === "string"
          ? basePayload.jti
          : "<generated-on-save>",
      basePayload,
      preserveDates,
    });
    return JSON.stringify(payload, null, 2);
  }, [fields, basePayload, preserveDates]);

  const isUnsigned = selectedKeyId === UNSIGNED_KEY_VALUE;

  return (
    <div className="space-y-5">
      {/* Core product & licence claims */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor={ids.productName}>Product name (aud)</Label>
            <div className="flex items-center gap-1" role="group" aria-label="Product presets">
              {PRODUCT_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => update({ productName: preset })}
                  className={`rounded-sm border px-1.5 py-0.5 text-xs transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring ${
                    fields.productName === preset
                      ? "border-primary bg-primary/10 text-primary font-medium"
                      : "border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
          <Input
            id={ids.productName}
            value={fields.productName}
            onChange={(e) => update({ productName: e.target.value })}
            placeholder="e.g. ReadonlyREST, Anaphora, or custom product"
            required
            autoComplete="off"
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor={ids.edition}>Edition</Label>
          <div className="flex items-center gap-2">
            <Select
              value={selectEditionValue}
              onValueChange={(val) => {
                if (val === CUSTOM_EDITION_VALUE) {
                  update({ edition: "custom", editionName: "Custom" });
                } else {
                  update({ edition: val, editionName: editionLabelFor(val) });
                }
              }}
            >
              <SelectTrigger id={ids.edition} aria-label="Edition" className="flex-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EDITION_PRESETS.map((preset) => (
                  <SelectItem key={preset.id} value={preset.id}>
                    {preset.label} ({preset.id})
                  </SelectItem>
                ))}
                <SelectItem value={CUSTOM_EDITION_VALUE}>Custom…</SelectItem>
              </SelectContent>
            </Select>

            <label
              htmlFor={ids.isTrial}
              className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none"
            >
              <input
                id={ids.isTrial}
                type="checkbox"
                checked={fields.isTrial}
                onChange={(e) => update({ isTrial: e.target.checked })}
                className="h-4 w-4 rounded-sm border-input"
              />
              Trial
            </label>
          </div>
          {!isPresetEdition && (
            <Input
              id={ids.customEdition}
              aria-label="Custom edition identifier"
              value={fields.edition}
              onChange={(e) =>
                update({ edition: e.target.value, editionName: editionLabelFor(e.target.value) })
              }
              placeholder="Custom edition slug (e.g. oem)"
              autoComplete="off"
            />
          )}
        </div>

        <div className="space-y-2">
          <Label htmlFor={ids.clusterUuid}>Cluster UUID</Label>
          <Input
            id={ids.clusterUuid}
            value={fields.clusterUuid}
            onChange={(e) => update({ clusterUuid: e.target.value })}
            placeholder="* (any cluster)"
            autoComplete="off"
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor={ids.subject}>Subject / Customer ID (sub)</Label>
          <Input
            id={ids.subject}
            value={fields.subject}
            onChange={(e) => update({ subject: e.target.value })}
            placeholder="customer-id"
            autoComplete="off"
          />
        </div>
      </div>

      {/* Collapsible licensor & licensee details */}
      <div className="rounded-md border bg-muted/20 p-3">
        <button
          type="button"
          onClick={() => setShowOrgDetails((prev) => !prev)}
          aria-expanded={showOrgDetails}
          aria-controls={ids.orgPanel}
          className="flex min-h-7 items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
        >
          <ChevronRight
            aria-hidden="true"
            className={`h-3.5 w-3.5 transition-transform ${showOrgDetails ? "rotate-90" : ""}`}
          />
          Issuer, licensor &amp; licensee claims
        </button>

        {showOrgDetails && (
          <div id={ids.orgPanel} className="mt-3 grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={ids.issuerUrl} className="text-xs">
                Issuer URL (iss)
              </Label>
              <Input
                id={ids.issuerUrl}
                value={fields.issuerUrl}
                onChange={(e) => update({ issuerUrl: e.target.value })}
                placeholder="https://api.beshu.tech"
                autoComplete="off"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.licensorName} className="text-xs">
                Licensor name
              </Label>
              <Input
                id={ids.licensorName}
                value={fields.licensorName}
                onChange={(e) => update({ licensorName: e.target.value })}
                placeholder="Beshu Tech"
                autoComplete="off"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.licensorIssuer} className="text-xs">
                Licensor contact email
              </Label>
              <Input
                id={ids.licensorIssuer}
                value={fields.licensorIssuer}
                onChange={(e) => update({ licensorIssuer: e.target.value })}
                placeholder="support@readonlyrest.com"
                autoComplete="off"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.licenseeName} className="text-xs">
                Licensee name
              </Label>
              <Input
                id={ids.licenseeName}
                value={fields.licenseeName}
                onChange={(e) => update({ licenseeName: e.target.value })}
                placeholder="Customer Name"
                autoComplete="off"
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor={ids.licenseeEmail} className="text-xs">
                Licensee billing email (optional)
              </Label>
              <Input
                id={ids.licenseeEmail}
                value={fields.licenseeEmail}
                onChange={(e) => update({ licenseeEmail: e.target.value })}
                placeholder="billing@customer.com"
                autoComplete="off"
              />
            </div>
          </div>
        )}
      </div>

      {/* Custom claims */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-sm font-medium">Custom claims</p>
            <p className="text-xs text-muted-foreground">
              Add extra top-level JWT claims. Numbers, booleans, arrays, and JSON objects are typed
              automatically.
            </p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={addCustomClaim}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add claim
          </Button>
        </div>

        {fields.customClaims.length > 0 && (
          <div className="space-y-2">
            {fields.customClaims.map((row, idx) => {
              const keyId = `${uid}-claim-key-${row.id}`;
              const valId = `${uid}-claim-val-${row.id}`;
              const parsed = parseClaimValue(row.value);
              return (
                <div key={row.id} className="flex flex-wrap items-center gap-2">
                  <div className="min-w-[140px] flex-1">
                    <Label htmlFor={keyId} className="sr-only">
                      Claim {idx + 1} name
                    </Label>
                    <Input
                      id={keyId}
                      value={row.key}
                      onChange={(e) => updateCustomClaim(row.id, { key: e.target.value })}
                      placeholder="Claim name (e.g. max_nodes)"
                      autoComplete="off"
                    />
                  </div>
                  <div className="min-w-[180px] flex-[1.5]">
                    <Label htmlFor={valId} className="sr-only">
                      Claim {idx + 1} value
                    </Label>
                    <Input
                      id={valId}
                      value={row.value}
                      onChange={(e) => updateCustomClaim(row.id, { value: e.target.value })}
                      placeholder='Value (e.g. 10, true, ["sso"])'
                      autoComplete="off"
                    />
                  </div>
                  <span className="w-16 shrink-0 text-center rounded-sm bg-muted px-1.5 py-1 font-mono text-[11px] text-muted-foreground">
                    {parsed.type}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
                    aria-label={`Remove claim ${row.key.trim() || idx + 1}`}
                    onClick={() => removeCustomClaim(row.id)}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Expiry & signing */}
      <div className="grid gap-4 rounded-md border bg-muted/20 p-3 sm:grid-cols-2">
        <div className="space-y-2">
          <p className="text-xs font-medium text-foreground">Template expiry</p>
          <label
            htmlFor={ids.keepExpired}
            className="flex items-start gap-2 text-xs text-muted-foreground cursor-pointer"
          >
            <input
              id={ids.keepExpired}
              type="checkbox"
              checked={fields.keepExpired}
              onChange={(e) => update({ keepExpired: e.target.checked })}
              className="mt-0.5 h-4 w-4 rounded-sm border-input"
            />
            <span>
              Save as expired (24h ago) — recommended so a template cannot be shipped as an active
              licence
            </span>
          </label>
          {!fields.keepExpired && (
            <div className="flex items-center gap-2 pt-1">
              <Label htmlFor={ids.validDays} className="text-xs whitespace-nowrap">
                Valid for (days)
              </Label>
              <Input
                id={ids.validDays}
                type="number"
                min={1}
                value={fields.validDays}
                onChange={(e) => update({ validDays: Number(e.target.value) })}
                className="h-8 w-24"
              />
            </div>
          )}
        </div>

        <div className="space-y-2">
          <Label htmlFor={ids.signingKey} className="text-xs">
            Signing key
          </Label>
          <Select value={selectedKeyId} onValueChange={onSelectedKeyChange}>
            <SelectTrigger id={ids.signingKey} aria-label="Signing key" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={UNSIGNED_KEY_VALUE}>
                Unsigned draft (sign later in Editor)
              </SelectItem>
              {signingKeys.map((pair) => {
                const detected = detectKeyPairAlgorithm(pair);
                return (
                  <SelectItem key={pair.id} value={pair.id}>
                    {pair.name} ({detected ?? "Asymmetric"})
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>

          {isUnsigned && (
            <div className="space-y-1 pt-1">
              <Label htmlFor={ids.algorithm} className="text-xs text-muted-foreground">
                Target header algorithm
              </Label>
              <Select
                value={algorithm}
                onValueChange={(v) => onAlgorithmChange(v as SupportedAlgorithm)}
              >
                <SelectTrigger
                  id={ids.algorithm}
                  aria-label="Target header algorithm"
                  className="h-8"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SUPPORTED_ALGORITHMS.map((alg) => (
                    <SelectItem key={alg} value={alg}>
                      {ALGORITHM_INFO[alg].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
      </div>

      {error && (
        <p id={ids.error} role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      )}

      {/* Live JSON payload preview */}
      <div className="space-y-1.5">
        <p className="text-xs font-medium text-muted-foreground">Live JWT payload preview</p>
        <pre className="max-h-56 overflow-auto rounded-md border bg-muted/50 p-3 font-mono text-xs leading-relaxed">
          {previewJson}
        </pre>
      </div>
    </div>
  );
}
