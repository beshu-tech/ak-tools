import * as jose from "jose";
import { Check, Copy, Download, ExternalLink, Info, Pencil } from "lucide-react";
import type { AkTemplate } from "../../hooks/use-templates";
import { getJwtMetadata } from "../../utils/activationKey";
import { Button } from "../ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

interface TemplateSummary {
  product: string | null;
  edition: string | null;
  algorithm: string;
  expiryText: string;
  isExpired: boolean;
}

const asText = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

const summarize = (activationKey: string): TemplateSummary => {
  const metadata = getJwtMetadata(activationKey);
  if (!metadata) {
    return { product: null, edition: null, algorithm: "Invalid", expiryText: "", isExpired: false };
  }

  let product: string | null = null;
  let edition: string | null = null;
  try {
    const claims = jose.decodeJwt(activationKey);
    product = asText(claims.aud);
    const license = claims.license;
    if (license && typeof license === "object") {
      const { edition_name, edition: editionId } = license as Record<string, unknown>;
      edition = asText(edition_name) ?? asText(editionId);
    }
  } catch {
    // Metadata already decoded, so this is unreachable in practice; show no pills.
  }

  return {
    product,
    edition,
    algorithm: metadata.algorithm || "Unknown",
    expiryText: metadata.expiresAt
      ? metadata.expiresAt.toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : "No expiry",
    isExpired: metadata.expiresAt ? metadata.expiresAt < new Date() : false,
  };
};

const Pill = ({ children }: { children: string }) => (
  <span className="inline-flex max-w-full items-center truncate rounded-sm bg-muted px-1.5 py-0.5 text-xs font-medium text-foreground/80">
    {children}
  </span>
);

interface TemplateCardProps {
  template: AkTemplate;
  copied: boolean;
  titleRef: (el: HTMLHeadingElement | null) => void;
  editRef: (el: HTMLButtonElement | null) => void;
  onOpenInEditor: () => void;
  onCopy: () => void;
  onExport: () => void;
  onEdit: () => void;
}

export function TemplateCard({
  template,
  copied,
  titleRef,
  editRef,
  onOpenInEditor,
  onCopy,
  onExport,
  onEdit,
}: TemplateCardProps) {
  const meta = summarize(template.activationKey);

  return (
    <div className="flex items-center gap-4">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <h2
            ref={titleRef}
            tabIndex={-1}
            className="font-medium truncate focus-visible:outline-hidden"
          >
            {template.name}
          </h2>
          {!meta.isExpired && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="inline-flex min-h-6 items-center gap-1 rounded-sm bg-amber-500/10 px-1.5 py-0.5 text-xs font-medium text-amber-800 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring dark:text-amber-300"
                >
                  <Info className="h-3 w-3" aria-hidden="true" />
                  Active
                </button>
              </TooltipTrigger>
              <TooltipContent>
                <p className="text-xs max-w-[200px]">
                  This template contains a non-expired key. Consider using expired keys for safety.
                </p>
              </TooltipContent>
            </Tooltip>
          )}
        </div>
        {template.description && (
          <p className="text-sm text-muted-foreground truncate mt-0.5">{template.description}</p>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
          {meta.product && <Pill>{meta.product}</Pill>}
          {meta.edition && <Pill>{meta.edition}</Pill>}
          <span className="font-mono text-xs">
            {meta.algorithm} · {meta.isExpired ? "Expired" : "Expires"} {meta.expiryText}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-1">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              aria-label={`Open template ${template.name} in the editor`}
              onClick={onOpenInEditor}
            >
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Open in Editor</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              aria-label={`Copy activation key of ${template.name}`}
              onClick={onCopy}
            >
              {copied ? (
                <Check className="h-4 w-4 text-green-700 dark:text-green-400" aria-hidden="true" />
              ) : (
                <Copy className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent>Copy to Clipboard</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              aria-label={`Export template ${template.name}`}
              onClick={onExport}
            >
              <Download className="h-4 w-4" aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Export as JSON</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              ref={editRef}
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              aria-label={`Edit template ${template.name}`}
              onClick={onEdit}
            >
              <Pencil className="h-4 w-4" aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Edit</TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}
