import { useId } from "react";
import { AlertTriangle, Save } from "lucide-react";
import type { SaveTemplateState } from "../../hooks/use-save-template";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

interface SaveTemplatePopoverProps {
  saveTemplate: SaveTemplateState;
  /** Why saving is not possible right now; the trigger is disabled and shows this. */
  disabledReason?: string;
}

/** Quiet "Save as template" action: advanced and rarely used, so it is not a primary button. */
export function SaveTemplatePopover({ saveTemplate: s, disabledReason }: SaveTemplatePopoverProps) {
  const headingId = useId();
  const reasonId = useId();
  return (
    <>
      {disabledReason && (
        <span id={reasonId} className="sr-only">
          {disabledReason}
        </span>
      )}
      <Popover open={s.open} onOpenChange={s.setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="-my-1 h-7 gap-1.5 px-2 text-xs text-muted-foreground"
            // aria-disabled (not disabled) keeps the button focusable so its reason can be read.
            aria-disabled={disabledReason ? true : undefined}
            aria-describedby={disabledReason ? reasonId : undefined}
            title={disabledReason}
            onClick={(event) => {
              if (disabledReason) {
                event.preventDefault();
                return;
              }
              s.openDialog();
            }}
          >
            <Save aria-hidden="true" className="h-3.5 w-3.5" />
            Save as template
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-80" align="end" aria-labelledby={headingId}>
          <div className="space-y-4">
            <div className="space-y-2">
              <h2 id={headingId} className="font-medium text-sm">
                Save as Template
              </h2>
              <p className="text-xs text-muted-foreground">
                Save this activation key as a reusable template.
              </p>
            </div>

            {s.showExpiryWarning && (
              <div className="p-3 bg-yellow-50 dark:bg-yellow-950 border border-yellow-200 dark:border-yellow-800 rounded-md space-y-3">
                <div className="flex items-start gap-2">
                  <AlertTriangle
                    aria-hidden="true"
                    className="h-4 w-4 text-yellow-600 dark:text-yellow-400 mt-0.5 shrink-0"
                  />
                  <div className="text-xs text-yellow-800 dark:text-yellow-200">
                    <strong>Notice:</strong> This activation key is not expired. For safety reasons,
                    templates should contain expired keys only.
                  </div>
                </div>
                <div className="flex items-center gap-2 pl-6">
                  <input
                    type="checkbox"
                    id="save-as-expired"
                    checked={s.saveAsExpired}
                    disabled={!s.canReSignAsExpired}
                    onChange={(e) => s.setSaveAsExpired(e.target.checked)}
                    className="h-4 w-4 rounded-sm border-yellow-600 text-yellow-600 focus:ring-yellow-500 disabled:opacity-50"
                  />
                  <label
                    htmlFor="save-as-expired"
                    className="text-xs text-yellow-800 dark:text-yellow-200 cursor-pointer"
                  >
                    Save as expired (set expiry to 24h ago)
                  </label>
                </div>
                {!s.canReSignAsExpired && (
                  <p className="pl-6 text-xs text-yellow-800 dark:text-yellow-200">
                    The selected key cannot sign (no private key). Select a signing key to re-sign
                    as expired, or save the token as-is.
                  </p>
                )}
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="template-name" className="text-sm">
                Name *
              </Label>
              <Input
                id="template-name"
                value={s.name}
                onChange={(e) => s.setName(e.target.value)}
                placeholder="e.g., ReadonlyREST Enterprise"
                autoFocus
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="template-description" className="text-sm">
                Description (optional)
              </Label>
              <Input
                id="template-description"
                value={s.description}
                onChange={(e) => s.setDescription(e.target.value)}
                placeholder="e.g., Template for enterprise licenses"
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => s.setOpen(false)}>
                Cancel
              </Button>
              <Button size="sm" onClick={s.save}>
                {s.isUpdate ? "Update Template" : "Save Template"}
              </Button>
            </div>
          </div>
        </PopoverContent>
      </Popover>
    </>
  );
}
