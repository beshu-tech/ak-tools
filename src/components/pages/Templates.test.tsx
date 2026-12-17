import * as jose from "jose";
import { act, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { Route, Routes, useLocation } from "react-router-dom";
import Templates, { PENDING_TEMPLATE_KEY } from "./Templates";
import {
  fakeToken,
  makeKeyPair,
  seedKeyPairs,
  seedTemplates,
  signToken,
} from "../../test/fixtures";
import { renderApp } from "../../test/render";
import type { KeyPair } from "../../types/activationKey";
import type { AkTemplate } from "../../hooks/use-templates";
import { generateKeyPair, validateJWTSignature } from "../../utils/activationKey";

const DEFAULT_ID = "default-anaphora-free";

let keyPair: KeyPair;
let activeKey: string; // expires 15 Jun 2031 (noon UTC, so the local date is the same in every timezone)
let expiredKey: string; // expired 15 Jun 2001
let noExpiryKey: string;

const noon = (year: number) => Date.UTC(year, 5, 15, 12) / 1000;

beforeAll(async () => {
  keyPair = await makeKeyPair();
  activeKey = await signToken(keyPair, { sub: "a" }, { exp: noon(2031), iat: noon(2020) });
  expiredKey = await signToken(keyPair, { sub: "b" }, { exp: noon(2001), iat: noon(2000) });
  noExpiryKey = await signToken(keyPair, { sub: "c" }, { iat: noon(2020) });
});

const tpl = (
  id: string,
  name: string,
  activationKey: string,
  description?: string,
): AkTemplate => ({
  id,
  name,
  description,
  activationKey,
  createdAt: new Date().toISOString(),
});

const stored = (): AkTemplate[] => JSON.parse(localStorage.getItem("akTemplates") ?? "[]");

const cardOf = (name: string) =>
  screen.getByText(name).closest('[data-slot="card"]') as HTMLElement;
const edit = (name: string) => screen.getByRole("button", { name: `Edit template ${name}` });
const copy = (name: string) =>
  screen.getByRole("button", { name: `Copy activation key of ${name}` });
const openInEditor = (name: string) =>
  screen.getByRole("button", { name: `Open template ${name} in the editor` });
const titleOf = (name: string) => screen.getByRole("heading", { level: 2, name });

const LocationProbe = () => <div data-testid="location">{useLocation().pathname}</div>;
const renderTemplates = () =>
  renderApp(
    <>
      <LocationProbe />
      <Routes>
        <Route path="/" element={<div>editor route</div>} />
        <Route path="/templates" element={<Templates />} />
      </Routes>
    </>,
    { route: "/templates" },
  );

const openNewForm = async (user: ReturnType<typeof renderApp>["user"]) =>
  user.click(screen.getByRole("button", { name: /New Template/ }));

const openPasteForm = async (user: ReturnType<typeof renderApp>["user"]) => {
  await openNewForm(user);
  await user.click(screen.getByRole("button", { name: "Paste JWT" }));
};

const paste = async (user: ReturnType<typeof renderApp>["user"], el: HTMLElement, text: string) => {
  await user.click(el);
  await user.paste(text);
};

describe("Templates page", () => {
  describe("list", () => {
    it("seeds the default template on first load and persists it", async () => {
      renderTemplates();
      expect(await screen.findByText("Anaphora Free Edition")).toBeInTheDocument();
      expect(
        screen.getByText("Example activation key for Anaphora Free edition"),
      ).toBeInTheDocument();
      await waitFor(() => expect(stored().map((t) => t.id)).toEqual([DEFAULT_ID]));
    });

    it("shows stored templates instead of the default", () => {
      seedTemplates([tpl("1", "Mine", activeKey, "my description")]);
      renderTemplates();
      expect(screen.getByText("Mine")).toBeInTheDocument();
      expect(screen.getByText("my description")).toBeInTheDocument();
      expect(screen.queryByText("Anaphora Free Edition")).not.toBeInTheDocument();
    });

    it("without a description shows algorithm and expiry date", () => {
      seedTemplates([tpl("1", "Active one", activeKey)]);
      renderTemplates();
      expect(screen.getByText(/ES512 · Expires Jun 15, 2031/)).toBeInTheDocument();
    });

    it("shows product, edition, algorithm and expiry alongside the description", async () => {
      const rich = await signToken(
        keyPair,
        { aud: "ReadonlyREST", license: { edition: "ent", edition_name: "Enterprise" } },
        { exp: noon(2031), iat: noon(2020) },
      );
      seedTemplates([tpl("1", "Rich", rich, "my description")]);
      renderTemplates();
      const card = cardOf("Rich");
      expect(within(card).getByText("my description")).toBeInTheDocument();
      expect(within(card).getByText("ReadonlyREST")).toBeInTheDocument();
      expect(within(card).getByText("Enterprise")).toBeInTheDocument();
      expect(within(card).getByText(/ES512 · Expires Jun 15, 2031/)).toBeInTheDocument();
    });

    it("falls back to the edition id and omits pills for missing claims", async () => {
      const partial = await signToken(
        keyPair,
        { license: { edition: "ent" } },
        { exp: noon(2001), iat: noon(2000) },
      );
      seedTemplates([tpl("1", "Partial", partial), tpl("2", "Bare", activeKey)]);
      renderTemplates();
      expect(within(cardOf("Partial")).getByText("ent")).toBeInTheDocument();
      expect(
        within(cardOf("Partial")).getByText(/ES512 · Expired Jun 15, 2001/),
      ).toBeInTheDocument();
      expect(within(cardOf("Bare")).queryByText("ent")).not.toBeInTheDocument();
      expect(within(cardOf("Bare")).getByText(/ES512 · Expires Jun 15, 2031/)).toBeInTheDocument();
    });

    it('marks expired keys as "Expired" and omits the "Active" badge', () => {
      seedTemplates([tpl("1", "Old one", expiredKey), tpl("2", "Live one", activeKey)]);
      renderTemplates();
      expect(screen.getByText(/ES512 · Expired Jun 15, 2001/)).toBeInTheDocument();
      // only the non-expired template carries the "Active" warning badge
      expect(screen.getAllByText("Active")).toHaveLength(1);
      expect(within(cardOf("Live one")).getByText("Active")).toBeInTheDocument();
      expect(within(cardOf("Old one")).queryByText("Active")).not.toBeInTheDocument();
    });

    it('shows "No expiry" for keys without exp', () => {
      seedTemplates([tpl("1", "Forever", noExpiryKey)]);
      renderTemplates();
      expect(screen.getByText(/ES512 · Expires No expiry/)).toBeInTheDocument();
    });

    it('shows "Invalid" for garbage activation keys instead of crashing', () => {
      seedTemplates([tpl("1", "Broken", "this is not a jwt")]);
      renderTemplates();
      expect(screen.getByText("Broken")).toBeInTheDocument();
      expect(screen.getByText(/Invalid ·/)).toBeInTheDocument();
    });

    it("shows the algorithm from the header for non-ES512 tokens", () => {
      const hs = fakeToken({ alg: "HS256", typ: "JWT" }, { exp: noon(2031) });
      seedTemplates([tpl("1", "HMAC", hs)]);
      renderTemplates();
      expect(screen.getByText(/HS256 · Expires Jun 15, 2031/)).toBeInTheDocument();
    });
  });

  describe("add", () => {
    it('opens the form (disabling "New Template") and cancels it', async () => {
      seedTemplates([tpl("1", "Mine", activeKey)]);
      const { user } = renderTemplates();
      await openNewForm(user);
      expect(screen.getByLabelText("Name")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /New Template/ })).toBeDisabled();

      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /New Template/ })).toBeEnabled();
    });

    it("requires a name", async () => {
      seedTemplates([tpl("1", "Mine", activeKey)]);
      const { user } = renderTemplates();
      await openPasteForm(user);
      await paste(user, screen.getByLabelText("Activation Key"), activeKey);
      await user.click(screen.getByRole("button", { name: "Create Template" }));

      expect(await screen.findByText("Name is required")).toBeInTheDocument();
      expect(stored()).toHaveLength(1);
    });

    it("rejects an empty activation key with a verbose message", async () => {
      seedTemplates([tpl("1", "Mine", activeKey)]);
      const { user } = renderTemplates();
      await openPasteForm(user);
      await user.type(screen.getByLabelText("Name"), "New");
      await user.click(screen.getByRole("button", { name: "Create Template" }));

      expect((await screen.findAllByText(/Activation key is required/)).length).toBeGreaterThan(0);
      expect(
        screen.getAllByText("Please paste a valid activation key in the input field.", {
          exact: false,
        }).length,
      ).toBeGreaterThan(0);
      expect(stored()).toHaveLength(1);
    });

    it.each([
      [
        "wrong number of parts",
        "abc.def",
        "Invalid activation key structure",
        /Expected 3 parts.*found 2 parts/,
      ],
      [
        "undecodable header",
        "!!!.e30.sig",
        "Invalid activation key header",
        /header section could not be decoded/,
      ],
      [
        "header without alg",
        fakeToken({ typ: "JWT" }, {}),
        "Missing algorithm in header",
        /missing the "alg"/,
      ],
      [
        "wrong typ",
        fakeToken({ alg: "ES512", typ: "XYZ" }, {}),
        "Invalid token type in header",
        /Expected type "JWT" but found "XYZ"/,
      ],
      [
        "undecodable payload",
        `${fakeToken({ alg: "ES512" }, {}).split(".")[0]}.%%%.sig`,
        "Invalid activation key payload",
        /payload section could not be decoded/,
      ],
      [
        "missing signature",
        fakeToken({ alg: "ES512" }, {}, ""),
        "Missing signature",
        /signature section is missing/,
      ],
    ])("explains why an AK is invalid: %s", async (_label, ak, message, details) => {
      seedTemplates([tpl("1", "Mine", activeKey)]);
      const { user } = renderTemplates();
      await openPasteForm(user);
      await user.type(screen.getByLabelText("Name"), "New");
      await paste(user, screen.getByLabelText("Activation Key"), ak);
      await user.click(screen.getByRole("button", { name: "Create Template" }));

      // shown both inline and in the error toast
      expect((await screen.findAllByText(message, { exact: false })).length).toBeGreaterThan(0);
      expect(screen.getAllByText(details).length).toBeGreaterThan(0);
      expect(stored()).toHaveLength(1);
    });

    it("validates on blur and re-validates live once touched", async () => {
      const { user } = renderTemplates();
      await openPasteForm(user);
      const ak = screen.getByLabelText("Activation Key");
      await paste(user, ak, "only.two");
      await user.tab(); // blur
      expect(await screen.findByText("Invalid activation key structure")).toBeInTheDocument();

      await user.clear(ak);
      await paste(user, ak, activeKey);
      await waitFor(() =>
        expect(screen.queryByText("Invalid activation key structure")).not.toBeInTheDocument(),
      );
    });

    it("saves a valid template trimmed, persists it and resets the form", async () => {
      const { user } = renderTemplates();
      await screen.findByText("Anaphora Free Edition");
      await openPasteForm(user);
      await user.type(screen.getByLabelText("Name"), "  Enterprise  ");
      await user.type(screen.getByLabelText(/Description/), "  big customer ");
      await paste(user, screen.getByLabelText("Activation Key"), `  ${activeKey}\n`);
      await user.click(screen.getByRole("button", { name: "Create Template" }));

      expect(await screen.findByText("Template created")).toBeInTheDocument();
      expect(screen.getByText("Enterprise")).toBeInTheDocument();
      expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();

      const saved = stored().find((t) => t.name === "Enterprise")!;
      expect(saved).toMatchObject({ description: "big customer", activationKey: activeKey });
      expect(saved.id).toBeTruthy();
      expect(stored()).toHaveLength(2);

      // reopening the form shows empty fields
      await openPasteForm(user);
      expect(screen.getByLabelText("Name")).toHaveValue("");
      expect(screen.getByLabelText("Activation Key")).toHaveValue("");
    });
  });

  describe("build from claims", () => {
    it("builds and signs a template with product name, edition, custom claims and ML-DSA key", async () => {
      const pqKey = await generateKeyPair("ML-DSA-65");
      pqKey.name = "PQ Template Key";
      seedKeyPairs([pqKey]);
      const { user } = renderTemplates();

      await openNewForm(user);
      await user.type(screen.getByLabelText("Name"), "ROR Enterprise PQ");
      await user.click(screen.getByRole("button", { name: "ReadonlyREST" }));
      await user.click(screen.getByRole("combobox", { name: "Edition" }));
      await user.click(await screen.findByRole("option", { name: /Enterprise/ }));
      await user.click(screen.getByLabelText("Trial"));

      await user.click(screen.getByRole("button", { name: /Add claim/ }));
      await user.type(screen.getByLabelText("Claim 1 name"), "max_nodes");
      await user.type(screen.getByLabelText("Claim 1 value"), "16");

      await user.click(screen.getByRole("button", { name: "Create Template" }));
      expect(await screen.findByText("Template created")).toBeInTheDocument();

      const saved = stored().find((t) => t.name === "ROR Enterprise PQ")!;
      expect(jose.decodeProtectedHeader(saved.activationKey).alg).toBe("ML-DSA-65");
      expect(jose.decodeJwt(saved.activationKey)).toMatchObject({
        aud: "ReadonlyREST",
        max_nodes: 16,
        license: { edition: "ent", edition_name: "Enterprise", isTrial: true },
      });
      // Expired by default (valid signature, expired timestamp)
      const check = await validateJWTSignature(saved.activationKey, pqKey);
      expect(check.errors?.expired).toBe(true);
      expect(check.errors?.signature).toBe(false);
    });

    it("builds an unsigned draft template when no signing keys exist", async () => {
      const { user } = renderTemplates();
      await openNewForm(user);
      await user.type(screen.getByLabelText("Name"), "Custom Product Draft");
      const product = screen.getByLabelText("Product name (aud)");
      await user.clear(product);
      await user.type(product, "CustomApp");
      await user.click(screen.getByRole("button", { name: "Create Template" }));

      expect(await screen.findByText("Template created")).toBeInTheDocument();
      const saved = stored().find((t) => t.name === "Custom Product Draft")!;
      expect(jose.decodeProtectedHeader(saved.activationKey).alg).toBe("ML-DSA-65");
      expect(jose.decodeJwt(saved.activationKey).aud).toBe("CustomApp");
    });

    it("rejects building a template without a product name", async () => {
      seedTemplates([tpl("1", "Mine", activeKey)]);
      const { user } = renderTemplates();
      await openNewForm(user);
      await user.type(screen.getByLabelText("Name"), "No Product");
      await user.clear(screen.getByLabelText("Product name (aud)"));
      await user.click(screen.getByRole("button", { name: "Create Template" }));

      expect((await screen.findAllByText("Product name is required")).length).toBeGreaterThan(0);
      expect(stored()).toHaveLength(1);
    });

    it("edits an existing template visually via Edit claims", async () => {
      seedTemplates([tpl("1", "Alpha", activeKey, "first")]);
      const { user } = renderTemplates();
      await user.click(edit("Alpha"));
      await user.click(screen.getByRole("button", { name: "Edit claims" }));

      const product = screen.getByLabelText("Product name (aud)");
      await user.clear(product);
      await user.type(product, "ReadonlyREST");
      await user.click(screen.getByRole("button", { name: /Add claim/ }));
      await user.type(screen.getByLabelText("Claim 1 name"), "seat_limit");
      await user.type(screen.getByLabelText("Claim 1 value"), "25");

      await user.click(screen.getByRole("button", { name: "Save Changes" }));
      expect(await screen.findByText("Template updated")).toBeInTheDocument();

      const updated = stored().find((t) => t.id === "1")!;
      expect(jose.decodeJwt(updated.activationKey)).toMatchObject({
        aud: "ReadonlyREST",
        seat_limit: 25,
      });
    });
  });

  describe("edit", () => {
    const startEdit = async () => {
      seedTemplates([
        tpl("1", "Alpha", activeKey, "first"),
        tpl("2", "Beta", expiredKey, "second"),
      ]);
      const view = renderTemplates();
      await view.user.click(edit("Alpha"));
      return view;
    };

    it("pre-fills the form from the template", async () => {
      await startEdit();
      expect(screen.getByLabelText("Name")).toHaveValue("Alpha");
      expect(screen.getByLabelText("Description")).toHaveValue("first");
      expect(screen.getByLabelText("Activation Key")).toHaveValue(activeKey);
    });

    it("saves changes and persists them without touching other templates", async () => {
      const { user } = await startEdit();
      const name = screen.getByLabelText("Name");
      await user.clear(name);
      await user.type(name, "Alpha 2");
      await user.click(screen.getByRole("button", { name: "Save Changes" }));

      expect(await screen.findByText("Template updated")).toBeInTheDocument();
      expect(screen.getByText("Alpha 2")).toBeInTheDocument();
      expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
      const byId = Object.fromEntries(stored().map((t) => [t.id, t]));
      expect(byId["1"]).toMatchObject({
        name: "Alpha 2",
        description: "first",
        activationKey: activeKey,
      });
      expect(byId["2"]).toMatchObject({ name: "Beta", description: "second" });
    });

    it("rejects an empty name", async () => {
      const { user } = await startEdit();
      await user.clear(screen.getByLabelText("Name"));
      await user.click(screen.getByRole("button", { name: "Save Changes" }));
      expect(await screen.findByText("Name is required")).toBeInTheDocument();
      expect(stored().find((t) => t.id === "1")!.name).toBe("Alpha");
    });

    it("rejects an invalid activation key and keeps the stored one", async () => {
      const { user } = await startEdit();
      const ak = screen.getByLabelText("Activation Key");
      await user.clear(ak);
      await paste(user, ak, "broken");
      await user.click(screen.getByRole("button", { name: "Save Changes" }));

      expect(
        (await screen.findAllByText("Invalid activation key structure", { exact: false })).length,
      ).toBeGreaterThan(0);
      expect(stored().find((t) => t.id === "1")!.activationKey).toBe(activeKey);
    });

    it("cancel discards edits", async () => {
      const { user } = await startEdit();
      await user.type(screen.getByLabelText("Name"), " changed");
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.getByText("Alpha")).toBeInTheDocument();
      expect(stored().find((t) => t.id === "1")!.name).toBe("Alpha");
    });

    it("opening another template's editor replaces the open form", async () => {
      const { user } = await startEdit();
      expect(screen.getByLabelText("Name")).toHaveValue("Alpha");
      await user.click(edit("Beta")); // only Beta's pencil is left in view mode
      expect(screen.getByLabelText("Name")).toHaveValue("Beta");
    });
  });

  describe("delete", () => {
    const openEdit = async () => {
      seedTemplates([
        tpl("1", "Alpha", activeKey, "first"),
        tpl("2", "Beta", expiredKey, "second"),
      ]);
      const view = renderTemplates();
      await view.user.click(edit("Alpha"));
      await view.user.click(screen.getByRole("button", { name: /Delete/ }));
      return view;
    };

    it("asks for confirmation and deletes on Confirm", async () => {
      const { user } = await openEdit();
      expect(screen.getByText("Delete this template?")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Confirm" }));

      expect(await screen.findByText("Template deleted")).toBeInTheDocument();
      expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
      expect(stored().map((t) => t.id)).toEqual(["2"]);
    });

    it("keeps the template when the confirmation is declined", async () => {
      const { user } = await openEdit();
      const dialog = screen.getByText("Delete this template?").parentElement!;
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

      await waitFor(() =>
        expect(screen.queryByText("Delete this template?")).not.toBeInTheDocument(),
      );
      expect(stored()).toHaveLength(2);
      expect(screen.getByLabelText("Name")).toHaveValue("Alpha"); // still editing
    });

    it("shows the empty state after the last template is deleted", async () => {
      seedTemplates([tpl("1", "Alpha", activeKey, "first")]);
      const { user } = renderTemplates();
      await user.click(edit("Alpha"));
      await user.click(screen.getByRole("button", { name: /Delete/ }));
      await user.click(screen.getByRole("button", { name: "Confirm" }));

      expect(await screen.findByText("No templates yet")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: /Create your first template/ }));
      expect(screen.getByLabelText("Name")).toBeInTheDocument();
    });

    it("stays empty on reload after everything was deleted, and restores the example on demand", async () => {
      seedTemplates([tpl("1", "Alpha", activeKey, "first")]);
      const first = renderTemplates();
      await first.user.click(edit("Alpha"));
      await first.user.click(screen.getByRole("button", { name: /Delete/ }));
      await first.user.click(screen.getByRole("button", { name: "Confirm" }));
      await screen.findByText("No templates yet");
      first.unmount();

      const second = renderTemplates();
      expect(await screen.findByText("No templates yet")).toBeInTheDocument();
      expect(screen.queryByText("Anaphora Free Edition")).not.toBeInTheDocument();

      await second.user.click(screen.getByRole("button", { name: "Restore example template" }));
      expect(await screen.findByText("Example template restored")).toBeInTheDocument();
      expect(screen.getByText("Anaphora Free Edition")).toBeInTheDocument();
      expect(stored().map((t) => t.name)).toEqual(["Anaphora Free Edition"]);
    });
  });

  describe("copy", () => {
    it("copies the activation key to the clipboard and shows a confirmation icon for 2s", async () => {
      seedTemplates([tpl("1", "Alpha", activeKey, "first")]);
      const { user } = renderTemplates();
      expect(document.querySelector('svg[class*="lucide-check"]')).toBeNull();

      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        await user.click(copy("Alpha"));
        expect(await navigator.clipboard.readText()).toBe(activeKey);
        expect(document.querySelector('svg[class*="lucide-check"]')).not.toBeNull();

        await act(async () => {
          vi.advanceTimersByTime(2100);
        });
        expect(document.querySelector('svg[class*="lucide-check"]')).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("open in editor", () => {
    it('stores the pending template id and navigates to "/"', async () => {
      seedTemplates([tpl("tpl-42", "Alpha", activeKey, "first")]);
      const { user } = renderTemplates();
      expect(screen.getByTestId("location")).toHaveTextContent("/templates");

      await user.click(openInEditor("Alpha"));

      expect(localStorage.getItem(PENDING_TEMPLATE_KEY)).toBe("tpl-42");
      expect(PENDING_TEMPLATE_KEY).toBe("pendingTemplateId");
      expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
      expect(screen.getByText("editor route")).toBeInTheDocument();
    });
  });

  describe("export & import", () => {
    const fileInput = () => document.getElementById("import-templates") as HTMLInputElement;

    const jsonFile = (data: unknown, name = "templates.json") =>
      new File([JSON.stringify(data)], name, { type: "application/json" });

    it("exports all templates and a single template as JSON", async () => {
      seedTemplates([tpl("1", "Alpha", activeKey, "first"), tpl("2", "Beta", expiredKey)]);
      const blobs: Blob[] = [];
      const downloads: string[] = [];
      URL.createObjectURL = vi.fn((blob: Blob) => {
        blobs.push(blob);
        return "blob:tpl";
      });
      URL.revokeObjectURL = vi.fn();
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        downloads.push(this.download);
      });

      const { user } = renderTemplates();
      await user.click(screen.getByRole("button", { name: "Export all templates to JSON" }));
      expect(
        await screen.findByText("Exported 2 templates to ak-templates.json"),
      ).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Export template Alpha" }));
      expect(await screen.findByText("Exported template Alpha")).toBeInTheDocument();

      expect(downloads).toEqual(["ak-templates.json", "Alpha.ak-template.json"]);
      const allBundle = JSON.parse(await blobs[0].text());
      expect(allBundle.templates).toHaveLength(2);
      const singleBundle = JSON.parse(await blobs[1].text());
      expect(singleBundle.templates).toEqual([
        { name: "Alpha", description: "first", activationKey: activeKey },
      ]);
      clickSpy.mockRestore();
    });

    it("imports new templates from a JSON file", async () => {
      seedTemplates([tpl("1", "Alpha", activeKey)]);
      const { user } = renderTemplates();

      const file = jsonFile({
        version: 1,
        templates: [
          { name: "Beta", description: "imported", activationKey: expiredKey },
          { name: "Gamma", activationKey: noExpiryKey },
        ],
      });
      await user.upload(fileInput(), file);

      expect(await screen.findByText("Imported 2 templates")).toBeInTheDocument();
      expect(screen.getByText("Beta")).toBeInTheDocument();
      expect(screen.getByText("Gamma")).toBeInTheDocument();
      expect(stored()).toHaveLength(3);
    });

    it("asks before overwriting conflicting template names on import", async () => {
      seedTemplates([tpl("1", "Alpha", activeKey, "original")]);
      const { user } = renderTemplates();

      const file = jsonFile({
        version: 1,
        templates: [{ name: "Alpha", description: "updated", activationKey: expiredKey }],
      });

      // Decline first
      await user.upload(fileInput(), file);
      const prompt = await screen.findByText(/Overwrite existing template \(Alpha\)\?/);
      await user.click(within(prompt.parentElement!).getByRole("button", { name: "Cancel" }));
      expect(stored()[0].description).toBe("original");

      // Confirm second
      await user.upload(fileInput(), file);
      await screen.findByText(/Overwrite existing template \(Alpha\)\?/);
      await user.click(screen.getByRole("button", { name: "Confirm" }));
      expect(await screen.findByText("Imported template Alpha")).toBeInTheDocument();
      expect(stored()).toHaveLength(1);
      expect(stored()[0]).toMatchObject({
        id: "1",
        description: "updated",
        activationKey: expiredKey,
      });
    });

    it("shows an error toast for invalid JSON files and changes nothing", async () => {
      seedTemplates([tpl("1", "Alpha", activeKey)]);
      const { user } = renderTemplates();
      await user.upload(
        fileInput(),
        new File(["not json"], "bad.json", { type: "application/json" }),
      );
      expect(await screen.findByText(/Invalid JSON file/)).toBeInTheDocument();
      expect(stored()).toHaveLength(1);
    });
  });
});

describe("Templates page accessibility", () => {
  const two = () =>
    seedTemplates([tpl("1", "Alpha", activeKey, "first"), tpl("2", "Beta", expiredKey, "second")]);

  describe("names, headings and list", () => {
    it("gives every icon button a name that says the action and the template", () => {
      two();
      renderTemplates();
      for (const name of ["Alpha", "Beta"]) {
        expect(openInEditor(name)).toBeInTheDocument();
        expect(copy(name)).toBeInTheDocument();
        expect(screen.getByRole("button", { name: `Export template ${name}` })).toBeInTheDocument();
        expect(edit(name)).toBeInTheDocument();
      }
    });

    it("hides every icon from assistive technology", () => {
      two();
      renderTemplates();
      for (const svg of document.querySelectorAll("svg")) {
        expect(svg).toHaveAttribute("aria-hidden", "true");
      }
    });

    it("uses h2 for the template titles and the empty state, after the page h1", () => {
      two();
      renderTemplates();
      expect(screen.getByRole("heading", { level: 1, name: "Templates" })).toBeInTheDocument();
      expect(titleOf("Alpha")).toBeInTheDocument();
      expect(titleOf("Beta")).toBeInTheDocument();
      expect(screen.queryByRole("heading", { level: 3 })).not.toBeInTheDocument();
    });

    it("renders the empty state heading as h2", async () => {
      seedTemplates([tpl("1", "Alpha", activeKey)]);
      const { user } = renderTemplates();
      await user.click(edit("Alpha"));
      await user.click(screen.getByRole("button", { name: /Delete/ }));
      await user.click(screen.getByRole("button", { name: "Confirm" }));
      expect(await screen.findByRole("heading", { level: 2, name: "No templates yet" })).toBe(
        screen.getByText("No templates yet"),
      );
    });

    it("renders the templates as a named list", () => {
      two();
      renderTemplates();
      const list = screen.getByRole("list", { name: "Templates" });
      expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    });

    it("names the Active badge as a real button with readable text", () => {
      seedTemplates([tpl("1", "Live one", activeKey)]);
      renderTemplates();
      const badge = screen.getByRole("button", { name: "Active" });
      expect(badge).toHaveClass("text-amber-800");
      expect(badge).toHaveClass("dark:text-amber-300");
    });
  });

  describe("forms", () => {
    it("labels every field of the new form and marks the required ones", async () => {
      const { user } = renderTemplates();
      await openNewForm(user);
      expect(screen.getByLabelText("Name")).toBeRequired();
      expect(screen.getByLabelText("Product name (aud)")).toBeRequired();
      expect(screen.getByLabelText(/Description/)).not.toBeRequired();
      expect(screen.getByLabelText("Name")).toHaveAttribute("autocomplete", "off");

      await user.click(screen.getByRole("button", { name: "Paste JWT" }));
      expect(screen.getByLabelText("Activation Key")).toBeRequired();
      expect(screen.getByLabelText("Activation Key")).toHaveAttribute("autocomplete", "off");
    });

    it("labels every field of the edit form", async () => {
      two();
      const { user } = renderTemplates();
      await user.click(edit("Alpha"));
      const form = screen.getByRole("group", { name: "Edit template Alpha" });
      expect(within(form).getByLabelText("Name")).toBeRequired();
      expect(within(form).getByLabelText("Description")).toBeInTheDocument();
      expect(within(form).getByLabelText("Activation Key")).toBeRequired();
      expect(within(form).getByRole("button", { name: "Delete template Alpha" })).toBeVisible();
    });

    it("wires the activation key error with aria-invalid and aria-describedby (new form)", async () => {
      const { user } = renderTemplates();
      await openPasteForm(user);
      const ak = screen.getByLabelText("Activation Key");
      expect(ak).not.toHaveAttribute("aria-invalid");

      await paste(user, ak, "only.two");
      await user.tab();
      await screen.findAllByText("Invalid activation key structure");
      expect(ak).toHaveAttribute("aria-invalid", "true");
      const error = document.getElementById(ak.getAttribute("aria-describedby")!)!;
      expect(error).toHaveAttribute("role", "alert");
      expect(error).toHaveTextContent("Invalid activation key structure");

      await user.clear(ak);
      await paste(user, ak, activeKey);
      await waitFor(() => expect(ak).not.toHaveAttribute("aria-invalid"));
      expect(ak).not.toHaveAttribute("aria-describedby");
    });

    it("wires the activation key error with aria-invalid and aria-describedby (edit form)", async () => {
      two();
      const { user } = renderTemplates();
      await user.click(edit("Alpha"));
      const ak = screen.getByLabelText("Activation Key");
      await user.clear(ak);
      await paste(user, ak, "broken");
      await user.click(screen.getByRole("button", { name: "Save Changes" }));
      await waitFor(() => expect(ak).toHaveAttribute("aria-invalid", "true"));
      const error = document.getElementById(ak.getAttribute("aria-describedby")!)!;
      expect(error).toHaveTextContent("Invalid activation key structure");
    });
  });

  describe("copy announcement", () => {
    it('announces "Activation key copied" in a live region and clears it after 2s', async () => {
      seedTemplates([tpl("1", "Alpha", activeKey, "first")]);
      const { user } = renderTemplates();
      expect(screen.queryByText(/Activation key copied/)).not.toBeInTheDocument();

      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        await user.click(copy("Alpha"));
        const message = screen.getByText("Activation key copied: Alpha");
        expect(message).toHaveAttribute("role", "status");
        expect(message).toHaveClass("sr-only");
        // the button name does not change with the state
        expect(copy("Alpha")).toBeInTheDocument();
        await act(async () => {
          vi.advanceTimersByTime(2100);
        });
        expect(message).toBeEmptyDOMElement();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("focus management", () => {
    it("moves focus to the first field when the new form opens", async () => {
      const { user } = renderTemplates();
      await openNewForm(user);
      expect(screen.getByLabelText("Name")).toHaveFocus();
    });

    it("moves focus to the first field when the edit form opens", async () => {
      two();
      const { user } = renderTemplates();
      await user.click(edit("Alpha"));
      expect(screen.getByLabelText("Name")).toHaveFocus();
    });

    it("returns focus to the New button after cancelling or saving the new form", async () => {
      two();
      const { user } = renderTemplates();
      await openNewForm(user);
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.getByRole("button", { name: /New Template/ })).toHaveFocus();

      await openPasteForm(user);
      await user.type(screen.getByLabelText("Name"), "Gamma");
      await paste(user, screen.getByLabelText("Activation Key"), activeKey);
      await user.click(screen.getByRole("button", { name: "Create Template" }));
      await screen.findByText("Template created");
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /New Template/ })).toHaveFocus(),
      );
    });

    it("returns focus to the Edit button after cancelling or saving an edit", async () => {
      two();
      const { user } = renderTemplates();
      await user.click(edit("Alpha"));
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(edit("Alpha")).toHaveFocus();

      await user.click(edit("Alpha"));
      await user.click(screen.getByRole("button", { name: "Save Changes" }));
      await screen.findByText("Template updated");
      await waitFor(() => expect(edit("Alpha")).toHaveFocus());
    });

    it("moves focus to the next template's title after a delete", async () => {
      two();
      const { user } = renderTemplates();
      await user.click(edit("Alpha"));
      await user.click(screen.getByRole("button", { name: /Delete/ }));
      await user.click(screen.getByRole("button", { name: "Confirm" }));
      await screen.findByText("Template deleted");
      await waitFor(() => expect(titleOf("Beta")).toHaveFocus());
    });

    it("moves focus to the previous template when the last one is deleted", async () => {
      two();
      const { user } = renderTemplates();
      await user.click(edit("Beta"));
      await user.click(screen.getByRole("button", { name: /Delete/ }));
      await user.click(screen.getByRole("button", { name: "Confirm" }));
      await screen.findByText("Template deleted");
      await waitFor(() => expect(titleOf("Alpha")).toHaveFocus());
    });

    it("moves focus to the New button after deleting the only template", async () => {
      seedTemplates([tpl("1", "Alpha", activeKey)]);
      const { user } = renderTemplates();
      await user.click(edit("Alpha"));
      await user.click(screen.getByRole("button", { name: /Delete/ }));
      await user.click(screen.getByRole("button", { name: "Confirm" }));
      await screen.findByText("Template deleted");
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /New Template/ })).toHaveFocus(),
      );
    });
  });
});
