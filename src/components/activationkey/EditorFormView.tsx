import { useId, type ChangeEvent } from "react";
import { AlertTriangle, CalendarClock, RefreshCw } from "lucide-react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { EDITION_PRESETS, PRODUCT_PRESETS, editionLabelFor } from "../../utils/templateBuilder";
import {
  applyExpiryPreset,
  getClaim,
  parsePayload,
  regenerateJti,
  setClaim,
  updatePayloadField,
} from "../../utils/payload";

const EXPIRY_PRESETS = [
  { label: "+30d", days: 30, description: "30 days" },
  { label: "+90d", days: 90, description: "90 days" },
  { label: "+1y", days: 365, description: "1 year" },
  { label: "+2y", days: 730, description: "2 years" },
] as const;

interface EditorFormViewProps {
  /** The editor JSON: the single source of truth, also for claims the form does not show. */
  value: string;
  onChange: (json: string) => void;
  onSwitchToJson: () => void;
  /** Shown with the invalid-JSON message when there is a signed key to go back to. */
  onRevert?: () => void;
}

const text = (value: unknown): string =>
  typeof value === "string"
    ? value
    : value === undefined || value === null
      ? ""
      : JSON.stringify(value);

const pillClass = (active: boolean) =>
  `rounded-sm border px-1.5 py-0.5 text-xs transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring ${
    active
      ? "border-primary bg-primary/10 text-primary font-medium"
      : "border-border text-muted-foreground hover:text-foreground"
  }`;

const fieldsetClass = "space-y-4 rounded-lg border p-4";
const legendClass = "px-1 text-xs font-medium text-muted-foreground";

/** Visual editor for the common claims. Every edit goes through the JSON, so no claim is lost. */
export function EditorFormView({ value, onChange, onSwitchToJson, onRevert }: EditorFormViewProps) {
  const uid = useId();
  const id = (name: string) => `${uid}-${name}`;
  const payload = parsePayload(value);

  if (!payload) {
    return (
      <div
        data-testid="form-invalid-json"
        className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive"
      >
        <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="space-y-3">
          <p>
            The payload is not a valid JSON object, so the form cannot show it. Fix it in the JSON
            view{onRevert ? ", or revert to the signed claims" : ""}.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={onSwitchToJson}>
              Open JSON view
            </Button>
            {onRevert && (
              <Button type="button" size="sm" variant="ghost" onClick={onRevert}>
                Revert
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const apply = (next: string | null) => {
    if (next !== null) onChange(next);
  };
  const set = (path: readonly string[], next: unknown) =>
    apply(updatePayloadField(value, (draft) => setClaim(draft, path, next)));
  // An empty text field removes its claim instead of writing "".
  const setText = (path: readonly string[]) => (e: ChangeEvent<HTMLInputElement>) =>
    set(path, e.target.value === "" ? undefined : e.target.value);

  const read = (path: readonly string[]) => text(getClaim(payload, path));
  const aud = read(["aud"]);
  const edition = read(["license", "edition"]);
  const isTrial = getClaim(payload, ["license", "isTrial"]) === true;

  const pickEdition = (editionId: string) =>
    apply(
      updatePayloadField(value, (draft) => {
        setClaim(draft, ["license", "edition"], editionId);
        setClaim(draft, ["license", "edition_name"], editionLabelFor(editionId));
      }),
    );

  return (
    <div className="space-y-4" data-testid="editor-form">
      <fieldset className={fieldsetClass}>
        <legend className={legendClass}>Product &amp; licence</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor={id("aud")}>Product (aud)</Label>
              <div className="flex items-center gap-1" role="group" aria-label="Product presets">
                {PRODUCT_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={aud === preset}
                    onClick={() => set(["aud"], preset)}
                    className={pillClass(aud === preset)}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
            <Input
              id={id("aud")}
              value={aud}
              onChange={setText(["aud"])}
              placeholder="ReadonlyREST, Anaphora, …"
              autoComplete="off"
            />
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor={id("edition")}>Edition (license.edition)</Label>
              <div className="flex items-center gap-1" role="group" aria-label="Edition presets">
                {EDITION_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={edition === preset.id}
                    onClick={() => pickEdition(preset.id)}
                    className={pillClass(edition === preset.id)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
            <Input
              id={id("edition")}
              value={edition}
              onChange={setText(["license", "edition"])}
              placeholder="free, pro, ent, …"
              autoComplete="off"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor={id("edition-name")}>Edition name (license.edition_name)</Label>
            <Input
              id={id("edition-name")}
              value={read(["license", "edition_name"])}
              onChange={setText(["license", "edition_name"])}
              placeholder={editionLabelFor(edition) || "Pro"}
              autoComplete="off"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor={id("cluster")}>Cluster UUID (license.cluster_uuid)</Label>
            <Input
              id={id("cluster")}
              value={read(["license", "cluster_uuid"])}
              onChange={setText(["license", "cluster_uuid"])}
              placeholder="* (any cluster)"
              autoComplete="off"
            />
          </div>

          <div className="flex items-center gap-2">
            <input
              id={id("trial")}
              type="checkbox"
              checked={isTrial}
              onChange={(e) => set(["license", "isTrial"], e.target.checked)}
              className="h-4 w-4 rounded-sm border-input"
            />
            <Label htmlFor={id("trial")} className="font-normal">
              Trial licence (license.isTrial)
            </Label>
          </div>
        </div>
      </fieldset>

      <fieldset className={fieldsetClass}>
        <legend className={legendClass}>Licensee</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor={id("sub")}>Subject / customer ID (sub)</Label>
            <Input
              id={id("sub")}
              value={read(["sub"])}
              onChange={setText(["sub"])}
              autoComplete="off"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={id("licensee-name")}>Licensee name (licensee.name)</Label>
            <Input
              id={id("licensee-name")}
              value={read(["licensee", "name"])}
              onChange={setText(["licensee", "name"])}
              autoComplete="off"
            />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor={id("licensee-email")}>Billing email (licensee.billing_email)</Label>
            <Input
              id={id("licensee-email")}
              type="email"
              value={read(["licensee", "billing_email"])}
              onChange={setText(["licensee", "billing_email"])}
              autoComplete="off"
            />
          </div>
        </div>
      </fieldset>

      <fieldset className={fieldsetClass}>
        <legend className={legendClass}>Validity &amp; licence ID</legend>
        <div className="space-y-2">
          <p id={id("expiry-label")} className="flex items-center gap-1.5 text-sm font-medium">
            <CalendarClock aria-hidden="true" className="h-4 w-4" />
            Quick expiry from today
          </p>
          <div role="group" aria-labelledby={id("expiry-label")} className="flex flex-wrap gap-2">
            {EXPIRY_PRESETS.map((preset) => (
              <Button
                key={preset.label}
                type="button"
                size="sm"
                variant="outline"
                title={`Expire ${preset.description} from now`}
                onClick={() => apply(applyExpiryPreset(value, preset.days))}
              >
                {preset.label}
              </Button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor={id("jti")}>Licence ID (jti)</Label>
          <div className="flex gap-2">
            <Input
              id={id("jti")}
              value={read(["jti"])}
              onChange={setText(["jti"])}
              placeholder="No jti yet"
              className="font-mono text-xs"
              autoComplete="off"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 shrink-0 gap-1.5"
              onClick={() => apply(regenerateJti(value))}
            >
              <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
              New jti
            </Button>
          </div>
        </div>
      </fieldset>

      <p className="text-xs text-muted-foreground">
        Other claims stay as they are. Switch to JSON to edit them.
      </p>
    </div>
  );
}
