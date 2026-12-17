import { useReducer, useEffect, useCallback, useId, useState, useRef, useMemo } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent } from "../ui/card";
import { Textarea } from "../ui/textarea";
import { Label } from "../ui/label";
import Editor from "@monaco-editor/react";
import "@/lib/monaco-local";
import { Button } from "../ui/button";
import { cn } from "@/lib/utils";
import {
  X,
  Check,
  Pencil,
  AlertTriangle,
  Copy,
  FileText,
  Key,
  Plus,
  ChevronRight,
} from "lucide-react";
import { AlgorithmReferenceTable } from "../docs/AlgorithmReferenceTable";
import { Algorithm, isSupportedAlgorithm } from "../../types/activationKey";
import {
  detectKeyPairAlgorithm,
  getJwtMetadata,
  getPayloadJson,
  signJWT,
  validateJWTSignature,
} from "../../utils/activationKey";
import {
  canGenerate,
  claimDate,
  createStarterPayload,
  deriveDraft,
  signingStatus,
  withClaimDate,
  type DateClaim,
} from "../../utils/payload";
import { SigningStatus } from "../activationkey/SigningStatus";
import { ValidityNotice } from "../activationkey/ValidityNotice";
import { ActivationKeyMetadataDisplay } from "../activationkey/ActivationKeyMetadata";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { PageHeader } from "../ui/page-header";
import { SaveTemplatePopover } from "../activationkey/SaveTemplatePopover";
import { TemplatePicker } from "../activationkey/TemplatePicker";
import { TemplateSwitcher } from "../activationkey/TemplateSwitcher";
import { useSaveTemplate } from "../../hooks/use-save-template";
import { useTheme } from "../../hooks/use-theme";
import { useKeyPairs } from "../../hooks/use-key-pairs";
import { useTemplates } from "../../hooks/use-templates";
import { useToast } from "../../hooks/use-toast";
import { PENDING_TEMPLATE_KEY } from "./Templates";
import { editorReducer, initialState } from "./editorReducer";
import {
  MONACO_DARK_THEME,
  MONACO_LIGHT_THEME,
  MONACO_OPTIONS,
  defineMonacoThemes,
} from "./monacoOptions";
import "./ActivationKeyEditor.css";

const ActivationKeyEditor = () => {
  const ids = {
    statusId: useId(),
    staleId: useId(),
    templateLabelId: useId(),
    keyTriggerId: useId(),
  };
  const { resolvedTheme } = useTheme();
  const { keyPairs, getKeyPairById } = useKeyPairs();
  const { templates, addTemplate, updateTemplate, getTemplateById } = useTemplates();
  const { error: showError, confirm } = useToast();
  const [state, dispatch] = useReducer(editorReducer, initialState);

  // Track source template (when loaded from a template)
  const [sourceTemplateId, setSourceTemplateId] = useState<string | null>(null);

  // Ref to store handleInputChange to avoid effect dependency issues
  const handleInputChangeRef = useRef<((value: string) => Promise<void>) | undefined>(undefined);

  // Template switcher state
  const [templateSwitcherOpen, setTemplateSwitcherOpen] = useState(false);
  const [showGuide, setShowGuide] = useState(false);

  const {
    inputValue,
    jwt,
    isDraft,
    editorValue,
    algorithm,
    selectedKeyId,
    validation,
    showCopied,
  } = state;
  const hasWorkspace = Boolean(jwt) || isDraft;

  const selectedKey = getKeyPairById(selectedKeyId);
  const selectedKeyAlgorithm = detectKeyPairAlgorithm(selectedKey);
  const signingAlgorithm: Algorithm = selectedKeyAlgorithm ?? algorithm;

  // The JSON in the editor is the source of truth; the key is only what was last signed.
  const draft = useMemo(() => deriveDraft(editorValue, jwt), [editorValue, jwt]);
  const isDirty = Boolean(jwt) && draft.hasEdits;

  // Check if current JWT is expired
  const jwtMetadata = useMemo(() => (jwt ? getJwtMetadata(jwt) : null), [jwt]);

  const isJwtExpired = useCallback(
    () => (jwtMetadata?.expiresAt ? jwtMetadata.expiresAt < new Date() : false),
    [jwtMetadata],
  );

  // Dates shown next to the editor come from the editor, so they never disagree with it.
  const draftMetadata = useMemo(() => {
    if (jwtMetadata) {
      if (!draft.payload) return jwtMetadata;
      return {
        ...jwtMetadata,
        issuedAt: claimDate(draft.payload, "iat") ?? null,
        expiresAt: claimDate(draft.payload, "exp") ?? null,
      };
    }
    if (isDraft) {
      return {
        algorithm: signingAlgorithm,
        issuedAt: draft.payload ? (claimDate(draft.payload, "iat") ?? null) : null,
        expiresAt: draft.payload ? (claimDate(draft.payload, "exp") ?? null) : null,
      };
    }
    return null;
  }, [jwtMetadata, isDraft, signingAlgorithm, draft.payload]);

  const setClaimDate = useCallback(
    (claim: DateClaim) => (date: Date | undefined) => {
      if (!date) return;
      const next = withClaimDate(editorValue, claim, date);
      if (next) dispatch({ type: "SET_EDITOR_VALUE", payload: next });
    },
    [editorValue],
  );

  const revertEdits = useCallback(
    () => dispatch({ type: "SET_EDITOR_VALUE", payload: getPayloadJson(jwt) }),
    [jwt],
  );

  const status = signingStatus({
    draft,
    hasSigningKey: !!selectedKey,
    signatureMismatch: validation?.errors?.signature === true,
    hasToken: Boolean(jwt),
  });

  // Set initial selected key when keyPairs load
  useEffect(() => {
    if (keyPairs.length > 0 && !selectedKeyId) {
      dispatch({ type: "SET_SELECTED_KEY", payload: keyPairs[0].id });
    }
  }, [keyPairs, selectedKeyId]);

  // Validate JWT when selected key changes
  useEffect(() => {
    if (!jwt) {
      dispatch({ type: "SET_VALIDATION", payload: null });
      return;
    }

    if (!selectedKeyId) {
      dispatch({
        type: "SET_VALIDATION",
        payload: {
          isValid: false,
          error: "No signing key selected",
          errors: { signature: true, message: "Please select a signing key" },
        },
      });
      return;
    }

    const selectedKey = getKeyPairById(selectedKeyId);
    if (!selectedKey) {
      dispatch({
        type: "SET_VALIDATION",
        payload: {
          isValid: false,
          error: "Selected key not found",
          errors: { signature: true, message: "The selected key no longer exists" },
        },
      });
      return;
    }

    validateJWTSignature(jwt, selectedKey).then((result) => {
      dispatch({ type: "SET_VALIDATION", payload: result });
    });
  }, [selectedKeyId, jwt, getKeyPairById]);

  const handleInputChange = useCallback(
    async (value: string) => {
      dispatch({ type: "SET_INPUT", payload: value });

      if (!value) {
        dispatch({ type: "CLEAR" });
        return;
      }

      // Try to parse as JWT
      const metadata = getJwtMetadata(value);
      let newAlgorithm: Algorithm | undefined;

      if (isSupportedAlgorithm(metadata?.algorithm)) {
        newAlgorithm = metadata.algorithm;
      }

      const payloadOnly = getPayloadJson(value);

      dispatch({
        type: "SET_JWT",
        payload: {
          jwt: value,
          editorValue: payloadOnly,
          algorithm: newAlgorithm,
        },
      });

      // Validate signature
      const selectedKey = getKeyPairById(selectedKeyId);
      try {
        const validationResult = await validateJWTSignature(value, selectedKey);
        dispatch({ type: "SET_VALIDATION", payload: validationResult });
      } catch {
        dispatch({
          type: "SET_VALIDATION",
          payload: { isValid: false, error: "Invalid signature" },
        });
      }
    },
    [selectedKeyId, getKeyPairById],
  );

  // Keep ref in sync with callback
  handleInputChangeRef.current = handleInputChange;

  // Check for pending template to load when templates are available
  useEffect(() => {
    const pendingTemplateId = localStorage.getItem(PENDING_TEMPLATE_KEY);
    if (pendingTemplateId && templates.length > 0) {
      const template = getTemplateById(pendingTemplateId);
      if (template) {
        localStorage.removeItem(PENDING_TEMPLATE_KEY);
        setSourceTemplateId(template.id);
        handleInputChangeRef.current?.(template.activationKey);
      }
    }
  }, [templates, getTemplateById]);

  const handleStartFresh = useCallback(() => {
    setSourceTemplateId(null);
    dispatch({
      type: "START_FRESH",
      payload: {
        editorValue: JSON.stringify(createStarterPayload(), null, 2),
        algorithm: selectedKeyAlgorithm ?? "ES512",
      },
    });
  }, [selectedKeyAlgorithm]);

  const handleSign = useCallback(async () => {
    if (!selectedKey) return;

    const payload = draft.payload;
    if (!payload) {
      showError("Invalid JSON payload");
      return;
    }

    try {
      const exp = typeof payload.exp === "number" ? new Date(payload.exp * 1000) : undefined;
      const newToken = await signJWT(payload, signingAlgorithm, selectedKey, exp);

      dispatch({
        type: "SET_JWT",
        payload: {
          jwt: newToken,
          editorValue: getPayloadJson(newToken),
          algorithm: signingAlgorithm,
        },
      });
    } catch (error) {
      console.error("Signing error:", error);
      showError("Failed to sign activation key");
    }
  }, [selectedKey, draft.payload, signingAlgorithm, showError]);

  const copyToClipboard = useCallback(async (text: string) => {
    await navigator.clipboard.writeText(text);
    dispatch({ type: "SHOW_COPIED" });
    setTimeout(() => dispatch({ type: "HIDE_COPIED" }), 2000);
  }, []);

  const clearJwt = useCallback(() => {
    dispatch({ type: "CLEAR" });
    setSourceTemplateId(null);
    if (keyPairs.length > 0) {
      dispatch({ type: "SET_SELECTED_KEY", payload: keyPairs[0].id });
    }
  }, [keyPairs]);

  // Handle template switching with dirty check
  const handleSwitchTemplate = useCallback(
    async (templateId: string) => {
      const template = getTemplateById(templateId);
      if (!template) return;

      // Check for unsaved changes
      if (isDirty) {
        const confirmed = await confirm("You have unsaved changes. Switch template anyway?");
        if (!confirmed) return;
      }

      setTemplateSwitcherOpen(false);
      setSourceTemplateId(template.id);
      handleInputChange(template.activationKey);
    },
    [isDirty, confirm, getTemplateById, handleInputChange],
  );

  const saveTemplate = useSaveTemplate({
    jwt,
    editorValue,
    algorithm: signingAlgorithm,
    selectedKeyId,
    sourceTemplateId,
    isJwtExpired,
    templates,
    getTemplateById,
    addTemplate,
    updateTemplate,
    getKeyPairById,
  });

  return (
    <div className="ak-editor-container">
      <PageHeader
        title="Activation Key Editor"
        description="Create, decode, and validate Activation Keys"
      />

      {!hasWorkspace && (
        <div className="-mt-4 mb-8 max-w-3xl space-y-3 text-sm leading-relaxed text-muted-foreground">
          <p>
            An Activation Key is a signed JWT (
            <code className="font-mono text-xs">header.payload.signature</code>) that licenses a
            Beshu product, ReadonlyREST or Anaphora, in one edition: Free, Pro or Enterprise. It
            states who the licence is for, the edition, the cluster it covers, and when it was
            issued and when it expires. The product checks the signature with the matching public
            key, so it can verify a key offline, with no licence server. Any change to the claims
            breaks the signature until you sign again.
          </p>
          <p>
            This tool supports classical{" "}
            <strong className="font-medium text-foreground">ES512</strong> (ECDSA P-521) and
            post-quantum <strong className="font-medium text-foreground">ML-DSA</strong> (ML-DSA-44,
            ML-DSA-65, ML-DSA-87 per NIST FIPS 204 and RFC 9964) using{" "}
            <code className="font-mono text-xs">@noble/post-quantum</code>.{" "}
            <strong className="font-medium text-foreground">Licensors</strong> generate signing keys
            on the{" "}
            <Link to="/keys" className="text-foreground underline underline-offset-2">
              Keys page
            </Link>{" "}
            and sign activation keys here.{" "}
            <strong className="font-medium text-foreground">Licensees</strong> paste a key to decode
            and verify its claims. Everything runs locally in your browser: keys, templates, and
            tokens never leave your device.
          </p>
        </div>
      )}

      {!hasWorkspace ? (
        <div className="space-y-6">
          <Card>
            <CardContent className="space-y-4 p-4 sm:p-6">
              <Textarea
                placeholder="Paste your Activation Key here"
                value={inputValue}
                onChange={(e) => handleInputChange(e.target.value)}
                className="ak-input"
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="border-l-2 border-primary/70 pl-3 text-sm text-muted-foreground">
                  Decode, edit and re-sign a key, create a fresh one, or start from a template.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant="outline" onClick={handleStartFresh}>
                    <Plus aria-hidden="true" className="h-4 w-4" />
                    New activation key
                  </Button>
                  <TemplatePicker
                    templates={templates}
                    onPick={(template) => {
                      setSourceTemplateId(template.id);
                      handleInputChange(template.activationKey);
                    }}
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          <div className="text-left">
            <button
              type="button"
              onClick={() => setShowGuide((prev) => !prev)}
              aria-expanded={showGuide}
              aria-controls="ak-guide-panel"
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
                id="ak-guide-panel"
                className="mt-3 space-y-4 rounded-lg border bg-card/60 p-4 text-sm text-muted-foreground sm:p-5"
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <p className="font-medium text-foreground">Quick workflow</p>
                    <ol className="list-decimal list-inside space-y-1 text-xs leading-relaxed">
                      <li>
                        Create or import an ES512 or ML-DSA key pair on the{" "}
                        <Link to="/keys" className="text-foreground underline underline-offset-2">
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
                        Edit the JSON payload or pick <code className="font-mono">Issued</code> and{" "}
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
                      ES512 to post-quantum ML-DSA in one click.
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
      ) : (
        <Card>
          <div className="flex items-center justify-between border-b px-4 py-2 sm:px-6">
            <h2 className="text-sm font-medium">Activation key</h2>
            <Button
              variant="ghost"
              size="sm"
              className="gap-1.5 text-muted-foreground"
              aria-label="Clear activation key"
              onClick={clearJwt}
            >
              <X aria-hidden="true" className="h-4 w-4" />
              Clear
            </Button>
          </div>
          <CardContent className="space-y-6 p-4 sm:p-6">
            <div className="ak-content-wrapper">
              <div>
                <div className="ak-editor-monaco">
                  <Editor
                    defaultLanguage="json"
                    value={editorValue}
                    onChange={(value) =>
                      dispatch({ type: "SET_EDITOR_VALUE", payload: value || "{}" })
                    }
                    options={MONACO_OPTIONS}
                    beforeMount={defineMonacoThemes}
                    theme={resolvedTheme === "dark" ? MONACO_DARK_THEME : MONACO_LIGHT_THEME}
                  />
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  Tab indents inside the editor. Press Ctrl+M to let Tab leave it.
                </p>
              </div>

              <div className="ak-right-column">
                {/* Template Switcher with Validation Status */}
                <div className="space-y-2 pb-4 border-b mb-4">
                  <div className="flex items-center justify-between">
                    <h3
                      id={ids.templateLabelId}
                      className="text-xs font-normal text-muted-foreground flex items-center gap-1.5 font-sans tracking-normal"
                    >
                      <FileText aria-hidden="true" className="h-3 w-3" />
                      Template
                    </h3>
                    <SaveTemplatePopover
                      saveTemplate={saveTemplate}
                      disabledReason={
                        !jwt
                          ? "Generate the key first: it has not been signed yet"
                          : isDirty
                            ? "Generate the key first: it does not include your edits"
                            : undefined
                      }
                    />
                  </div>
                  <div
                    role="group"
                    aria-labelledby={ids.templateLabelId}
                    className="flex items-center gap-2"
                  >
                    {/* Validation indicator */}
                    {isDirty && (
                      <div
                        role="img"
                        aria-label="Edited since the key was last generated"
                        title="Edited since the key was last generated"
                        className="flex items-center justify-center w-8 h-8 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400"
                      >
                        <Pencil aria-hidden="true" className="h-4 w-4" />
                      </div>
                    )}
                    {!isDirty && validation && (
                      <div
                        role="img"
                        aria-label={
                          validation.isValid
                            ? "Signature is valid for the selected key"
                            : `Not valid: ${validation.error ?? "signature check failed"}`
                        }
                        className={`flex items-center justify-center w-8 h-8 rounded-full ${
                          validation.isValid
                            ? "bg-green-500/10 text-green-600 dark:text-green-400"
                            : "bg-destructive/10 text-destructive"
                        }`}
                      >
                        {validation.isValid ? (
                          <Check aria-hidden="true" className="h-4 w-4" />
                        ) : (
                          <X aria-hidden="true" className="h-4 w-4" />
                        )}
                      </div>
                    )}
                    <TemplateSwitcher
                      templates={templates}
                      sourceTemplateId={sourceTemplateId}
                      isDirty={isDirty}
                      open={templateSwitcherOpen}
                      onOpenChange={setTemplateSwitcherOpen}
                      onSwitch={handleSwitchTemplate}
                    />
                  </div>
                </div>

                {/* Metadata Display */}
                {draftMetadata && (
                  <ActivationKeyMetadataDisplay
                    metadata={draftMetadata}
                    expiryDate={draftMetadata.expiresAt ?? undefined}
                    onExpiryChange={draft.payload ? setClaimDate("exp") : undefined}
                    issuedDate={draftMetadata.issuedAt ?? undefined}
                    onIssuedChange={draft.payload ? setClaimDate("iat") : undefined}
                  />
                )}
                {draftMetadata && (
                  <div className="mt-3">
                    <ValidityNotice
                      expiresAt={draftMetadata.expiresAt}
                      pending={isDirty || isDraft}
                    />
                  </div>
                )}

                {/* Signing Key Selection */}
                <div className="space-y-2 mt-4 pt-4 border-t">
                  <Label
                    htmlFor={ids.keyTriggerId}
                    className="text-xs text-muted-foreground flex items-center gap-1.5"
                  >
                    <Key aria-hidden="true" className="h-3 w-3" />
                    Signing Key
                  </Label>
                  <Select
                    value={selectedKeyId}
                    onValueChange={(value) =>
                      dispatch({ type: "SET_SELECTED_KEY", payload: value })
                    }
                  >
                    <SelectTrigger id={ids.keyTriggerId} className="w-full">
                      <SelectValue placeholder="Select a key for signing" />
                    </SelectTrigger>
                    <SelectContent>
                      {keyPairs.map((key) => {
                        const detected = detectKeyPairAlgorithm(key);
                        return (
                          <SelectItem key={key.id} value={key.id}>
                            {key.name} ({detected ?? "Asymmetric"})
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                  {jwt &&
                    jwtMetadata?.algorithm &&
                    selectedKeyAlgorithm &&
                    jwtMetadata.algorithm !== selectedKeyAlgorithm && (
                      <p className="text-xs text-muted-foreground">
                        Re-signing will switch the signature algorithm from{" "}
                        <span className="font-mono font-medium text-foreground">
                          {jwtMetadata.algorithm}
                        </span>{" "}
                        to{" "}
                        <span className="font-mono font-medium text-foreground">
                          {selectedKeyAlgorithm}
                        </span>
                        .
                      </p>
                    )}
                </div>

                {/* Action Buttons */}
                <div className="ak-controls mt-4">
                  <Button
                    // aria-disabled (not disabled) keeps it focusable, so the reason below can be read.
                    onClick={() => canGenerate(status) && handleSign()}
                    aria-disabled={!canGenerate(status)}
                    aria-describedby={ids.statusId}
                    className="sign-button"
                  >
                    Generate Activation Key
                  </Button>
                </div>

                <div className="mt-3">
                  <SigningStatus
                    id={ids.statusId}
                    status={status}
                    onRevert={revertEdits}
                    canRevert={Boolean(jwt)}
                  />
                </div>

                {jwt && (
                  <div className="ak-output space-y-2">
                    {isDirty && (
                      <span
                        id={ids.staleId}
                        className="inline-flex items-center gap-1.5 rounded-sm bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300"
                      >
                        <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5" />
                        Outdated: generate to update
                      </span>
                    )}
                    <div className="relative">
                      <div
                        // Scrollable, so it must be reachable by keyboard.
                        role="region"
                        aria-label={
                          isDirty
                            ? "Generated activation key (outdated)"
                            : "Generated activation key"
                        }
                        tabIndex={0}
                        className={cn("ak-output-text", isDirty && "opacity-50")}
                        data-stale={isDirty}
                      >
                        {jwt}
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="ak-copy-button"
                        aria-label="Copy activation key"
                        aria-disabled={isDirty ? true : undefined}
                        aria-describedby={isDirty ? ids.staleId : undefined}
                        title={
                          isDirty
                            ? "Generate the key first: it does not include your edits"
                            : undefined
                        }
                        onClick={() => !isDirty && copyToClipboard(jwt)}
                      >
                        {showCopied ? (
                          <Check
                            aria-hidden="true"
                            className="h-4 w-4 text-green-600 dark:text-green-400"
                          />
                        ) : (
                          <Copy aria-hidden="true" className="h-4 w-4" />
                        )}
                      </Button>
                      <span role="status" className="sr-only">
                        {showCopied ? "Activation key copied" : ""}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
};

export default ActivationKeyEditor;
