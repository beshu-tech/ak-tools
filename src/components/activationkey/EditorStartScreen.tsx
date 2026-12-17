import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, Info, Plus } from "lucide-react";
import { Card, CardContent } from "../ui/card";
import { Textarea } from "../ui/textarea";
import { Button } from "../ui/button";
import { AlgorithmReferenceTable } from "../docs/AlgorithmReferenceTable";
import { TemplatePicker } from "./TemplatePicker";
import type { AkTemplate } from "../../hooks/use-templates";

interface EditorStartScreenProps {
  inputValue: string;
  onInputChange: (value: string) => void;
  onStartFresh: () => void;
  templates: AkTemplate[];
  onPickTemplate: (template: AkTemplate) => void;
  /** False before the user stores any key: shows a first-run hint. */
  hasKeys: boolean;
}

const linkClass = "text-foreground underline underline-offset-2";

/** What the editor shows before a key is pasted, created or loaded from a template. */
export function EditorStartScreen({
  inputValue,
  onInputChange,
  onStartFresh,
  templates,
  onPickTemplate,
  hasKeys,
}: EditorStartScreenProps) {
  const [showGuide, setShowGuide] = useState(false);
  const guideId = useId();

  return (
    <>
      <div className="-mt-4 mb-8 max-w-3xl space-y-3 text-sm leading-relaxed text-muted-foreground">
        <p>
          An Activation Key is a signed JWT (
          <code className="font-mono text-xs">header.payload.signature</code>) that licenses a Beshu
          product, ReadonlyREST or Anaphora, in one edition: Free, Pro or Enterprise. It states who
          the licence is for, the edition, the cluster it covers, and when it was issued and when it
          expires. The product checks the signature with the matching public key, so it can verify a
          key offline, with no licence server. Any change to the claims breaks the signature until
          you sign again.
        </p>
        <p>
          This tool supports classical{" "}
          <strong className="font-medium text-foreground">ES512</strong> (ECDSA P-521) and
          post-quantum <strong className="font-medium text-foreground">ML-DSA</strong> (ML-DSA-44,
          ML-DSA-65, ML-DSA-87 per NIST FIPS 204 and RFC 9964) using{" "}
          <code className="font-mono text-xs">@noble/post-quantum</code>.{" "}
          <strong className="font-medium text-foreground">Licensors</strong> generate signing keys
          on the{" "}
          <Link to="/keys" className={linkClass}>
            Keys page
          </Link>{" "}
          and sign activation keys here.{" "}
          <strong className="font-medium text-foreground">Licensees</strong> paste a key to decode
          and verify its claims. Everything runs locally in your browser: keys, templates, and
          tokens never leave your device.
        </p>
      </div>

      <div className="space-y-6">
        {!hasKeys && (
          <div
            data-testid="first-run-notice"
            className="flex items-start gap-2 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-sm text-muted-foreground"
          >
            <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <p>
              No keys stored yet. Paste a key to inspect its claims, or add a signing or verify-only
              key on the{" "}
              <Link to="/keys" className={linkClass}>
                Keys page
              </Link>
              .
            </p>
          </div>
        )}

        <Card>
          <CardContent className="space-y-4 p-4 sm:p-6">
            <Textarea
              placeholder="Paste your Activation Key here"
              value={inputValue}
              onChange={(e) => onInputChange(e.target.value)}
              className="ak-input"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="border-l-2 border-primary/70 pl-3 text-sm text-muted-foreground">
                Decode, edit and re-sign a key, create a fresh one, or start from a template.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" onClick={onStartFresh}>
                  <Plus aria-hidden="true" className="h-4 w-4" />
                  New activation key
                </Button>
                <TemplatePicker templates={templates} onPick={onPickTemplate} />
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="text-left">
          <button
            type="button"
            onClick={() => setShowGuide((prev) => !prev)}
            aria-expanded={showGuide}
            aria-controls={guideId}
            className="flex min-h-8 items-center gap-2 rounded-md text-sm text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ring-offset-background"
          >
            <ChevronRight
              aria-hidden="true"
              className={`h-4 w-4 transition-transform ${showGuide ? "rotate-90" : ""}`}
            />
            <span className="font-medium">How activation keys &amp; signing algorithms work</span>
          </button>

          {showGuide && (
            <div
              id={guideId}
              className="mt-3 space-y-4 rounded-lg border bg-card/60 p-4 text-sm text-muted-foreground sm:p-5"
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <p className="font-medium text-foreground">Quick workflow</p>
                  <ol className="list-decimal list-inside space-y-1 text-xs leading-relaxed">
                    <li>
                      Create or import an ES512 or ML-DSA key pair on the{" "}
                      <Link to="/keys" className={linkClass}>
                        Keys page
                      </Link>
                      .
                    </li>
                    <li>
                      Click{" "}
                      <strong className="font-medium text-foreground">New activation key</strong>,
                      paste an existing key, or load a saved template.
                    </li>
                    <li>
                      Edit the JSON payload (or use the <strong>Form</strong> view), or pick{" "}
                      <code className="font-mono">Issued</code> and{" "}
                      <code className="font-mono">Expiry</code> dates.
                    </li>
                    <li>
                      Select your signing key and click{" "}
                      <strong className="font-medium text-foreground">
                        Generate Activation Key
                      </strong>{" "}
                      to produce the signed JWT.
                    </li>
                  </ol>
                </div>

                <div className="space-y-1.5">
                  <p className="font-medium text-foreground">JWT format &amp; migration</p>
                  <p className="text-xs leading-relaxed">
                    Each activation key is a standard compact JWS whose protected header names its
                    algorithm (<code className="font-mono">ES512</code>,{" "}
                    <code className="font-mono">ML-DSA-44</code>,{" "}
                    <code className="font-mono">ML-DSA-65</code>, or{" "}
                    <code className="font-mono">ML-DSA-87</code>). Selecting a key of another
                    algorithm lets you re-sign any existing payload or template to migrate from
                    ES512 to post-quantum ML-DSA in one click. A pasted key is checked against every
                    stored key, including verify-only public keys.
                  </p>
                </div>
              </div>

              <div className="space-y-2 border-t pt-4">
                <p className="font-medium text-foreground">Supported signature algorithms</p>
                <AlgorithmReferenceTable />
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
