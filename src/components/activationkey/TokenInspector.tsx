import { useId, useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { getJwtHeader } from "../../utils/activationKey";

interface TokenInspectorProps {
  jwt: string;
}

const byteLength = (value: string) => new TextEncoder().encode(value).length;

/** Size and decoded protected header of the shown token, to compare algorithms against env-var limits. */
export function TokenInspector({ jwt }: TokenInspectorProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();

  const details = useMemo(() => {
    const [header = "", payload = "", signature = ""] = jwt.split(".");
    return {
      chars: jwt.length,
      bytes: byteLength(jwt),
      parts: { header: header.length, payload: payload.length, signature: signature.length },
      header: getJwtHeader(jwt),
    };
  }, [jwt]);

  return (
    <div className="rounded-md border text-xs" data-testid="token-inspector">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRight
          aria-hidden="true"
          className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-90" : ""}`}
        />
        <span className="font-medium">Token details</span>
        <span className="ml-auto font-mono" data-testid="token-size">
          {details.chars.toLocaleString("en-US")} chars · {details.bytes.toLocaleString("en-US")} B
        </span>
      </button>

      {open && (
        <div id={panelId} className="space-y-3 border-t px-3 py-3 text-muted-foreground">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt>Header</dt>
            <dd className="font-mono">{details.parts.header} chars</dd>
            <dt>Payload</dt>
            <dd className="font-mono">{details.parts.payload} chars</dd>
            <dt>Signature</dt>
            <dd className="font-mono">{details.parts.signature} chars</dd>
          </dl>
          <div className="space-y-1">
            <p className="font-medium text-foreground">Protected header</p>
            {details.header ? (
              <pre
                data-testid="token-header"
                className="whitespace-pre-wrap break-all rounded-sm bg-muted p-2 font-mono"
              >
                {JSON.stringify(details.header, null, 2)}
              </pre>
            ) : (
              <p>The header cannot be decoded.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
