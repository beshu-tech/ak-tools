import { useEffect, useId, useRef, useState } from "react";
import { Check, Copy, Eye, EyeOff } from "lucide-react";
import { Button } from "../ui/button";

interface KeyDisplayProps {
  /** Visible heading, for example "Public Key (PEM)". */
  label: string;
  /** Used in the button name, for example "Show private key". */
  kind: "public" | "private";
  value: string;
}

/**
 * Key material, blurred until the user chooses to show it.
 * While blurred the text is hidden from assistive technology; the toggle button
 * is the only way to reveal it (focus inside the field also unblurs it for sighted keyboard users).
 */
export const KeyDisplay = ({ label, kind, value }: KeyDisplayProps) => {
  const labelId = useId();
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(resetTimer.current), []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      return;
    }
    setCopied(true);
    clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div role="group" aria-labelledby={labelId} className="key-field space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span id={labelId} className="key-label">
          {label}
        </span>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Copy ${kind} key`}
            onClick={handleCopy}
          >
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            Copy
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`${shown ? "Hide" : "Show"} ${kind} key`}
            onClick={() => setShown((prev) => !prev)}
          >
            {shown ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            {shown ? "Hide" : "Show"}
          </Button>
          <span role="status" className="sr-only">
            {copied ? `${kind === "public" ? "Public" : "Private"} key copied` : ""}
          </span>
        </div>
      </div>
      <div
        className={shown ? "key-display" : "key-display blurred"}
        aria-hidden={shown ? undefined : true}
      >
        {value}
      </div>
    </div>
  );
};
