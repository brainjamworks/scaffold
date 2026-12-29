import { requirePresent, requireScene, requireElement } from "./creative-scene.test-helpers";
import "@/styles/globals.css";

import {
  type EmbeddedDataId,
  type EmbeddedNodeId,
  type PortableSceneRichBlockNodeV1,
  type PortableSceneRichDocumentV1,
  type PortableSceneV1,
} from "@scaffold/contracts";
import { Editor, type JSONContent } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { EditorContent } from "@tiptap/react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { creativeSceneExtensionPack } from "@/composition/application/creative-scene-extension-pack";
import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import {
  canonicalizeAuthoringDocument,
  establishAuthoringDocument,
} from "@/document/model/establishment";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import {
  createTestMediaPort,
  TEST_IMAGE_DATA_URL,
} from "@/runtime/scene/__tests__/portable-scene-runtime-fixtures";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import {
  CREATIVE_SCENE_NODE,
  createStarterCreativeScene,
  findCreativeSceneStageImage,
  setCreativeSceneStageImage,
} from "./content";

let roots: Root[] = [];
let hosts: HTMLElement[] = [];
let editors: Editor[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) root.unmount();
  for (const editor of editors.splice(0)) editor.destroy();
  for (const host of hosts.splice(0)) host.remove();
  await page.viewport(1280, 800);
});

async function waitForCondition(condition: () => unknown, timeoutMs = 6_000): Promise<void> {
  const startedAt = performance.now();
  while (!condition()) {
    if (performance.now() - startedAt > timeoutMs) {
      throw new Error("Timed out waiting for Chromium browser condition.");
    }
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

function findJsonNode(
  root: JSONContent | undefined,
  predicate: (node: JSONContent) => boolean,
): JSONContent | undefined {
  if (!root) return undefined;
  const stack: JSONContent[] = [root];
  while (stack.length > 0) {
    const current = requirePresent(stack.pop());
    if (predicate(current)) return current;
    const children = current.content ?? [];
    for (let i = children.length - 1; i >= 0; i -= 1) {
      stack.push(requirePresent(children[i]));
    }
  }
  return undefined;
}

function createRichAuthoringScene(): {
  readonly scene: PortableSceneV1;
  readonly richNodeId: EmbeddedNodeId;
  readonly richObjectId: EmbeddedDataId;
  readonly richBodyBlocks: PortableSceneRichBlockNodeV1[];
} {
  const starter = createStarterCreativeScene();
  const contentObjects = starter.objects.filter((obj) => obj.kind === "content");
  const richObj = requirePresent(contentObjects[0]);

  const richBodyBlocks: PortableSceneRichBlockNodeV1[] = [
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Key " },
        { type: "text", text: "chloroplast", marks: [{ type: "bold" }] },
        { type: "text", text: " reference in " },
        {
          type: "text",
          text: "atlas",
          marks: [{ type: "link", attrs: { href: "https://example.org/atlas" } }],
        },
      ],
    },
    {
      type: "bulletList",
      content: [
        {
          type: "listItem",
          content: [{ type: "paragraph", content: [{ type: "text", text: "Bullet point one" }] }],
        },
      ],
    },
    {
      type: "blockquote",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Quote line 1" },
            { type: "hardBreak" },
            { type: "text", text: "Quote line 2" },
          ],
        },
      ],
    },
    {
      type: "paragraph",
      content: [{ type: "text", text: "Second paragraph detail." }],
    },
  ];

  const richDoc: PortableSceneRichDocumentV1 = {
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: "Cell Overview" }],
      },
      ...richBodyBlocks,
    ],
  };

  const updated: PortableSceneV1 = {
    ...starter,
    contentNodes: starter.contentNodes.map((node) =>
      node.id === richObj.contentNodeId ? { ...node, document: richDoc } : node,
    ),
  };

  const withImage = setCreativeSceneStageImage(updated, {
    source: { mode: "managed", mediaId: "browser-stage-diagram" },
    alt: "Detailed cross-section of a plant cell",
    accessibleName: "Plant cell reference figure",
  });
  if (!withImage.ok) throw new Error("Expected valid stage image scene.");

  return {
    scene: withImage.value,
    richNodeId: richObj.contentNodeId,
    richObjectId: richObj.id,
    richBodyBlocks,
  };
}

function mountAuthoringEditor(options: {
  readonly scene: PortableSceneV1;
  readonly appearance: "light" | "dark";
  readonly containerWidthPx: number;
}) {
  const doc = createScaffoldDocumentContent({ mode: "page" });
  const surface = doc.content?.[0]?.content?.[0];
  if (!surface) throw new Error("Expected default page surface.");
  surface.content = [
    {
      type: CREATIVE_SCENE_NODE,
      attrs: { id: createEmbeddedNodeId(), data: options.scene },
    },
  ];

  const app = createScaffoldApplication({ packs: [creativeSceneExtensionPack] });
  const env = createCourseDocumentAuthoringEnvironment({ composition: app.authoring });
  const state = getCourseDocumentAuthoringEnvironmentState(env);
  const established = establishAuthoringDocument({
    canonicalDocument: doc,
    capabilities: state.capabilities,
    authoringSchema: state.schema,
  });
  if (established.status !== "supported") {
    throw new Error(`Expected supported establishment, got ${established.status}`);
  }

  const editor = new Editor({
    editable: true,
    extensions: state.extensions,
    content: established.workingDocument,
  });
  editors.push(editor);

  const host = document.createElement("div");
  host.style.cssText = `width: ${options.containerWidthPx}px; box-sizing: border-box;`;
  document.body.append(host);
  hosts.push(host);

  const root = createRoot(host);
  roots.push(root);

  const mediaPort = createTestMediaPort({ "browser-stage-diagram": TEST_IMAGE_DATA_URL });

  root.render(
    <AppThemeProvider appearance={options.appearance}>
      <div style={{ width: "100%" }}>
        <CourseThemeProvider
          theme={createDefaultPersistedCourseTheme()}
          appearance={options.appearance}
        >
          <ScaffoldServicesProvider ports={{ media: mediaPort }}>
            <EditorContent editor={editor} />
          </ScaffoldServicesProvider>
        </CourseThemeProvider>
      </div>
    </AppThemeProvider>,
  );

  return { host, editor, state };
}

function getScene(editor: Editor): PortableSceneV1 {
  const node = findJsonNode(editor.getJSON(), (n) => n.type === CREATIVE_SCENE_NODE);
  if (!node?.attrs?.["data"]) throw new Error("Expected creative_scene node.");
  return requireScene(node.attrs["data"]);
}

describe("Creative Scene authoring Chromium verification (rich preservation, keyboard, focus, narrow, dark/light)", () => {
  it("supports keyboard navigation with visible focus indicators and preserves rich content, content accessibleName, and distinct stage image accessibleName across edits, undo, and save/reopen", async () => {
    await page.viewport(1280, 900);
    const { scene, richNodeId, richObjectId, richBodyBlocks } = createRichAuthoringScene();
    const { host, editor, state } = mountAuthoringEditor({
      scene,
      appearance: "light",
      containerWidthPx: 760,
    });

    await waitForCondition(
      () =>
        host.querySelector('[data-creative-scene-authoring="ready"]') !== null &&
        host.querySelector<HTMLImageElement>(".sc-app-creative-scene__stage-image")?.complete ===
          true,
    );

    // 1. Verify visible :focus-visible outline via real keyboard Tab on action button, stage item & input
    const replaceBtn = requirePresent(
      host.querySelector<HTMLButtonElement>(".sc-app-creative-scene__action"),
    );
    replaceBtn.focus();
    await userEvent.tab(); // moves focus to Remove image button
    const removeBtn = requireElement(document.activeElement, HTMLElement);
    expect(removeBtn.tagName).toBe("BUTTON");
    expect(removeBtn.textContent).toContain("Remove image");
    const btnFocusStyles = getComputedStyle(removeBtn);
    expect(btnFocusStyles.outlineStyle).not.toBe("none");
    expect(parseFloat(btnFocusStyles.outlineWidth)).toBeGreaterThanOrEqual(2);

    await userEvent.tab(); // moves focus into interactive stage item
    const stageItem = requireElement(document.activeElement, HTMLElement);
    expect(stageItem.dataset["sceneStageObject"]).toBeTruthy();
    const stageFocusStyles = getComputedStyle(stageItem);
    expect(stageFocusStyles.outlineStyle).not.toBe("none");
    expect(parseFloat(stageFocusStyles.outlineWidth)).toBeGreaterThanOrEqual(2);

    // Tab from the last object selector chip lands directly on Scene title input
    const chips = host.querySelectorAll<HTMLButtonElement>("[data-scene-object-chip]");
    expect(chips.length).toBeGreaterThan(0);
    requirePresent(chips[chips.length - 1]).focus();
    await userEvent.tab(); // moves focus to Scene title input
    const titleInput = requireElement(document.activeElement, HTMLInputElement);
    expect(titleInput.tagName).toBe("INPUT");
    expect(titleInput.value).toBe("Interactive Scene");
    const inputFocusStyles = getComputedStyle(titleInput);
    expect(inputFocusStyles.outlineStyle).not.toBe("none");
    expect(parseFloat(inputFocusStyles.outlineWidth)).toBeGreaterThanOrEqual(2);

    // 2. Keyboard-edit Stage image alt text -> preserves distinct stage image accessibleName
    const altInput = page.getByLabelText("Stage image alt text");
    editor.view.dispatch(closeHistory(editor.state.tr));
    await userEvent.clear(altInput);
    await userEvent.type(altInput, "Updated plant cell cross-section alt");
    await userEvent.keyboard("{Enter}");

    await waitForCondition(
      () =>
        findCreativeSceneStageImage(getScene(editor))?.alt ===
        "Updated plant cell cross-section alt",
    );
    expect(findCreativeSceneStageImage(getScene(editor))?.accessibleName).toBe(
      "Plant cell reference figure",
    );

    // 3. Keyboard-edit plain leading h2 heading above rich content -> preserves h2 + rich body
    const h2Input = page.getByLabelText("Scene overview heading");
    editor.view.dispatch(closeHistory(editor.state.tr));
    await userEvent.clear(h2Input);
    await userEvent.type(h2Input, "Organelle Overview");
    await userEvent.keyboard("{Enter}");

    await waitForCondition(() => {
      const node = getScene(editor).contentNodes.find((n) => n.id === richNodeId);
      const first = node?.document.content[0];
      return (
        first?.type === "heading" &&
        first.content[0]?.type === "text" &&
        first.content[0].text === "Organelle Overview"
      );
    });

    const nodeAfterHeading = requirePresent(
      getScene(editor).contentNodes.find((n) => n.id === richNodeId),
    );
    expect(nodeAfterHeading.document.content[0]).toEqual({
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "Organelle Overview" }],
    });
    expect(nodeAfterHeading.document.content.slice(1)).toEqual(richBodyBlocks);

    // 4. Edit Content 1 accessible name independently while read-only rich notice remains rendered
    expect(
      host.querySelector(
        `[data-scene-content-editor="${richNodeId}"] [data-creative-scene-readonly-body]`,
      ),
    ).not.toBeNull();
    const contentNameInput = page.getByLabelText("Content 1 accessible name");
    editor.view.dispatch(closeHistory(editor.state.tr));
    await userEvent.clear(contentNameInput);
    await userEvent.type(contentNameInput, "Organelle summary card");
    await userEvent.keyboard("{Enter}");

    await waitForCondition(
      () =>
        getScene(editor).objects.find((o) => o.id === richObjectId)?.accessibleName ===
        "Organelle summary card",
    );
    expect(
      requirePresent(
        getScene(editor).contentNodes.find((n) => n.id === richNodeId),
      ).document.content.slice(1),
    ).toEqual(richBodyBlocks);

    // 5. Undo reverts content accessibleName cleanly while preserving rich content
    expect(editor.commands.undo()).toBe(true);
    await waitForCondition(
      () =>
        getScene(editor).objects.find((o) => o.id === richObjectId)?.accessibleName ===
        "Scene overview",
    );
    expect(
      requirePresent(
        getScene(editor).contentNodes.find((n) => n.id === richNodeId),
      ).document.content.slice(1),
    ).toEqual(richBodyBlocks);

    // 6. Save & reopen preserves everything verbatim
    const saved = canonicalizeAuthoringDocument({
      workingDocument: editor.getJSON(),
      capabilities: state.capabilities,
      authoringSchema: state.schema,
    });
    expect(saved.status).toBe("ready");
    if (saved.status !== "ready") throw new Error("Expected ready save.");
    const reopened = establishAuthoringDocument({
      canonicalDocument: saved.canonicalDocument,
      capabilities: state.capabilities,
      authoringSchema: state.schema,
    });
    expect(reopened.status).toBe("supported");
    if (reopened.status !== "supported") throw new Error("Expected supported reopen.");
    const reopenedScene = requireScene(
      findJsonNode(reopened.workingDocument, (n) => n.type === CREATIVE_SCENE_NODE)?.attrs?.[
        "data"
      ],
    );
    const reopenedRich = requirePresent(
      reopenedScene.contentNodes.find((n) => n.id === richNodeId),
    );
    expect(reopenedRich.document.content[0]).toEqual({
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "Organelle Overview" }],
    });
    expect(reopenedRich.document.content.slice(1)).toEqual(richBodyBlocks);
  });

  it("adapts cleanly to narrow authoring widths without horizontal overflow and switches to multi-column when wide", async () => {
    await page.viewport(420, 900);
    const { scene } = createRichAuthoringScene();
    const { host } = mountAuthoringEditor({
      scene,
      appearance: "light",
      containerWidthPx: 320,
    });

    await waitForCondition(
      () => host.querySelector('[data-creative-scene-authoring="ready"]') !== null,
    );

    const authoringRoot = requirePresent(host.querySelector<HTMLElement>(".sc-app-creative-scene"));
    const rootRect = authoringRoot.getBoundingClientRect();
    expect(rootRect.width).toBeLessThanOrEqual(320 + 1);
    expect(authoringRoot.scrollWidth).toBeLessThanOrEqual(authoringRoot.clientWidth + 1);

    // Every input, button, and read-only box stays within the narrow container with zero overflow
    for (const el of authoringRoot.querySelectorAll<HTMLElement>(
      ".sc-app-creative-scene__input, .sc-app-creative-scene__action, .sc-app-creative-scene__readonly, .sc-app-creative-scene__label-row",
    )) {
      const rect = el.getBoundingClientRect();
      expect(rect.width).toBeGreaterThan(0);
      expect(rect.right).toBeLessThanOrEqual(rootRect.right + 1);
    }

    // Narrow label row stacks its 2 fields vertically
    const hotspotRow = requirePresent(
      authoringRoot.querySelector<HTMLElement>("[data-scene-hotspot-editor]"),
    );
    const hotspotFields = hotspotRow.querySelectorAll<HTMLElement>(".sc-app-creative-scene__field");
    expect(hotspotFields.length).toBe(2);
    const field1Rect = requirePresent(hotspotFields[0]).getBoundingClientRect();
    const field2Rect = requirePresent(hotspotFields[1]).getBoundingClientRect();
    expect(field2Rect.top).toBeGreaterThanOrEqual(field1Rect.bottom - 1);

    // Widen container -> switches cleanly to 2-column label row
    await page.viewport(1000, 900);
    host.style.width = "760px";
    await waitForCondition(() => {
      const f1 = requirePresent(hotspotFields[0]).getBoundingClientRect();
      const f2 = requirePresent(hotspotFields[1]).getBoundingClientRect();
      return f2.left > f1.left + 20;
    });
    expect(authoringRoot.scrollWidth).toBeLessThanOrEqual(authoringRoot.clientWidth + 1);
  });

  it("renders light and dark authoring appearances from existing --sc-app-* tokens without light fallback leaks", async () => {
    await page.viewport(1280, 900);
    const { scene } = createRichAuthoringScene();

    const light = mountAuthoringEditor({
      scene,
      appearance: "light",
      containerWidthPx: 720,
    });
    const dark = mountAuthoringEditor({
      scene,
      appearance: "dark",
      containerWidthPx: 720,
    });

    await waitForCondition(
      () =>
        light.host.querySelector('[data-creative-scene-authoring="ready"]') !== null &&
        dark.host.querySelector('[data-creative-scene-authoring="ready"]') !== null,
    );

    const readAppearanceStyles = (container: HTMLElement) => {
      const rootEl = requirePresent(container.querySelector<HTMLElement>(".sc-app-creative-scene"));
      const inputEl = requirePresent(
        container.querySelector<HTMLElement>(".sc-app-creative-scene__input"),
      );
      const stageCardEl = requirePresent(
        container.querySelector<HTMLElement>(".sc-app-creative-scene__stage-card"),
      );
      const hotspotEl = requirePresent(
        container.querySelector<HTMLElement>(".sc-app-creative-scene__stage-hotspot"),
      );
      const readonlyEl = requirePresent(
        container.querySelector<HTMLElement>(".sc-app-creative-scene__readonly"),
      );
      return {
        rootBg: getComputedStyle(rootEl).backgroundColor,
        rootColor: getComputedStyle(rootEl).color,
        inputBg: getComputedStyle(inputEl).backgroundColor,
        inputColor: getComputedStyle(inputEl).color,
        stageCardBg: getComputedStyle(stageCardEl).backgroundColor,
        hotspotBg: getComputedStyle(hotspotEl).backgroundColor,
        hotspotColor: getComputedStyle(hotspotEl).color,
        readonlyBg: getComputedStyle(readonlyEl).backgroundColor,
      };
    };

    const lightStyles = readAppearanceStyles(light.host);
    const darkStyles = readAppearanceStyles(dark.host);

    // Light mode matches AppThemeProvider light tokens
    expect(lightStyles.rootBg).toBe("rgb(255, 255, 255)");
    expect(lightStyles.rootColor).toBe("rgb(24, 24, 27)");
    expect(lightStyles.inputBg).toBe("rgb(255, 255, 255)");
    expect(lightStyles.readonlyBg).toBe("rgb(244, 244, 245)");

    // Dark mode switches every surface, text, stage card, hotspot contrast, and read-only box to dark --sc-app-* tokens
    expect(darkStyles.rootBg).toBe("rgb(24, 24, 27)");
    expect(darkStyles.rootColor).toBe("rgb(250, 250, 250)");
    expect(darkStyles.inputBg).toBe("rgb(24, 24, 27)");
    expect(darkStyles.inputColor).toBe("rgb(250, 250, 250)");
    expect(darkStyles.readonlyBg).toBe("rgb(39, 39, 42)");
    expect(darkStyles.hotspotBg).toBe("rgb(165, 180, 252)");
    expect(darkStyles.hotspotColor).toBe("rgb(24, 24, 27)");

    // Stage card background must differ between light and dark (no hardcoded white rgb(255 255 255 / 0.92))
    expect(darkStyles.stageCardBg).not.toBe(lightStyles.stageCardBg);
    expect(darkStyles.stageCardBg).not.toContain("255, 255, 255");
  });
});
