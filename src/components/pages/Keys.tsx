import React, { useEffect, useRef, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card";
import { Button } from "../ui/button";
import {
  Plus,
  ChevronDown,
  ChevronUp,
  Pencil,
  Trash2,
  Download,
  Upload,
  ChevronRight,
  Package,
} from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../ui/tooltip";
import { PageHeader } from "../ui/page-header";
import {
  ALGORITHM_INFO,
  isMlDsaAlgorithm,
  isVerifyOnlyKeyPair,
  KeyPair,
  type SupportedAlgorithm,
} from "../../types/activationKey";
import { KeyPairForm } from "../keys/key-pair-form";
import { clearChangedErrors } from "../keys/key-pair-errors";
import { KeyDisplay } from "../keys/key-display";
import { AlgorithmReferenceTable } from "../docs/AlgorithmReferenceTable";
import {
  validateKeyPair,
  hasValidationErrors,
  getFirstError,
  type KeyPairValidationErrors,
} from "../../utils/validation";
import {
  computePublicKeyFingerprint,
  detectKeyPairAlgorithm,
  generateKeyPair,
  verifyKeyPairMatch,
} from "../../utils/activationKey";
import {
  exportAllKeyPairsToZip,
  exportKeyPairToZip,
  importKeyBundleFromZip,
} from "../../utils/file-utils";
import { useKeyPairs } from "../../hooks/use-key-pairs";
import { useToast } from "../../hooks/use-toast";
import { useConfirmedDelete } from "../../hooks/use-confirmed-delete";
import { useCrudState } from "../../hooks/use-crud-state";
import "./Keys.css";

const EMPTY_KEY_PAIR: Omit<KeyPair, "id"> = {
  name: "",
  publicKey: "",
  privateKey: "",
  createdAt: "",
};

const KEY_MISMATCH_ERROR = "Public and private keys do not match";

const VerifyOnlyBadge = () => (
  <span className="shrink-0 rounded-sm border px-2 py-0.5 text-xs font-medium text-muted-foreground">
    Verify only
  </span>
);

/** Short SHA-256 fingerprint of a public key, shown once it resolves. */
const KeyFingerprint = ({ publicKey }: { publicKey: string }) => {
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setFingerprint(null);
    computePublicKeyFingerprint(publicKey).then(
      (value) => {
        if (!cancelled) setFingerprint(value);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [publicKey]);
  if (!fingerprint) return null;
  return (
    <p className="text-xs text-muted-foreground">
      Public key fingerprint: <code className="font-mono text-foreground">{fingerprint}</code>
    </p>
  );
};

const Keys = () => {
  const { keyPairs, addKeyPair, updateKeyPair, deleteKeyPair } = useKeyPairs();
  const { success, error: showError } = useToast();

  const {
    isAddingNew,
    newItem: newKeyPair,
    setNewItem: setNewKeyPair,
    startAdding,
    resetNew: resetNewKeyPair,
    editingId,
    editingItem: editingKeyPair,
    setEditingItem: setEditingKeyPair,
    toggleEdit,
    cancelEditing,
  } = useCrudState<KeyPair, Omit<KeyPair, "id">>({
    emptyItem: EMPTY_KEY_PAIR,
  });

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showSec1Info, setShowSec1Info] = useState(false);
  const [showAlgorithmsInfo, setShowAlgorithmsInfo] = useState(false);
  const [createErrors, setCreateErrors] = useState<KeyPairValidationErrors>({});
  const [editErrors, setEditErrors] = useState<KeyPairValidationErrors>({});
  const [createFailedSubmits, setCreateFailedSubmits] = useState(0);
  const [editFailedSubmits, setEditFailedSubmits] = useState(0);
  const [createVerifyOnly, setCreateVerifyOnly] = useState(false);
  const [editVerifyOnly, setEditVerifyOnly] = useState(false);

  // Focus targets. A handler asks for a focus move; it runs after the next render,
  // when the target exists (or is enabled again).
  const importInputRef = useRef<HTMLInputElement>(null);
  const newButtonRef = useRef<HTMLButtonElement>(null);
  const addFormRef = useRef<HTMLDivElement>(null);
  const toggleRefs = useRef(new Map<string, HTMLButtonElement>());
  const editRefs = useRef(new Map<string, HTMLButtonElement>());
  const focusRequest = useRef<(() => void) | null>(null);
  useEffect(() => {
    const run = focusRequest.current;
    focusRequest.current = null;
    run?.();
  });
  const trackRef =
    (refs: React.RefObject<Map<string, HTMLButtonElement>>, id: string) =>
    (el: HTMLButtonElement | null) => {
      if (el) refs.current.set(id, el);
      else refs.current.delete(id);
    };
  const focusNewButton = () => newButtonRef.current?.focus();

  const closeCreateForm = () => {
    resetNewKeyPair();
    setCreateErrors({});
    setCreateVerifyOnly(false);
    focusRequest.current = focusNewButton;
  };
  const closeEditForm = (id: string) => {
    cancelEditing();
    setEditErrors({});
    setEditVerifyOnly(false);
    focusRequest.current = () => editRefs.current.get(id)?.focus();
  };

  const handleSave = async () => {
    const trimmedKeyPair = {
      name: newKeyPair.name.trim(),
      publicKey: newKeyPair.publicKey.trim(),
      privateKey: createVerifyOnly ? "" : newKeyPair.privateKey.trim(),
    };

    const errors = validateKeyPair(trimmedKeyPair, { allowVerifyOnly: createVerifyOnly });
    if (!hasValidationErrors(errors) && !createVerifyOnly) {
      if (
        (await verifyKeyPairMatch(trimmedKeyPair.publicKey, trimmedKeyPair.privateKey)) === false
      ) {
        errors.privateKey = KEY_MISMATCH_ERROR;
      }
    }
    if (hasValidationErrors(errors)) {
      setCreateErrors(errors);
      setCreateFailedSubmits((n) => n + 1);
      showError(getFirstError(errors) ?? "Validation failed");
      return;
    }

    try {
      addKeyPair(trimmedKeyPair);
      success("Key pair created successfully");
      closeCreateForm();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Error saving key pair");
    }
  };

  // Runs only after the user confirms: move focus to the next card, else the previous, else the page controls.
  const removeKeyPair = (id: string) => {
    const index = keyPairs.findIndex((pair) => pair.id === id);
    const neighbor = keyPairs[index + 1] ?? keyPairs[index - 1];
    focusRequest.current = () => {
      const target = neighbor && toggleRefs.current.get(neighbor.id);
      if (target) target.focus();
      else if (newButtonRef.current && !newButtonRef.current.disabled) newButtonRef.current.focus();
      else addFormRef.current?.querySelector<HTMLElement>("input, textarea")?.focus();
    };
    if (expandedId === id) setExpandedId(null);
    if (editingId === id) cancelEditing();
    deleteKeyPair(id);
  };

  const handleDelete = useConfirmedDelete(removeKeyPair, {
    confirmMessage: "Are you sure you want to delete this key pair?",
    successMessage: "Key pair deleted",
  });

  const toggleExpand = (id: string) => {
    setExpandedId(expandedId === id ? null : id);
  };

  const handleUpdateKey = async () => {
    if (!editingKeyPair) return;

    const trimmedKeyPair = {
      name: editingKeyPair.name.trim(),
      publicKey: editingKeyPair.publicKey.trim(),
      privateKey: editVerifyOnly ? "" : editingKeyPair.privateKey.trim(),
    };

    const errors = validateKeyPair(trimmedKeyPair, { allowVerifyOnly: editVerifyOnly });
    if (!hasValidationErrors(errors) && !editVerifyOnly) {
      if (
        (await verifyKeyPairMatch(trimmedKeyPair.publicKey, trimmedKeyPair.privateKey)) === false
      ) {
        errors.privateKey = KEY_MISMATCH_ERROR;
      }
    }
    if (hasValidationErrors(errors)) {
      setEditErrors(errors);
      setEditFailedSubmits((n) => n + 1);
      showError(getFirstError(errors) ?? "Validation failed");
      return;
    }

    updateKeyPair(editingKeyPair.id, trimmedKeyPair);
    success("Key pair updated");
    closeEditForm(editingKeyPair.id);
  };

  const handleGenerateKeys = async (algorithm: SupportedAlgorithm = "ES512") => {
    try {
      const generatedPair = await generateKeyPair(algorithm);
      const currentName = newKeyPair.name.trim();
      const keepName = currentName && !/^Generated .+ Key Pair$/.test(currentName);
      setNewKeyPair({
        name: keepName ? newKeyPair.name : generatedPair.name,
        publicKey: generatedPair.publicKey,
        privateKey: generatedPair.privateKey,
        createdAt: generatedPair.createdAt,
      });
      setCreateErrors({});
      success("Keys generated successfully");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Error generating key pair");
    }
  };

  const handleExport = async (pair: KeyPair) => {
    try {
      await exportKeyPairToZip(pair);
      success(`Exported ${pair.name}.zip`);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Error exporting key pair");
    }
  };

  const handleExportAll = async () => {
    try {
      await exportAllKeyPairsToZip(keyPairs);
      success(`Exported ${keyPairs.length} key ${keyPairs.length === 1 ? "pair" : "pairs"}`);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Error exporting key pairs");
    }
  };

  /** Returns the validation error of an imported entry, or null when it can be saved. */
  const importProblem = async (pair: { name: string; publicKey: string; privateKey: string }) => {
    const errors = validateKeyPair(pair, { allowVerifyOnly: !pair.privateKey });
    if (hasValidationErrors(errors)) return getFirstError(errors) ?? "Validation failed";
    if (pair.privateKey && (await verifyKeyPairMatch(pair.publicKey, pair.privateKey)) === false) {
      return KEY_MISMATCH_ERROR;
    }
    return null;
  };

  const handleImport = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;

    try {
      const imported = await importKeyBundleFromZip(file);
      if (imported.length === 1) {
        const [importedPair] = imported;
        setNewKeyPair({ ...importedPair, createdAt: new Date().toISOString() });
        setCreateVerifyOnly(!importedPair.privateKey.trim());
        setCreateErrors({});
        startAdding();
        success("Key pair imported - review and save");
      } else {
        let count = 0;
        const skipped: string[] = [];
        for (const entry of imported) {
          const pair = {
            name: entry.name.trim(),
            publicKey: entry.publicKey.trim(),
            privateKey: entry.privateKey.trim(),
          };
          const problem = await importProblem(pair);
          if (problem) {
            skipped.push(`${entry.name} (${problem})`);
            continue;
          }
          addKeyPair(pair);
          count++;
        }
        if (count > 0) success(`Imported ${count} key ${count === 1 ? "pair" : "pairs"}`);
        if (skipped.length > 0) showError(`Skipped invalid key pairs: ${skipped.join("; ")}`);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Error importing key pair");
    }

    // Reset the input
    input.value = "";
  };

  return (
    <div>
      <PageHeader
        title="Keys Management"
        description="Create, import, and manage ES512 and post-quantum ML-DSA signing key pairs (PKCS#8 / SPKI PEM)."
        actions={
          <>
            <input
              ref={importInputRef}
              type="file"
              accept=".zip"
              onChange={handleImport}
              className="hidden"
              id="import-key"
              tabIndex={-1}
              aria-label="Key pair ZIP file"
            />
            <TooltipProvider>
              <Tooltip delayDuration={0}>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    aria-label="Import key pair from ZIP"
                    onClick={() => importInputRef.current?.click()}
                  >
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    Import
                  </Button>
                </TooltipTrigger>
                <TooltipContent className="w-80">
                  <div className="space-y-2">
                    <p className="font-medium">Import Key Pair</p>
                    <div className="text-sm">
                      <p>Upload a ZIP file containing:</p>
                      <ul className="list-disc list-inside mt-1">
                        <li>public_key.pem</li>
                        <li>private_key.pem (optional: verify-only without it)</li>
                      </ul>
                      <p>The key pair name will be taken from the ZIP filename.</p>
                      <p className="mt-1">
                        A bundle with one folder per key pair imports all of them.
                      </p>
                    </div>
                  </div>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <Button
              type="button"
              variant="outline"
              aria-label="Export all key pairs to ZIP"
              disabled={keyPairs.length === 0}
              onClick={handleExportAll}
            >
              <Package className="h-4 w-4" aria-hidden="true" />
              Export all
            </Button>
            <Button ref={newButtonRef} onClick={startAdding} disabled={isAddingNew}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              New key pair
            </Button>
          </>
        }
      />

      <div className="mt-2 mb-6 text-left">
        <button
          type="button"
          onClick={() => setShowSec1Info((prev) => !prev)}
          aria-expanded={showSec1Info}
          aria-controls="sec1-info"
          className="flex min-h-8 items-center gap-2 rounded-md text-sm text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ring-offset-background"
        >
          <ChevronRight
            aria-hidden="true"
            className={`h-4 w-4 transition-transform ${showSec1Info ? "rotate-90" : ""}`}
          />
          <span className="font-medium">Converting SEC1 PEM to PKCS#8</span>
        </button>

        {showSec1Info && (
          <div id="sec1-info" className="mt-2 p-4 bg-secondary/10 rounded-lg text-sm">
            <p className="mb-2">
              If you have a SEC1 PEM key (starting with "BEGIN EC PRIVATE KEY"), you can convert it
              to PKCS#8 format using this command:
            </p>
            <pre className=" p-3 pr-12 bg-muted border rounded-md font-mono text-sm break-all">
              openssl pkcs8 -topk8 -nocrypt -in sec1_ec_private_key.pem -out pkcs8_private_key.pem
            </pre>
          </div>
        )}
      </div>

      <div className="space-y-4">
        {isAddingNew && (
          <Card className="mb-6">
            <CardContent ref={addFormRef} className="pt-6 space-y-6">
              <KeyPairForm
                mode="create"
                keyPair={newKeyPair}
                errors={createErrors}
                failedSubmits={createFailedSubmits}
                onChange={(e) => {
                  setCreateErrors((prev) => clearChangedErrors(prev, newKeyPair, e));
                  setNewKeyPair(e as KeyPair);
                }}
                onSave={handleSave}
                onCancel={closeCreateForm}
                onGenerateKeys={handleGenerateKeys}
                verifyOnly={createVerifyOnly}
                onVerifyOnlyChange={(value) => {
                  setCreateVerifyOnly(value);
                  setCreateErrors((prev) => ({ ...prev, privateKey: undefined }));
                }}
                onDeriveError={showError}
              />
            </CardContent>
          </Card>
        )}

        {keyPairs.length > 0 && (
          <TooltipProvider>
            <ul aria-label="Key pairs" className="list-none space-y-4 p-0">
              {keyPairs.map((pair) => {
                const isEditing = editingId === pair.id;
                const isOpen = expandedId === pair.id || isEditing;
                const panelId = `key-details-${pair.id}`;
                const verifyOnly = isVerifyOnlyKeyPair(pair);
                const detectedAlg = detectKeyPairAlgorithm(pair);
                const algInfo = detectedAlg ? ALGORITHM_INFO[detectedAlg] : null;
                return (
                  <li key={pair.id}>
                    <Card>
                      <CardHeader className="flex-row items-center justify-between gap-2 space-y-0 px-4 py-3 sm:px-6">
                        <CardTitle as="h2" className="min-w-0 flex-1 text-xl leading-normal">
                          <button
                            type="button"
                            ref={trackRef(toggleRefs, pair.id)}
                            aria-expanded={isOpen}
                            aria-controls={panelId}
                            disabled={isEditing}
                            onClick={() => toggleExpand(pair.id)}
                            className="flex min-h-10 w-full items-center gap-3 rounded-md px-2 text-left transition-colors hover:bg-secondary/10 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ring-offset-background"
                          >
                            {isOpen ? (
                              <ChevronUp className="h-5 w-5 shrink-0" aria-hidden="true" />
                            ) : (
                              <ChevronDown className="h-5 w-5 shrink-0" aria-hidden="true" />
                            )}
                            <span className="truncate">{pair.name}</span>
                          </button>
                        </CardTitle>

                        {detectedAlg && (
                          <span
                            className={
                              isMlDsaAlgorithm(detectedAlg)
                                ? "shrink-0 rounded-sm bg-primary/10 px-2 py-0.5 font-mono text-xs font-medium text-primary"
                                : "shrink-0 rounded-sm bg-muted px-2 py-0.5 font-mono text-xs font-medium text-muted-foreground"
                            }
                          >
                            {detectedAlg}
                          </span>
                        )}
                        {verifyOnly && <VerifyOnlyBadge />}

                        <div className="flex shrink-0 gap-1">
                          <Tooltip delayDuration={0}>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={`Export key pair ${pair.name}`}
                                onClick={() => handleExport(pair)}
                              >
                                <Download className="h-5 w-5" aria-hidden="true" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent className="w-80">
                              <div className="space-y-2">
                                <p className="font-medium">Export Key Pair</p>
                                <div className="text-sm">
                                  <p>Downloads '{pair.name}.zip' containing:</p>
                                  <ul className="list-disc list-inside mt-1">
                                    <li>public_key.pem</li>
                                    <li>private_key.pem</li>
                                  </ul>
                                </div>
                              </div>
                            </TooltipContent>
                          </Tooltip>
                          {isEditing && (
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Delete key pair ${pair.name}`}
                              onClick={() => handleDelete(pair.id)}
                            >
                              <Trash2 className="h-5 w-5" aria-hidden="true" />
                            </Button>
                          )}
                          <Button
                            ref={trackRef(editRefs, pair.id)}
                            variant="ghost"
                            size="icon"
                            aria-label={`Edit key pair ${pair.name}`}
                            aria-pressed={isEditing}
                            onClick={() => {
                              setEditErrors({});
                              setEditVerifyOnly(isVerifyOnlyKeyPair(pair));
                              toggleEdit(pair);
                            }}
                          >
                            <Pencil
                              className={`h-5 w-5 ${isEditing ? "text-primary" : ""}`}
                              aria-hidden="true"
                            />
                          </Button>
                        </div>
                      </CardHeader>
                      {isOpen && (
                        <CardContent id={panelId} className="space-y-4 px-6 py-4">
                          {isEditing ? (
                            <KeyPairForm
                              mode="edit"
                              keyPair={editingKeyPair || {}}
                              errors={editErrors}
                              failedSubmits={editFailedSubmits}
                              onChange={(e) => {
                                setEditErrors((prev) =>
                                  clearChangedErrors(prev, editingKeyPair ?? {}, e),
                                );
                                setEditingKeyPair((prev) => (prev ? { ...prev, ...e } : null));
                              }}
                              onSave={handleUpdateKey}
                              onCancel={() => closeEditForm(pair.id)}
                              verifyOnly={editVerifyOnly}
                              onVerifyOnlyChange={(value) => {
                                setEditVerifyOnly(value);
                                setEditErrors((prev) => ({ ...prev, privateKey: undefined }));
                              }}
                              onDeriveError={showError}
                            />
                          ) : (
                            <>
                              {algInfo && (
                                <p className="text-xs text-muted-foreground">
                                  <span className="font-mono font-medium text-foreground">
                                    {algInfo.id}
                                  </span>{" "}
                                  · {algInfo.family} · {algInfo.standard} · {algInfo.securityLevel}
                                </p>
                              )}
                              <KeyFingerprint publicKey={pair.publicKey} />
                              <div className="mb-12">
                                <KeyDisplay
                                  label="Public Key (PEM)"
                                  kind="public"
                                  value={pair.publicKey}
                                />
                              </div>
                              {verifyOnly ? (
                                <p className="text-sm text-muted-foreground">
                                  Verify-only key: no private key is stored, so it cannot sign.
                                </p>
                              ) : (
                                <KeyDisplay
                                  label="Private Key (PEM)"
                                  kind="private"
                                  value={pair.privateKey}
                                />
                              )}
                            </>
                          )}
                        </CardContent>
                      )}
                    </Card>
                  </li>
                );
              })}
            </ul>
          </TooltipProvider>
        )}
      </div>

      <div className="mt-8 border-t pt-6 text-left">
        <button
          type="button"
          onClick={() => setShowAlgorithmsInfo((prev) => !prev)}
          aria-expanded={showAlgorithmsInfo}
          aria-controls="algorithms-info"
          className="flex min-h-8 items-center gap-2 rounded-md text-sm text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ring-offset-background"
        >
          <ChevronRight
            aria-hidden="true"
            className={`h-4 w-4 transition-transform ${showAlgorithmsInfo ? "rotate-90" : ""}`}
          />
          <span className="font-medium">Supported algorithms, PEM formats &amp; storage</span>
        </button>

        {showAlgorithmsInfo && (
          <div
            id="algorithms-info"
            className="mt-3 space-y-4 rounded-lg border bg-card/60 p-4 text-sm text-muted-foreground sm:p-5"
          >
            <div className="space-y-2 text-xs leading-relaxed">
              <p>
                <strong className="font-medium text-foreground">Local-only storage:</strong> Key
                pairs are generated in your browser and saved only in{" "}
                <code className="font-mono">localStorage</code>. Export important key pairs as ZIP
                archives before clearing site data.
              </p>
              <p>
                <strong className="font-medium text-foreground">Standard PEM encoding:</strong> Both{" "}
                <code className="font-mono">ES512</code> and{" "}
                <code className="font-mono">ML-DSA</code> keys use standard{" "}
                <code className="font-mono">SPKI</code> (
                <code className="font-mono">PUBLIC KEY</code>) and{" "}
                <code className="font-mono">PKCS#8</code> (
                <code className="font-mono">PRIVATE KEY</code>) PEM files. Generated ML-DSA private
                keys use the compact{" "}
                <strong className="font-medium text-foreground">RFC 9881</strong> 32-byte seed form;
                imported keys also accept expanded-key and composite RFC 9881 encodings (compatible
                with OpenSSL 3.5+, Node.js, and Java/BouncyCastle).
              </p>
              <p>
                <strong className="font-medium text-foreground">How keys are used:</strong> Ship the{" "}
                <code className="font-mono">public_key.pem</code> with the product for offline JWT
                verification. Keep <code className="font-mono">private_key.pem</code> secret to sign
                activation keys in the Editor.
              </p>
            </div>
            <div className="border-t pt-4">
              <AlgorithmReferenceTable />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default Keys;
