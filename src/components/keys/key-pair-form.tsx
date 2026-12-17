import React, { useEffect, useId, useRef, useState } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import {
  ALGORITHM_INFO,
  SUPPORTED_ALGORITHMS,
  isMlDsaAlgorithm,
  type KeyPair,
  type SupportedAlgorithm,
} from "../../types/activationKey";
import type { KeyPairValidationErrors } from "../../utils/validation";
import { detectKeyAlgorithm } from "../../utils/mldsa";
import { KeyRound, Wand2 } from "lucide-react";
import { extractPublicKeyFromPrivate } from "../../utils/activationKey";
import { KeyTextarea } from "./key-textarea";
import { KEY_PAIR_FIELDS, type KeyPairField } from "./key-pair-errors";
import "./key-pair-form.css";

export interface KeyPairFormProps {
  mode: "create" | "edit";
  keyPair: Partial<KeyPair>;
  onChange: (e: Partial<KeyPair>) => void;
  onSave: () => void;
  onCancel: () => void;
  onGenerateKeys?: (algorithm: SupportedAlgorithm) => Promise<void>;
  /** Inline validation errors by field. */
  errors?: KeyPairValidationErrors;
  /** Increase on every failed submit: the first invalid field then takes the focus. */
  failedSubmits?: number;
  /** Verify-only: the entry keeps a public key and no private key. */
  verifyOnly?: boolean;
  onVerifyOnlyChange?: (verifyOnly: boolean) => void;
  /** Called with the message when "Derive from private key" fails. */
  onDeriveError?: (message: string) => void;
}

type Field = KeyPairField;

const FieldError = ({ id, message }: { id: string; message?: string }) =>
  message ? (
    <p id={id} role="alert" className="whitespace-pre-line text-sm text-red-700 dark:text-red-300">
      {message}
    </p>
  ) : null;

const DetectedBadge = ({ algorithm }: { algorithm: SupportedAlgorithm | null }) =>
  algorithm ? (
    <span
      className={
        isMlDsaAlgorithm(algorithm)
          ? "rounded-sm bg-primary/10 px-1.5 py-0.5 font-mono text-xs font-medium text-primary"
          : "rounded-sm bg-muted px-1.5 py-0.5 font-mono text-xs font-medium text-muted-foreground"
      }
    >
      {algorithm}
    </span>
  ) : null;

const labelClass = "after:ml-0.5 after:text-red-700 dark:after:text-red-300 after:content-['*']";

export const KeyPairForm: React.FC<KeyPairFormProps> = ({
  mode,
  keyPair,
  onChange,
  onSave,
  onCancel,
  onGenerateKeys,
  errors = {},
  failedSubmits = 0,
  verifyOnly = false,
  onVerifyOnlyChange,
  onDeriveError,
}) => {
  const uid = useId();
  const ids = {
    name: `${uid}-name`,
    publicKey: `${uid}-publicKey`,
    privateKey: `${uid}-privateKey`,
    algorithm: `${uid}-algorithm`,
    verifyOnly: `${uid}-verify-only`,
  };
  const [deriving, setDeriving] = useState(false);
  const errorId = (field: Field) => `${ids[field]}-error`;
  const describedBy = (field: Field) => (errors[field] ? errorId(field) : undefined);

  const [selectedAlgorithm, setSelectedAlgorithm] = useState<SupportedAlgorithm>("ES512");
  const nameRef = useRef<HTMLInputElement>(null);
  const publicKeyRef = useRef<HTMLTextAreaElement>(null);
  const privateKeyRef = useRef<HTMLTextAreaElement>(null);
  const fieldRefs = { name: nameRef, publicKey: publicKeyRef, privateKey: privateKeyRef };

  const detectedPublicAlg = keyPair.publicKey ? detectKeyAlgorithm(keyPair.publicKey) : null;
  const detectedPrivateAlg = keyPair.privateKey ? detectKeyAlgorithm(keyPair.privateKey) : null;
  const selectedInfo = ALGORITHM_INFO[selectedAlgorithm];

  // The form opens on its first field.
  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  // A failed submit sends the focus to the first invalid field (not when an error clears while typing).
  useEffect(() => {
    if (!failedSubmits) return;
    const first = KEY_PAIR_FIELDS.find((field) => errors[field]);
    if (first) fieldRefs[first].current?.focus();
    // Only a new failed submit moves the focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failedSubmits]);

  const canDerive = !verifyOnly && Boolean(keyPair.privateKey?.trim());
  const handleDerive = async () => {
    setDeriving(true);
    try {
      const publicKey = await extractPublicKeyFromPrivate((keyPair.privateKey ?? "").trim());
      onChange({ ...keyPair, publicKey: publicKey.trim() });
    } catch (err) {
      onDeriveError?.(
        err instanceof Error && err.message
          ? `Cannot derive public key: ${err.message}`
          : "Cannot derive public key from this private key",
      );
    } finally {
      setDeriving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Label htmlFor={ids.name} className={labelClass}>
          Name
        </Label>
        <Input
          ref={nameRef}
          id={ids.name}
          value={keyPair.name || ""}
          onChange={(e) => onChange({ ...keyPair, name: e.target.value })}
          placeholder="Name"
          required
          aria-required="true"
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={describedBy("name")}
          autoComplete="off"
        />
        <FieldError id={errorId("name")} message={errors.name} />
      </div>

      {mode === "create" && onGenerateKeys && !verifyOnly && (
        <div className="rounded-lg border bg-muted/40 p-4 space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[240px] flex-1 space-y-1.5">
              <Label htmlFor={ids.algorithm} className="text-xs text-muted-foreground">
                Generate fresh key pair
              </Label>
              <Select
                value={selectedAlgorithm}
                onValueChange={(value) => setSelectedAlgorithm(value as SupportedAlgorithm)}
              >
                <SelectTrigger id={ids.algorithm} aria-label="Key algorithm" className="w-full">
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
            <Button
              type="button"
              variant="outline"
              onClick={() => onGenerateKeys(selectedAlgorithm)}
            >
              <Wand2 className="h-4 w-4 mr-2" aria-hidden="true" />
              Generate Random Keys
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{selectedInfo.standard}</span> —{" "}
            {selectedInfo.summary} Keys are generated locally in your browser in PKCS#8 / SPKI PEM
            format.
          </p>
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor={ids.publicKey} className={labelClass}>
            Public key (PEM)
          </Label>
          <div className="flex items-center gap-2">
            {canDerive && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={deriving}
                onClick={handleDerive}
              >
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                Derive from private key
              </Button>
            )}
            <DetectedBadge algorithm={detectedPublicAlg} />
          </div>
        </div>
        <KeyTextarea
          ref={publicKeyRef}
          id={ids.publicKey}
          value={keyPair.publicKey || ""}
          onChange={(value) => onChange({ ...keyPair, publicKey: value })}
          placeholder="Public Key (PEM)"
          required
          invalid={!!errors.publicKey}
          describedBy={describedBy("publicKey")}
        />
        <FieldError id={errorId("publicKey")} message={errors.publicKey} />
      </div>

      <div className="flex items-start gap-2">
        <input
          id={ids.verifyOnly}
          type="checkbox"
          checked={verifyOnly}
          onChange={(e) => onVerifyOnlyChange?.(e.target.checked)}
          className="mt-0.5 h-4 w-4 rounded-sm border-input"
        />
        <Label htmlFor={ids.verifyOnly} className="cursor-pointer select-none">
          Verify-only (public key only)
        </Label>
      </div>

      {verifyOnly ? (
        <p className="text-sm text-muted-foreground">
          A verify-only key validates signatures in the Editor but cannot sign activation keys.
        </p>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={ids.privateKey} className={labelClass}>
              Private key (PEM)
            </Label>
            <DetectedBadge algorithm={detectedPrivateAlg} />
          </div>
          <KeyTextarea
            ref={privateKeyRef}
            id={ids.privateKey}
            value={keyPair.privateKey || ""}
            onChange={(value) => onChange({ ...keyPair, privateKey: value })}
            placeholder="Private Key (PEM)"
            required
            invalid={!!errors.privateKey}
            describedBy={describedBy("privateKey")}
          />
          <FieldError id={errorId("privateKey")} message={errors.privateKey} />
        </div>
      )}

      <div className="flex flex-wrap justify-end items-center gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" onClick={onSave}>
          {mode === "create" ? "Create" : "Save"}
        </Button>
      </div>
    </div>
  );
};
