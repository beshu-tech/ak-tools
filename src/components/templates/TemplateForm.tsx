import { useEffect, useState } from "react";
import { AlertCircle, Trash2 } from "lucide-react";
import type { AkTemplate } from "../../hooks/use-templates";
import { useToast } from "../../hooks/use-toast";
import {
  isVerifyOnlyKeyPair,
  type KeyPair,
  type SupportedAlgorithm,
} from "../../types/activationKey";
import {
  findMatchingKeyPair,
  validateActivationKeyFormat,
  type AkValidationResult,
} from "../../utils/activationKey";
import {
  buildTemplateJwt,
  createDefaultTemplateFields,
  parseJwtToTemplateFields,
  validateTemplateFields,
  type TemplateDraftFields,
} from "../../utils/templateBuilder";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Textarea } from "../ui/textarea";
import { TemplateBuilder, UNSIGNED_KEY_VALUE } from "./TemplateBuilder";

export interface TemplateFormValues {
  name: string;
  description?: string;
  activationKey: string;
}

type InputMode = "build" | "paste";

interface ValidationState {
  error: AkValidationResult | null;
  touched: boolean;
}

interface TemplateFormProps {
  /** `create` starts in claim-builder mode; `edit` starts on the raw JWT of `template`. */
  mode: "create" | "edit";
  template?: AkTemplate;
  keyPairs: KeyPair[];
  getKeyPairById: (id: string) => KeyPair | undefined;
  onSubmit: (values: TemplateFormValues) => void;
  onCancel: () => void;
  onDelete?: () => void;
}

const hasAkError = (validation: ValidationState) =>
  validation.touched && !!validation.error && !validation.error.isValid;

export function TemplateForm({
  mode,
  template,
  keyPairs,
  getKeyPairById,
  onSubmit,
  onCancel,
  onDelete,
}: TemplateFormProps) {
  const { error: showError } = useToast();
  const isEdit = mode === "edit" && !!template;
  const suffix = isEdit ? `-${template.id}` : "";
  const ids = isEdit
    ? {
        name: `edit-name${suffix}`,
        description: `edit-description${suffix}`,
        activationKey: `edit-ak${suffix}`,
        akError: `edit-ak-error${suffix}`,
      }
    : {
        name: "name",
        description: "description",
        activationKey: "activationKey",
        akError: "new-ak-error",
      };

  const [name, setName] = useState(template?.name ?? "");
  const [description, setDescription] = useState(template?.description ?? "");
  const [activationKey, setActivationKey] = useState(template?.activationKey ?? "");
  const [inputMode, setInputMode] = useState<InputMode>(isEdit ? "paste" : "build");
  const [initialParse] = useState(() => (isEdit ? parseJwtToTemplateFields(activationKey) : null));
  const [basePayload, setBasePayload] = useState<Record<string, unknown> | undefined>(
    () => initialParse?.basePayload,
  );
  const [datesDirty, setDatesDirty] = useState(false);
  const [fields, setFields] = useState<TemplateDraftFields>(
    () => initialParse?.fields ?? createDefaultTemplateFields(),
  );
  const [algorithm, setAlgorithm] = useState<SupportedAlgorithm>(
    initialParse?.algorithm ?? "ML-DSA-65",
  );
  const firstSigningKeyId =
    keyPairs.find((pair) => !isVerifyOnlyKeyPair(pair))?.id ?? UNSIGNED_KEY_VALUE;
  const [selectedKeyId, setSelectedKeyId] = useState<string>(firstSigningKeyId);
  const [builderError, setBuilderError] = useState<string | null>(null);
  const [akValidation, setAkValidation] = useState<ValidationState>({
    error: null,
    touched: false,
  });

  // In edit mode, prefer the signing key that actually signed the template if available.
  useEffect(() => {
    if (!isEdit || !template?.activationKey) return;
    const signingKeys = keyPairs.filter((pair) => !isVerifyOnlyKeyPair(pair));
    if (signingKeys.length === 0) return;
    let active = true;
    findMatchingKeyPair(template.activationKey, signingKeys)
      .then((match) => {
        if (active && match) setSelectedKeyId(match.keyPair.id);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isEdit, template?.activationKey, keyPairs]);

  const selectBuildMode = () => {
    if (isEdit) {
      const parsed = parseJwtToTemplateFields(activationKey);
      if (parsed) {
        setFields(parsed.fields);
        setAlgorithm(parsed.algorithm);
        setBasePayload(parsed.basePayload);
        setDatesDirty(false);
      }
    }
    setInputMode("build");
  };

  const handleFieldsChange = (next: TemplateDraftFields) => {
    if (next.keepExpired !== fields.keepExpired || next.validDays !== fields.validDays) {
      setDatesDirty(true);
    }
    setFields(next);
    if (builderError) setBuilderError(null);
  };

  const handleSubmit = async () => {
    if (!name.trim()) {
      showError("Name is required");
      return;
    }

    let finalKey = activationKey.trim();

    if (inputMode === "build") {
      const fieldsError = validateTemplateFields(fields);
      if (fieldsError) {
        setBuilderError(fieldsError);
        showError(fieldsError);
        return;
      }
      setBuilderError(null);
      try {
        const candidate =
          selectedKeyId === UNSIGNED_KEY_VALUE ? undefined : getKeyPairById(selectedKeyId);
        const keyPair = candidate && !isVerifyOnlyKeyPair(candidate) ? candidate : undefined;
        finalKey = await buildTemplateJwt(fields, {
          keyPair,
          algorithm,
          basePayload: isEdit ? basePayload : undefined,
          preserveDates: isEdit && !datesDirty,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to build template JWT";
        setBuilderError(msg);
        showError(msg);
        return;
      }
    } else {
      const validation = validateActivationKeyFormat(activationKey);
      if (!validation.isValid) {
        setAkValidation({ error: validation, touched: true });
        showError(`${validation.message}${validation.details ? `: ${validation.details}` : ""}`);
        return;
      }
    }

    onSubmit({ name: name.trim(), description: description.trim(), activationKey: finalKey });
  };

  const akError = akValidation.touched ? akValidation.error : null;
  const showAkError = hasAkError(akValidation);

  const modeButtons: { value: InputMode; label: string; onSelect: () => void }[] = isEdit
    ? [
        { value: "paste", label: "Raw JWT", onSelect: () => setInputMode("paste") },
        { value: "build", label: "Edit claims", onSelect: selectBuildMode },
      ]
    : [
        { value: "build", label: "Build from claims", onSelect: () => setInputMode("build") },
        { value: "paste", label: "Paste JWT", onSelect: () => setInputMode("paste") },
      ];

  return (
    <div
      {...(isEdit ? { role: "group", "aria-label": `Edit template ${template.name}` } : {})}
      className="space-y-4"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={ids.name}>Name</Label>
          <Input
            id={ids.name}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={isEdit ? undefined : "Enterprise License"}
            required
            autoComplete="off"
            autoFocus
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={ids.description}>
            Description
            {!isEdit && (
              <>
                {" "}
                <span className="text-muted-foreground font-normal">(optional)</span>
              </>
            )}
          </Label>
          <Input
            id={ids.description}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={isEdit ? undefined : "Standard enterprise template"}
            autoComplete="off"
          />
        </div>
      </div>

      <div
        role="group"
        aria-label={isEdit ? "Edit template mode" : "Template input mode"}
        className="inline-flex rounded-md border bg-muted/40 p-0.5"
      >
        {modeButtons.map(({ value, label, onSelect }) => (
          <Button
            key={value}
            type="button"
            size="sm"
            variant={inputMode === value ? "default" : "ghost"}
            aria-pressed={inputMode === value}
            onClick={onSelect}
          >
            {label}
          </Button>
        ))}
      </div>

      {inputMode === "build" ? (
        <TemplateBuilder
          fields={fields}
          onChange={handleFieldsChange}
          keyPairs={keyPairs}
          selectedKeyId={selectedKeyId}
          onSelectedKeyChange={setSelectedKeyId}
          algorithm={algorithm}
          onAlgorithmChange={setAlgorithm}
          error={builderError}
          basePayload={isEdit ? basePayload : undefined}
          preserveDates={isEdit && !datesDirty}
        />
      ) : (
        <div className="space-y-2">
          <Label htmlFor={ids.activationKey}>Activation Key</Label>
          <Textarea
            id={ids.activationKey}
            value={activationKey}
            onChange={(e) => {
              setActivationKey(e.target.value);
              if (akValidation.touched) {
                setAkValidation({
                  error: validateActivationKeyFormat(e.target.value),
                  touched: true,
                });
              }
            }}
            onBlur={() => {
              if (activationKey.trim()) {
                setAkValidation({
                  error: validateActivationKeyFormat(activationKey),
                  touched: true,
                });
              }
            }}
            placeholder={isEdit ? undefined : "Paste activation key..."}
            required
            autoComplete="off"
            spellCheck={false}
            aria-invalid={showAkError || undefined}
            aria-describedby={showAkError ? ids.akError : undefined}
            className={`font-mono text-xs h-24 resize-none ${showAkError ? "border-destructive focus-visible:ring-destructive" : ""}`}
          />
          {akError && !akError.isValid && (
            <div
              id={ids.akError}
              role="alert"
              className="flex items-start gap-2 p-3 bg-destructive/10 border border-destructive/20 rounded-md"
            >
              <AlertCircle
                className="h-4 w-4 text-red-700 dark:text-red-300 mt-0.5 shrink-0"
                aria-hidden="true"
              />
              <div className="text-sm">
                <p className="font-medium text-red-700 dark:text-red-300">{akError.message}</p>
                {akError.details && (
                  <p className="mt-0.5 text-xs text-red-700 dark:text-red-300">{akError.details}</p>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <div
        className={
          isEdit ? "flex items-center justify-between pt-2" : "flex justify-end gap-2 pt-2"
        }
      >
        {isEdit && onDelete && (
          <Button
            variant="ghost"
            size="sm"
            className="text-red-700 hover:bg-destructive/10 hover:text-red-800 dark:text-red-300 dark:hover:text-red-200"
            aria-label={`Delete template ${template.name}`}
            onClick={onDelete}
          >
            <Trash2 className="h-4 w-4 mr-2" aria-hidden="true" />
            Delete
          </Button>
        )}
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button onClick={handleSubmit}>{isEdit ? "Save Changes" : "Create Template"}</Button>
        </div>
      </div>
    </div>
  );
}
