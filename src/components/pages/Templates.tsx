import { useEffect, useRef, useState, type RefObject } from "react";
import { useNavigate } from "react-router-dom";
import { Card, CardContent } from "../ui/card";
import { Button } from "../ui/button";
import { PageHeader } from "../ui/page-header";
import { Plus, FileText, Download, Upload } from "lucide-react";
import { useTemplates, AkTemplate } from "../../hooks/use-templates";
import { useKeyPairs } from "../../hooks/use-key-pairs";
import { useToast } from "../../hooks/use-toast";
import { useConfirmedDelete } from "../../hooks/use-confirmed-delete";
import {
  exportTemplateToJson,
  exportTemplatesToJson,
  importTemplatesFromJson,
} from "../../utils/file-utils";
import { TemplateCard } from "../templates/TemplateCard";
import { TemplateForm, type TemplateFormValues } from "../templates/TemplateForm";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../ui/tooltip";

// Key for storing template to load in editor
export const PENDING_TEMPLATE_KEY = "pendingTemplateId";

const Templates = () => {
  const navigate = useNavigate();
  const { templates, addTemplate, updateTemplate, deleteTemplate, restoreDefaultTemplate } =
    useTemplates();
  const { keyPairs, getKeyPairById } = useKeyPairs();
  const { success, error: showError, confirm } = useToast();

  const [isAddingNew, setIsAddingNew] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Focus targets. A handler asks for a focus move; it runs after the next render,
  // when the target exists (or is enabled again).
  const importInputRef = useRef<HTMLInputElement>(null);
  const newButtonRef = useRef<HTMLButtonElement>(null);
  const addFormRef = useRef<HTMLDivElement>(null);
  const titleRefs = useRef(new Map<string, HTMLHeadingElement>());
  const editRefs = useRef(new Map<string, HTMLButtonElement>());
  const focusRequest = useRef<(() => void) | null>(null);
  useEffect(() => {
    const run = focusRequest.current;
    focusRequest.current = null;
    run?.();
  });
  const trackRef =
    <E extends HTMLElement>(refs: RefObject<Map<string, E>>, id: string) =>
    (el: E | null) => {
      if (el) refs.current.set(id, el);
      else refs.current.delete(id);
    };

  const closeNewForm = () => {
    setIsAddingNew(false);
    focusRequest.current = () => newButtonRef.current?.focus();
  };

  const handleCreate = (values: TemplateFormValues) => {
    try {
      addTemplate(values);
      success("Template created");
      closeNewForm();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Error saving template");
    }
  };

  // Closing the edit form sends focus back to the template's Edit button.
  const closeEditForm = (id: string) => {
    setEditingId(null);
    focusRequest.current = () => editRefs.current.get(id)?.focus();
  };

  const handleUpdate = (id: string, values: TemplateFormValues) => {
    updateTemplate(id, values);
    success("Template updated");
    closeEditForm(id);
  };

  // Runs only after the user confirms: move focus to the next template, else the previous, else the page controls.
  const removeTemplate = (id: string) => {
    const index = templates.findIndex((template) => template.id === id);
    const neighbor = templates[index + 1] ?? templates[index - 1];
    focusRequest.current = () => {
      const target = neighbor && titleRefs.current.get(neighbor.id);
      if (target) target.focus();
      else if (newButtonRef.current && !newButtonRef.current.disabled) newButtonRef.current.focus();
      else addFormRef.current?.querySelector<HTMLElement>("input, textarea")?.focus();
    };
    if (editingId === id) setEditingId(null);
    deleteTemplate(id);
  };

  const handleDelete = useConfirmedDelete(removeTemplate, {
    confirmMessage: "Delete this template?",
    successMessage: "Template deleted",
  });

  const handleRestoreExample = () => {
    restoreDefaultTemplate();
    success("Example template restored");
  };

  const copyToClipboard = async (activationKey: string, id: string) => {
    await navigator.clipboard.writeText(activationKey);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleExportAll = () => {
    try {
      exportTemplatesToJson(templates);
      success(
        `Exported ${templates.length} template${templates.length === 1 ? "" : "s"} to ak-templates.json`,
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : "Error exporting templates");
    }
  };

  const handleExportOne = (template: AkTemplate) => {
    try {
      exportTemplateToJson(template);
      success(`Exported template ${template.name}`);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Error exporting template");
    }
  };

  const handleImport = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      const imported = await importTemplatesFromJson(file);
      const existingByName = new Map(templates.map((t) => [t.name.toLowerCase(), t]));
      const conflicts = imported.filter((item) => existingByName.has(item.name.toLowerCase()));

      if (conflicts.length > 0) {
        const names = conflicts.map((c) => c.name).join(", ");
        const confirmed = await confirm(
          `Overwrite ${conflicts.length === 1 ? "existing template" : "existing templates"} (${names})?`,
        );
        if (!confirmed) {
          event.target.value = "";
          return;
        }
      }

      for (const item of imported) {
        const match = existingByName.get(item.name.toLowerCase());
        if (match) {
          updateTemplate(match.id, item);
        } else {
          const created = addTemplate(item);
          existingByName.set(created.name.toLowerCase(), created);
        }
      }

      success(
        imported.length === 1
          ? `Imported template ${imported[0].name}`
          : `Imported ${imported.length} templates`,
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : "Error importing templates");
    }

    event.target.value = "";
  };

  const loadInEditor = (templateId: string) => {
    localStorage.setItem(PENDING_TEMPLATE_KEY, templateId);
    navigate("/");
  };

  return (
    <TooltipProvider>
      <div>
        {/* Live region for the copy confirmation; it must exist before its text changes. */}
        <div role="status" className="sr-only">
          {copiedId
            ? `Activation key copied: ${templates.find((t) => t.id === copiedId)?.name ?? ""}`
            : ""}
        </div>
        <PageHeader
          title="Templates"
          description="Reusable activation key configurations"
          actions={
            <>
              <input
                ref={importInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleImport}
                className="hidden"
                id="import-templates"
                tabIndex={-1}
                aria-label="Templates JSON file"
              />
              <Tooltip delayDuration={0}>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    aria-label="Import templates from JSON"
                    onClick={() => importInputRef.current?.click()}
                  >
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    Import
                  </Button>
                </TooltipTrigger>
                <TooltipContent className="w-72">
                  <p className="text-xs">
                    Import one or more templates from an exported <code>.json</code> file.
                  </p>
                </TooltipContent>
              </Tooltip>
              <Tooltip delayDuration={0}>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    aria-label="Export all templates to JSON"
                    disabled={templates.length === 0}
                    onClick={handleExportAll}
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    Export
                  </Button>
                </TooltipTrigger>
                <TooltipContent className="w-72">
                  <p className="text-xs">
                    Download all templates as <code>ak-templates.json</code> to back up or share.
                  </p>
                </TooltipContent>
              </Tooltip>
              <Button
                ref={newButtonRef}
                onClick={() => setIsAddingNew(true)}
                disabled={isAddingNew}
                className="gap-2"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                New Template
              </Button>
            </>
          }
        />

        <p className="-mt-4 mb-6 max-w-3xl text-sm leading-relaxed text-muted-foreground">
          Build reusable activation key templates from product name, edition, and custom claims, or
          paste an existing JWT. Templates stay in your browser and can be imported or exported as
          JSON to share across devices. Keep templates expired so a saved draft cannot be
          distributed as an active licence by mistake.
        </p>

        {isAddingNew && (
          <Card className="mb-6 border-primary/20">
            <CardContent ref={addFormRef} className="pt-6">
              <TemplateForm
                mode="create"
                keyPairs={keyPairs}
                getKeyPairById={getKeyPairById}
                onSubmit={handleCreate}
                onCancel={closeNewForm}
              />
            </CardContent>
          </Card>
        )}

        {templates.length > 0 ? (
          <ul aria-label="Templates" className="list-none space-y-3 p-0">
            {templates.map((template) => {
              const isEditing = editingId === template.id;
              return (
                <li key={template.id}>
                  <Card className={isEditing ? "ring-1 ring-primary/30" : ""}>
                    <CardContent className="p-4">
                      {isEditing ? (
                        <TemplateForm
                          mode="edit"
                          template={template}
                          keyPairs={keyPairs}
                          getKeyPairById={getKeyPairById}
                          onSubmit={(values) => handleUpdate(template.id, values)}
                          onCancel={() => closeEditForm(template.id)}
                          onDelete={() => handleDelete(template.id)}
                        />
                      ) : (
                        <TemplateCard
                          template={template}
                          copied={copiedId === template.id}
                          titleRef={trackRef(titleRefs, template.id)}
                          editRef={trackRef(editRefs, template.id)}
                          onOpenInEditor={() => loadInEditor(template.id)}
                          onCopy={() => copyToClipboard(template.activationKey, template.id)}
                          onExport={() => handleExportOne(template)}
                          onEdit={() => setEditingId(template.id)}
                        />
                      )}
                    </CardContent>
                  </Card>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="text-center py-16">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-muted mb-4">
              <FileText className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
            </div>
            <h2 className="font-medium mb-1">No templates yet</h2>
            <p className="text-sm text-muted-foreground mb-4">
              Create templates for quick access to your activation key configurations.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button onClick={() => setIsAddingNew(true)} variant="outline" className="gap-2">
                <Plus className="h-4 w-4" aria-hidden="true" />
                Create your first template
              </Button>
              <Button onClick={handleRestoreExample} variant="ghost">
                Restore example template
              </Button>
            </div>
          </div>
        )}
      </div>
    </TooltipProvider>
  );
};

export default Templates;
