import { Editor, type JSONContent } from "@tiptap/core";
import { UndoRedo } from "@tiptap/extensions";
import { EditorContent } from "@tiptap/react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser/context";

import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { canonicalizeAuthoringDocument } from "@/document/model/establishment/canonicalize-authoring-document";
import { establishAuthoringDocument } from "@/document/model/establishment/establish-authoring-document";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createEditorialLeadContent } from "@/editor/arrangements/layout/editorial-lead/editorial-lead-content";
import { illustratedExplanationLayoutDefinition } from "@/editor/arrangements/layout/illustrated-explanation/illustrated-explanation-definition";
import { createIllustratedExplanationContent } from "@/editor/arrangements/layout/illustrated-explanation/illustrated-explanation-content";
import {
  appendLayoutSectionAt,
  duplicateLayoutSectionAt,
} from "@/editor/arrangements/layout/model/layout-commands";
import { builtInLayoutRegistry } from "@/editor/arrangements/layout/model/built-in-layout-definitions";
import { stickyIllustrationLayoutDefinition } from "@/editor/arrangements/layout/sticky-illustration/sticky-illustration-definition";
import { authoringInteractionRootAttributes } from "@/editor/interactions/dom/authoring-root";
import { createAuthoringMovementTestRoot } from "@/editor/movement/tests/authoring-movement-test-root";
import { createScaffoldDocumentContent } from "@/format/artifact";
import type { MediaPort } from "@/host/ports/media";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { createAssessmentRuntimeTestRoot } from "@/runtime/assessment/test-utils";
import { requirePresent } from "@/runtime/foundation/testing/require-present";
import { checkRuntimeDocumentReadiness } from "@/runtime/renderer/CourseDocumentRuntimeRenderer";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import "@/styles/globals.css";
import "@/editor/surfaces/authoring/views/AuthoringSurfaceView.css";
import "@/editor/surfaces/variants/page-default/page-default.css";
import "@/editor/surfaces/runtime/views/RuntimeSurfaceView.css";
import "@/editor/surfaces/view/variants/page-default.css";
import "@/editor/movement/view/movement-handles.css";
import "@/editor/suggestions/insert/ghost-add.css";

import { PagePlayer } from "./PagePlayer";

const authoringComposition = createCoreScaffoldAuthoringComposition();
const runtimeComposition = createCoreScaffoldRuntimeComposition();
const authoringCapabilities = {
  blocks: authoringComposition.capabilities.blocks.registry,
  layouts: authoringComposition.capabilities.layouts.registry,
  surfaces: authoringComposition.capabilities.surfaces.registry,
};

const ILLUSTRATION_DATA_URI = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400" role="img" aria-label="Optical refraction diagram">
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#f8fafc"/>
        <stop offset="100%" stop-color="#e2e8f0"/>
      </linearGradient>
      <linearGradient id="glass" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#dbeafe"/>
        <stop offset="100%" stop-color="#bfdbfe"/>
      </linearGradient>
    </defs>
    <rect width="640" height="200" fill="url(#sky)"/>
    <rect y="200" width="640" height="200" fill="url(#glass)"/>
    <line x1="0" y1="200" x2="640" y2="200" stroke="#334155" stroke-width="2"/>
    <line x1="320" y1="24" x2="320" y2="376" stroke="#64748b" stroke-width="1.5" stroke-dasharray="6 6"/>
    <line x1="120" y1="54" x2="320" y2="200" stroke="#4338ca" stroke-width="4" stroke-linecap="round"/>
    <line x1="320" y1="200" x2="435" y2="356" stroke="#1d4ed8" stroke-width="4" stroke-linecap="round"/>
    <circle cx="320" cy="200" r="6" fill="#1e293b"/>
    <text x="28" y="42" fill="#1e293b" font-family="system-ui, sans-serif" font-size="18" font-weight="600">Air (n = 1.00)</text>
    <text x="28" y="368" fill="#1e293b" font-family="system-ui, sans-serif" font-size="18" font-weight="600">Crown glass (n = 1.52)</text>
    <text x="148" y="138" fill="#312e81" font-family="system-ui, sans-serif" font-size="15" font-weight="600">Incident ray</text>
    <text x="410" y="294" fill="#1e3a8a" font-family="system-ui, sans-serif" font-size="15" font-weight="600">Refracted ray</text>
  </svg>`,
)}`;

const testMediaPort: MediaPort = {
  context: "runtime",
  resolve: async (mediaId) => {
    if (mediaId === "refraction-diagram") return ILLUSTRATION_DATA_URI;
    throw new Error(`Unknown test media id: ${mediaId}`);
  },
  upload: async () => {
    throw new Error("Upload is not used in Flow learner browser tests.");
  },
};

const mountedRoots: Root[] = [];
const mountedEditors: Editor[] = [];
const mountedHosts: HTMLElement[] = [];

afterEach(() => {
  document.documentElement.style.fontSize = "";
  document.body.style.background = "";
  document.body.style.margin = "";
  for (const root of mountedRoots.splice(0)) root.unmount();
  for (const editor of mountedEditors.splice(0)) editor.destroy();
  for (const host of mountedHosts.splice(0)) host.remove();
});

describe("Flow F1 PagePlayer and authoring", () => {
  it("supports authoring editing, reorder, undo, save/reopen, and keyboard walkthrough", async () => {
    await page.viewport(1440, 960);

    const leadInsert = authoringComposition.catalogues.inDocument.getById("editorial-lead");
    const explanationInsert =
      authoringComposition.catalogues.inDocument.getById("illustrated-explanation");
    expect(leadInsert).toBeDefined();
    expect(explanationInsert).toBeDefined();

    const initialDocument = pageDocument([
      requirePresent(leadInsert).content() as JSONContent,
      requirePresent(explanationInsert).content() as JSONContent,
    ]);

    const lightAuthor = await mountAuthoringPage(initialDocument, "light");
    const { editor, host } = lightAuthor;

    // 1. Author types directly inside the editable editorial-lead H1.
    const headingPos = findFirstPos(editor, "heading");
    editor.commands.focus(headingPos + 1);
    await animationFrames(2);
    await userEvent.keyboard("Why light bends across optical boundaries");
    await waitForCondition(() =>
      editor.state.doc.textContent.includes("Why light bends across optical boundaries"),
    );

    // Fill the remaining nested sections via editor commands & paste.
    const leadDeckPos = findSectionChildPos(editor, "editorial-lead", 0, "paragraph");
    editor.commands.insertContentAt(
      leadDeckPos + 1,
      "When a wavefront crosses from air into glass, the slower half pivots toward the normal.",
    );
    const contextPos = findSectionChildPos(editor, "editorial-lead", 1, "paragraph");
    editor.commands.insertContentAt(
      contextPos + 1,
      "Reading time: 4 minutes. Applies to lenses, prisms, and optical fibres.",
    );

    const explanationHeadingPos = findSectionChildPos(
      editor,
      "illustrated-explanation",
      0,
      "heading",
    );
    editor.commands.insertContentAt(
      explanationHeadingPos + 1,
      "Comparing incident and refracted angles",
    );

    // 2. Author pastes plain text inside the illustrated-explanation paragraph.
    const explanationParaPos = findSectionChildPos(
      editor,
      "illustrated-explanation",
      0,
      "paragraph",
    );
    editor.commands.focus(explanationParaPos + 1);
    const pasteTransfer = new DataTransfer();
    pasteTransfer.setData(
      "text/plain",
      "Snell's law connects the ratio of sines directly to the ratio of wave speeds.",
    );
    editor.view.dom.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: pasteTransfer,
      }),
    );
    await waitForCondition(() =>
      editor.state.doc.textContent.includes("Snell's law connects the ratio of sines"),
    );

    const captionPos = findSectionChildPos(editor, "illustrated-explanation", 1, "paragraph");
    editor.commands.insertContentAt(
      captionPos + 1,
      "Figure 1: Wavefront refraction entering crown glass from air.",
    );

    // 3. Author keyboard walkthrough through controls inside the Flow layouts.
    const keyboardTargets = [
      requiredElement<HTMLButtonElement>(
        host,
        ".sc-course-editorial-lead .sc-app-editorial-lead-handle",
      ),
      requiredElement<HTMLButtonElement>(
        host,
        ".sc-course-editorial-lead .sc-app-editorial-lead-action",
      ),
      requiredElement<HTMLButtonElement>(host, ".sc-course-editorial-lead [data-layout-add-ghost]"),
      requiredElement<HTMLButtonElement>(
        host,
        ".sc-course-illustrated-explanation .sc-app-illustrated-explanation-handle",
      ),
      requiredElement<HTMLButtonElement>(
        host,
        ".sc-course-illustrated-explanation .sc-app-image-block-empty-action",
      ),
    ];

    for (const control of keyboardTargets) {
      control.focus({ preventScroll: true });
      expect(document.activeElement).toBe(control);
      expect(control.disabled).toBe(false);
    }

    // 4. Author keyboard-reorders sections in editorial-lead via SectionMovementHandle, then undoes.
    const beforeSectionIds = layoutSectionIds(editor, "editorial-lead");
    expect(beforeSectionIds).toHaveLength(2);
    const moveHandle = requiredElement<HTMLButtonElement>(
      host,
      ".sc-course-editorial-lead .sc-app-editorial-lead-handle",
    );
    await waitForCondition(
      () => moveHandle.getAttribute("data-interaction-drag-activation-valid") === "true",
    );
    moveHandle.focus({ preventScroll: true });
    await userEvent.keyboard(" ");
    await waitForCondition(() => host.querySelector("[data-interaction-drag-overlay]"));
    await userEvent.keyboard("{ArrowDown}");
    await animationFrames(2);
    await userEvent.keyboard(" ");
    await waitForCondition(() => !host.querySelector("[data-interaction-drag-overlay]"));

    expect(layoutSectionIds(editor, "editorial-lead")).toEqual([
      beforeSectionIds[1],
      beforeSectionIds[0],
    ]);

    expect(editor.commands.undo()).toBe(true);
    expect(layoutSectionIds(editor, "editorial-lead")).toEqual(beforeSectionIds);

    // 5. Save (canonicalize) and reopen (establish) preserving all edits cleanly.
    const saved = canonicalizeAuthoringDocument({
      workingDocument: editor.getJSON(),
      capabilities: authoringCapabilities,
      authoringSchema: editor.schema,
    });
    expect(saved.status).toBe("ready");
    if (saved.status !== "ready") return;

    const reopened = establishAuthoringDocument({
      canonicalDocument: saved.canonicalDocument,
      capabilities: authoringCapabilities,
      authoringSchema: editor.schema,
    });
    expect(reopened.status).toBe("supported");
    if (reopened.status !== "supported") return;

    // Clean up light editor and mount reopened document in dark mode for dark mode verification.
    for (const root of mountedRoots.splice(0)) root.unmount();
    for (const mountedEditor of mountedEditors.splice(0)) mountedEditor.destroy();
    for (const mountedHost of mountedHosts.splice(0)) mountedHost.remove();

    const darkAuthor = await mountAuthoringPage(reopened.workingDocument, "dark");
    expect(darkAuthor.editor.state.doc.textContent).toContain(
      "Why light bends across optical boundaries",
    );
    expect(darkAuthor.editor.state.doc.textContent).toContain(
      "Snell's law connects the ratio of sines",
    );
  });

  it.each(["scaffold-flow", "pocket-atlas"])(
    "renders %s Flow layouts across widths, text sizes and colour modes with long headings and missing images",
    async (designId) => {
      const flowDoc = richFlowLearnerDocument();

      const matrix: ReadonlyArray<{
        readonly label: string;
        readonly width: number;
        readonly height: number;
        readonly appearance: "light" | "dark";
        readonly zoomPercent: number;
        readonly expectColumns: boolean;
      }> = [
        {
          label: "1440 light",
          width: 1440,
          height: 960,
          appearance: "light",
          zoomPercent: 100,
          expectColumns: true,
        },
        {
          label: "1440 dark",
          width: 1440,
          height: 960,
          appearance: "dark",
          zoomPercent: 100,
          expectColumns: true,
        },
        {
          label: "768 light",
          width: 768,
          height: 960,
          appearance: "light",
          zoomPercent: 100,
          expectColumns: true,
        },
        {
          label: "768 dark",
          width: 768,
          height: 960,
          appearance: "dark",
          zoomPercent: 100,
          expectColumns: true,
        },
        {
          label: "320 light",
          width: 320,
          height: 800,
          appearance: "light",
          zoomPercent: 100,
          expectColumns: false,
        },
        {
          label: "320 dark",
          width: 320,
          height: 800,
          appearance: "dark",
          zoomPercent: 100,
          expectColumns: false,
        },
        {
          label: "200% zoom light",
          width: 720,
          height: 900,
          appearance: "light",
          zoomPercent: 200,
          expectColumns: false,
        },
        {
          label: "200% zoom dark",
          width: 720,
          height: 900,
          appearance: "dark",
          zoomPercent: 200,
          expectColumns: false,
        },
      ];

      for (const scenario of matrix) {
        document.documentElement.style.fontSize = `${scenario.zoomPercent}%`;
        await page.viewport(scenario.width, scenario.height);

        const { host } = await mountLearnerPage(
          flowDoc,
          scenario.width,
          scenario.appearance,
          designId,
        );
        const player = requiredElement<HTMLElement>(host, ".sc-page-player");
        expect(player.closest(`.sc-course-theme-${designId}-v1`)).not.toBeNull();
        const lead = requiredElement<HTMLElement>(player, ".sc-course-editorial-lead");
        const explanations = Array.from(
          player.querySelectorAll<HTMLElement>(".sc-course-illustrated-explanation"),
        );
        expect(explanations, scenario.label).toHaveLength(2);
        const [readyExplanation, missingExplanation] = [
          requirePresent(explanations[0]),
          requirePresent(explanations[1]),
        ];

        // Zero authoring chrome in learner PagePlayer.
        expect(player.querySelector("[data-authoring-frame]"), scenario.label).toBeNull();
        expect(player.querySelector("[data-layout-add-ghost]"), scenario.label).toBeNull();
        expect(player.querySelector("[data-authoring-move-handle]"), scenario.label).toBeNull();
        expect(
          player.querySelector("[data-layout-section-menu-trigger]"),
          scenario.label,
        ).toBeNull();

        // No horizontal overflow at 320, 768, 1440, or 200% zoom.
        expect(player.scrollWidth, `${scenario.label} player scrollWidth`).toBeLessThanOrEqual(
          player.clientWidth + 2,
        );
        expect(
          document.documentElement.scrollWidth,
          `${scenario.label} document scrollWidth`,
        ).toBeLessThanOrEqual(window.innerWidth + 2);

        // Verify long heading wraps inside container bounds without clipping.
        const longHeading = requiredElement<HTMLElement>(missingExplanation, "h2");
        const missingRect = missingExplanation.getBoundingClientRect();
        const longHeadingRect = longHeading.getBoundingClientRect();
        expect(longHeadingRect.right, `${scenario.label} long heading right`).toBeLessThanOrEqual(
          missingRect.right + 2,
        );
        expect(longHeadingRect.height, `${scenario.label} long heading height`).toBeGreaterThan(24);

        // Verify ready image & missing-image stage remain well-formed.
        const readyImg = requiredElement<HTMLImageElement>(
          readyExplanation,
          "img.sc-course-image-block__media",
        );
        expect(readyImg.getBoundingClientRect().width, scenario.label).toBeGreaterThan(120);
        expect(readyImg.getBoundingClientRect().height, scenario.label).toBeGreaterThan(80);

        const missingStage = requiredElement<HTMLElement>(
          missingExplanation,
          '[data-image-state="missing"]',
        );
        const missingStatus = requiredElement<HTMLElement>(
          missingStage,
          ".sc-course-image-block__loading",
        );
        expect(missingStage.getBoundingClientRect().height, scenario.label).toBeGreaterThanOrEqual(
          100,
        );
        expect(missingStatus.textContent?.trim()).toBeTruthy();

        // Verify responsive reading order & track geometry.
        const leadSections = Array.from(
          lead.querySelectorAll<HTMLElement>(".sc-course-editorial-lead__section"),
        );
        const readySections = Array.from(
          readyExplanation.querySelectorAll<HTMLElement>(
            ".sc-course-illustrated-explanation__section",
          ),
        );
        const missingSections = Array.from(
          missingExplanation.querySelectorAll<HTMLElement>(
            ".sc-course-illustrated-explanation__section",
          ),
        );
        expect(leadSections).toHaveLength(2);
        expect(readySections).toHaveLength(2);
        expect(missingSections).toHaveLength(2);

        const leadRect0 = requirePresent(leadSections[0]).getBoundingClientRect();
        const leadRect1 = requirePresent(leadSections[1]).getBoundingClientRect();
        const readyRect0 = requirePresent(readySections[0]).getBoundingClientRect();
        const readyRect1 = requirePresent(readySections[1]).getBoundingClientRect();
        const missingRect0 = requirePresent(missingSections[0]).getBoundingClientRect();
        const missingRect1 = requirePresent(missingSections[1]).getBoundingClientRect();

        if (scenario.expectColumns) {
          expect(
            Math.abs(leadRect0.top - leadRect1.top),
            `${scenario.label} lead columns`,
          ).toBeLessThan(8);
          expect(leadRect0.right, `${scenario.label} lead non-overlap`).toBeLessThanOrEqual(
            leadRect1.left + 1,
          );
          expect(
            Math.abs(readyRect0.top - readyRect1.top),
            `${scenario.label} split columns`,
          ).toBeLessThan(8);
          expect(readyRect0.right, `${scenario.label} split non-overlap`).toBeLessThanOrEqual(
            readyRect1.left + 1,
          );
          // mediaPosition: "start" places the media section to the left of the explanation on wide screens.
          expect(
            Math.abs(missingRect0.top - missingRect1.top),
            `${scenario.label} media-start columns`,
          ).toBeLessThan(8);
          expect(
            missingRect1.right,
            `${scenario.label} media-start places media left of text`,
          ).toBeLessThanOrEqual(missingRect0.left + 1);
        } else {
          expect(leadRect0.bottom, `${scenario.label} lead stacked order`).toBeLessThanOrEqual(
            leadRect1.top + 2,
          );
          expect(readyRect0.bottom, `${scenario.label} split stacked order`).toBeLessThanOrEqual(
            readyRect1.top + 2,
          );
          expect(
            missingRect0.bottom,
            `${scenario.label} missing-image stacked order`,
          ).toBeLessThanOrEqual(missingRect1.top + 2);
        }

        // Verify WCAG contrast in both light and dark modes.
        const canvasRgb: Rgb = scenario.appearance === "dark" ? [17, 17, 19] : [255, 255, 255];
        const leadH1 = requiredElement<HTMLElement>(lead, "h1");
        const leadDeck = requiredElement<HTMLElement>(lead, '[data-editorial-lead-role="lead"] p');
        const leadSupporting = requiredElement<HTMLElement>(
          lead,
          '[data-editorial-lead-role="supporting"] p',
        );
        const explanationH2 = requiredElement<HTMLElement>(readyExplanation, "h2");
        const explanationBody = requiredElement<HTMLElement>(
          readyExplanation,
          '[data-illustrated-explanation-role="explanation"] p',
        );
        const explanationCaption = requiredElement<HTMLElement>(
          readyExplanation,
          '[data-illustrated-explanation-role="media"] p',
        );

        expect(
          contrastRatioOf(leadH1, canvasRgb),
          `${scenario.label} lead H1 contrast`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatioOf(leadDeck, canvasRgb),
          `${scenario.label} lead deck contrast`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatioOf(leadSupporting, canvasRgb),
          `${scenario.label} lead supporting contrast`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatioOf(explanationH2, canvasRgb),
          `${scenario.label} explanation H2 contrast`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatioOf(explanationBody, canvasRgb),
          `${scenario.label} explanation body contrast`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatioOf(explanationCaption, canvasRgb),
          `${scenario.label} explanation caption contrast`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatioOf(missingStatus, canvasRgb),
          `${scenario.label} missing-image status contrast`,
        ).toBeGreaterThanOrEqual(4.5);

        // Keyboard walkthrough in learner view on 1440 light.
        if (scenario.label === "1440 light") {
          const links = Array.from(player.querySelectorAll<HTMLAnchorElement>("a[href]"));
          expect(links).toHaveLength(2);
          requirePresent(links[0]).focus();
          expect(document.activeElement).toBe(links[0]);
          await userEvent.tab();
          expect(document.activeElement).toBe(links[1]);
          expect(
            requirePresent(links[0]).compareDocumentPosition(requirePresent(links[1])) &
              Node.DOCUMENT_POSITION_FOLLOWING,
          ).toBeTruthy();
        }

        // Tear down before next viewport/mode scenario.
        for (const root of mountedRoots.splice(0)) root.unmount();
        for (const mountedHost of mountedHosts.splice(0)) mountedHost.remove();
      }
    },
  );

  it("leaves existing plain Page documents unchanged in PagePlayer", async () => {
    await page.viewport(1200, 720);
    const plain = createScaffoldDocumentContent({
      mode: "page",
      surfaceId: "plainflow001",
    });
    const surface = plain.content?.[0]?.content?.[0];
    if (!surface) throw new Error("Expected page surface.");
    surface.content = [
      {
        type: "paragraph",
        attrs: { id: createEmbeddedNodeId() },
        content: [{ type: "text", text: "Existing plain learner page remains untouched." }],
      },
    ];

    const { host } = await mountLearnerPage(plain, 1200, "light");
    const player = requiredElement<HTMLElement>(host, ".sc-page-player");
    const runtimeSurface = requiredElement<HTMLElement>(
      player,
      ".sc-page-default-surface-runtime-view",
    );
    const runtimeContent = requiredElement<HTMLElement>(runtimeSurface, "[data-surface-content]");

    expect(getComputedStyle(player).padding).toBe("0px");
    expect(getComputedStyle(runtimeSurface).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(getComputedStyle(runtimeSurface).borderTopWidth).toBe("0px");
    expect(getComputedStyle(runtimeSurface).boxShadow).toBe("none");
    expect(getComputedStyle(runtimeContent).display).toBe("block");
    expect(player.querySelector(".sc-course-editorial-lead")).toBeNull();
    expect(player.querySelector(".sc-course-illustrated-explanation")).toBeNull();
    expect(player.textContent).toContain("Existing plain learner page remains untouched.");
  });

  it("places third+ sections and duplicated media below row 1 when Media left is active at wide widths", async () => {
    await page.viewport(1440, 960);

    // 1. Third section added to a Media left (mediaPosition: "start") illustrated-explanation.
    const withThirdSection = createIllustratedExplanationContent({
      mediaPosition: "start",
      proportion: "balanced",
      surface: "tinted",
    });
    setNodeText(
      requirePresent(
        requirePresent(requirePresent(withThirdSection.content?.[0]?.content?.[0]).content)[0],
      ),
      "Primary explanation",
    );
    setNodeText(
      requirePresent(
        requirePresent(requirePresent(withThirdSection.content?.[0]?.content?.[0]).content)[1],
      ),
      "Narrative body copy.",
    );
    setNodeText(
      requirePresent(
        requirePresent(requirePresent(withThirdSection.content?.[1]?.content?.[0]).content)[1],
      ),
      "Primary media caption.",
    );
    requirePresent(withThirdSection.content).push({
      type: "section",
      attrs: {
        id: createEmbeddedNodeId(),
        role: "explanation",
        label: "Section 3",
        options: {},
      },
      content: [
        {
          type: "layer",
          attrs: { id: createEmbeddedNodeId(), name: "Layer 1", visibility: "visible" },
          content: [
            {
              type: "paragraph",
              attrs: { id: createEmbeddedNodeId() },
              content: [
                { type: "text", text: "Third section must sit in row 2, never stacked in row 1." },
              ],
            },
          ],
        },
      ],
    });

    // 2. Duplicated media section inside Media left illustrated-explanation.
    const withDuplicatedMedia = createIllustratedExplanationContent({
      mediaPosition: "start",
      proportion: "media-wide",
      surface: "plain",
    });
    setNodeText(
      requirePresent(
        requirePresent(
          requirePresent(requirePresent(withDuplicatedMedia.content?.[0]?.content)[0]).content,
        )[0],
      ),
      "Explanation beside media",
    );
    setNodeText(
      requirePresent(
        requirePresent(
          requirePresent(requirePresent(withDuplicatedMedia.content?.[1]?.content)[0]).content,
        )[1],
      ),
      "First media figure.",
    );
    requirePresent(withDuplicatedMedia.content).push({
      type: "section",
      attrs: {
        id: createEmbeddedNodeId(),
        role: "media",
        label: "Illustration copy",
        options: {},
      },
      content: [
        {
          type: "layer",
          attrs: { id: createEmbeddedNodeId(), name: "Layer 1", visibility: "visible" },
          content: [
            {
              type: "image_block",
              attrs: { id: createEmbeddedNodeId(), data: null },
            },
            {
              type: "paragraph",
              attrs: { id: createEmbeddedNodeId() },
              content: [
                {
                  type: "text",
                  text: "Duplicated media must flow into row 2 without colliding with row 1.",
                },
              ],
            },
          ],
        },
      ],
    });

    for (const designId of ["scaffold-flow", "pocket-atlas"] as const) {
      const { host } = await mountLearnerPage(
        pageDocument([withThirdSection, withDuplicatedMedia]),
        1200,
        "light",
        designId,
      );
      const layouts = Array.from(
        host.querySelectorAll<HTMLElement>(".sc-course-illustrated-explanation"),
      );
      expect(layouts, designId).toHaveLength(2);

      for (const layout of layouts) {
        const sections = Array.from(
          layout.querySelectorAll<HTMLElement>(".sc-course-illustrated-explanation__section"),
        );
        expect(sections, designId).toHaveLength(3);
        const [s0, s1, s2] = [
          requirePresent(sections[0]).getBoundingClientRect(),
          requirePresent(sections[1]).getBoundingClientRect(),
          requirePresent(sections[2]).getBoundingClientRect(),
        ];
        // Media (s1) is left of explanation (s0) on row 1.
        expect(Math.abs(s0.top - s1.top), `${designId} row 1 alignment`).toBeLessThan(8);
        expect(s1.right, `${designId} media left of explanation`).toBeLessThanOrEqual(s0.left + 1);
        // Section 3 (whether explanation or duplicated media) MUST be below row 1, never stacked on row 1.
        const row1Bottom = Math.max(s0.bottom, s1.bottom);
        expect(s2.top, `${designId} third section below row 1`).toBeGreaterThanOrEqual(
          row1Bottom - 1,
        );
      }

      for (const root of mountedRoots.splice(0)) root.unmount();
      for (const mountedHost of mountedHosts.splice(0)) mountedHost.remove();
    }

    // Also verify authoring mutations: appending a 3rd section and duplicating media keep row 2 below row 1.
    const authoringDoc = pageDocument([
      createIllustratedExplanationContent({
        mediaPosition: "start",
        proportion: "balanced",
        surface: "plain",
      }),
    ]);
    const { editor, host } = await mountAuthoringPage(authoringDoc, "light");
    const layoutPos = findFirstPos(editor, "layout");
    expect(appendLayoutSectionAt(editor, layoutPos, builtInLayoutRegistry)).toBe(true);
    await animationFrames(2);
    const authorSectionsAfterAppend = Array.from(
      host.querySelectorAll<HTMLElement>(".sc-course-illustrated-explanation__section"),
    );
    expect(authorSectionsAfterAppend).toHaveLength(3);
    const [a0, a1, a2] = [
      requirePresent(authorSectionsAfterAppend[0]).getBoundingClientRect(),
      requirePresent(authorSectionsAfterAppend[1]).getBoundingClientRect(),
      requirePresent(authorSectionsAfterAppend[2]).getBoundingClientRect(),
    ];
    expect(a1.right).toBeLessThanOrEqual(a0.left + 1);
    expect(a2.top).toBeGreaterThanOrEqual(Math.max(a0.bottom, a1.bottom) - 1);

    // Duplicate the media section (child index 1).
    const layoutNode = requirePresent(editor.state.doc.nodeAt(layoutPos));
    const mediaSectionPos = layoutPos + 1 + layoutNode.child(0).nodeSize;
    expect(
      duplicateLayoutSectionAt(
        editor,
        mediaSectionPos,
        authoringComposition.capabilities.contentIdentity.rewrites,
      ),
    ).toBe(true);
    await animationFrames(2);
    const authorSectionsAfterDup = Array.from(
      host.querySelectorAll<HTMLElement>(".sc-course-illustrated-explanation__section"),
    );
    expect(authorSectionsAfterDup).toHaveLength(4);
    const dupRects = authorSectionsAfterDup.map((el) => el.getBoundingClientRect());
    expect(requirePresent(dupRects[2]).top).toBeGreaterThanOrEqual(
      Math.max(requirePresent(dupRects[0]).bottom, requirePresent(dupRects[1]).bottom) - 1,
    );
    expect(requirePresent(dupRects[3]).top).toBeGreaterThanOrEqual(
      requirePresent(dupRects[2]).bottom - 1,
    );
  });

  it("exposes visible, hit-testable controls at active layout and touch/no-hover with 70px heading clearance and consistent placement metadata", async () => {
    await page.viewport(1280, 900);

    // Finding (5): Verify consistent left/right option ordering, labels, and symmetric icons.
    const illustratedPlacement = illustratedExplanationLayoutDefinition.configuration.controls.find(
      (control) => control.name === "mediaPosition",
    );
    const stickyPlacement = stickyIllustrationLayoutDefinition.configuration.controls.find(
      (control) => control.name === "mediaPosition",
    );
    expect(illustratedPlacement?.kind).toBe("select");
    expect(stickyPlacement?.kind).toBe("select");
    if (illustratedPlacement?.kind === "select" && stickyPlacement?.kind === "select") {
      expect(
        illustratedPlacement.options?.map((o) => ({ value: o.value, label: o.label })),
      ).toEqual([
        { value: "start", label: "Left" },
        { value: "end", label: "Right" },
      ]);
      expect(stickyPlacement.options?.map((o) => ({ value: o.value, label: o.label }))).toEqual([
        { value: "start", label: "Left" },
        { value: "end", label: "Right" },
      ]);
      expect(illustratedPlacement.options?.[0]?.icon).toBe(stickyPlacement.options?.[0]?.icon);
      expect(illustratedPlacement.options?.[1]?.icon).toBe(stickyPlacement.options?.[1]?.icon);
      expect(illustratedPlacement.options?.[0]?.icon).not.toBe(
        illustratedPlacement.options?.[1]?.icon,
      );
    }

    const lead = createEditorialLeadContent({ tone: "default", alignment: "start" });
    setNodeText(
      requirePresent(lead.content?.[0]?.content?.[0]?.content?.[0]),
      "A deliberately long editorial headline that must wrap cleanly before reaching the section reorder and options controls",
    );
    setNodeText(
      requirePresent(lead.content?.[1]?.content?.[0]?.content?.[0]),
      "A deliberately long editorial lead supporting context paragraph that wraps across lines and must clear the section reorder and options controls.",
    );

    const illustrated = createIllustratedExplanationContent({
      mediaPosition: "end",
      proportion: "balanced",
      surface: "plain",
    });
    setNodeText(
      requirePresent(
        requirePresent(requirePresent(illustrated.content?.[0]?.content?.[0]).content)[0],
      ),
      "A deliberately long illustrated explanation heading that must stay clear of the 70px section controls",
    );
    setNodeText(
      requirePresent(
        requirePresent(requirePresent(illustrated.content?.[0]?.content?.[0]).content)[1],
      ),
      "Explanation body text.",
    );
    // Populate the image so MediaReplaceButton renders in authoring mode.
    requirePresent(requirePresent(illustrated.content?.[1]?.content?.[0]).content)[0] = {
      type: "image_block",
      attrs: {
        id: createEmbeddedNodeId(),
        data: {
          mode: "managed",
          mediaId: "refraction-diagram",
          alt: "Optical refraction diagram for populated authoring hit test",
        },
      },
    };
    setNodeText(
      requirePresent(
        requirePresent(requirePresent(illustrated.content?.[1]?.content?.[0]).content)[1],
      ),
      "A deliberately long figure caption beneath the populated optical refraction diagram that wraps cleanly without overlapping any controls.",
    );

    // Second illustrated-explanation with its media image removed so a long caption leads the media section.
    const illustratedCaptionLeading = createIllustratedExplanationContent({
      mediaPosition: "start",
      proportion: "balanced",
      surface: "tinted",
    });
    setNodeText(
      requirePresent(
        requirePresent(
          requirePresent(requirePresent(illustratedCaptionLeading.content?.[0]?.content)[0])
            .content,
        )[0],
      ),
      "Illustrated explanation whose media image was removed leaving a leading caption",
    );
    requirePresent(requirePresent(illustratedCaptionLeading.content?.[1]?.content)[0]).content = [
      {
        type: "paragraph",
        attrs: { id: createEmbeddedNodeId() },
        content: [
          {
            type: "text",
            text: "A deliberately long leading media caption remaining after the image block is removed that must never collide with the section handle or options trigger.",
          },
        ],
      },
    ];

    const { editor, host } = await mountAuthoringPage(
      pageDocument([lead, illustrated, illustratedCaptionLeading]),
      "light",
    );

    // Wait for populated image and its MediaReplaceButton to mount in authoring mode.
    await waitForCondition(() =>
      host.querySelector<HTMLButtonElement>(
        '[data-authoring-frame="layout"][data-layout-kind="illustrated-explanation"] .sc-app-media-replace-button',
      ),
    );

    // Activate editorial-lead by focusing caret inside its heading (no pointer hover!).
    const leadHeadingPos = findSectionChildPos(editor, "editorial-lead", 0, "heading");
    editor.commands.focus(leadHeadingPos + 1);
    const leadFrame = requiredElement<HTMLElement>(
      host,
      '[data-authoring-frame="layout"][data-layout-kind="editorial-lead"]',
    );
    await waitForCondition(() => leadFrame.hasAttribute("data-authoring-chrome-active"));
    await animationFrames(2);

    // Finding (2): Controls on both lead and supporting sections must be visible, pointer-events: auto, and hit-testable when active (no hover).
    const leadHandles = Array.from(
      leadFrame.querySelectorAll<HTMLButtonElement>(".sc-app-editorial-lead-handle"),
    );
    const leadActions = Array.from(
      leadFrame.querySelectorAll<HTMLButtonElement>(".sc-app-editorial-lead-action"),
    );
    expect(leadHandles).toHaveLength(2);
    expect(leadActions).toHaveLength(2);
    const [leadHandle, supportingHandle] = [
      requirePresent(leadHandles[0]),
      requirePresent(leadHandles[1]),
    ];
    const [leadAction, supportingAction] = [
      requirePresent(leadActions[0]),
      requirePresent(leadActions[1]),
    ];
    await waitForCondition(
      () =>
        Number.parseFloat(getComputedStyle(leadHandle).opacity) >= 0.99 &&
        Number.parseFloat(getComputedStyle(leadAction).opacity) >= 0.99 &&
        Number.parseFloat(getComputedStyle(supportingHandle).opacity) >= 0.99 &&
        Number.parseFloat(getComputedStyle(supportingAction).opacity) >= 0.99,
    );
    for (const btn of [leadHandle, leadAction, supportingHandle, supportingAction]) {
      expect(getComputedStyle(btn).pointerEvents).toBe("auto");
      assertButtonHitTestable(btn);
    }

    // Finding (7): Heading and supporting text must reserve >= 70px clearance from the controls box.
    const leadControlsList = Array.from(
      leadFrame.querySelectorAll<HTMLElement>(".sc-course-editorial-lead__section-controls"),
    );
    expect(leadControlsList).toHaveLength(2);
    const [leadControls, supportingControls] = [
      requirePresent(leadControlsList[0]),
      requirePresent(leadControlsList[1]),
    ];
    const leadH1 = requiredElement<HTMLElement>(leadFrame, "h1");
    const supportingP = requiredElement<HTMLElement>(
      leadFrame,
      '[data-editorial-lead-role="supporting"] p',
    );
    expect(leadControls.getBoundingClientRect().width).toBeGreaterThanOrEqual(68);
    expect(assertHeadingClearsControls(leadH1, leadControls)).toBeGreaterThan(0);
    assertHeadingClearsControls(supportingP, supportingControls);

    // Activate illustrated-explanation without hover and check controls on BOTH explanation and populated media sections + clearance.
    const illHeadingPos = findSectionChildPos(editor, "illustrated-explanation", 0, "heading");
    editor.commands.focus(illHeadingPos + 1);
    const illFrames = Array.from(
      host.querySelectorAll<HTMLElement>(
        '[data-authoring-frame="layout"][data-layout-kind="illustrated-explanation"]',
      ),
    );
    expect(illFrames).toHaveLength(2);
    const [illFrame, illCaptionLeadingFrame] = [
      requirePresent(illFrames[0]),
      requirePresent(illFrames[1]),
    ];
    await waitForCondition(() => illFrame.hasAttribute("data-authoring-chrome-active"));

    const illHandles = Array.from(
      illFrame.querySelectorAll<HTMLButtonElement>(".sc-app-illustrated-explanation-handle"),
    );
    const illActions = Array.from(
      illFrame.querySelectorAll<HTMLButtonElement>(".sc-app-illustrated-explanation-action"),
    );
    expect(illHandles).toHaveLength(2);
    expect(illActions).toHaveLength(2);
    const [illHandle, illMediaHandle] = [
      requirePresent(illHandles[0]),
      requirePresent(illHandles[1]),
    ];
    const [illAction, illMediaAction] = [
      requirePresent(illActions[0]),
      requirePresent(illActions[1]),
    ];
    const illReplaceButton = requiredElement<HTMLButtonElement>(
      illFrame,
      ".sc-app-media-replace-button",
    );
    await waitForCondition(
      () =>
        Number.parseFloat(getComputedStyle(illHandle).opacity) >= 0.99 &&
        Number.parseFloat(getComputedStyle(illAction).opacity) >= 0.99 &&
        Number.parseFloat(getComputedStyle(illMediaHandle).opacity) >= 0.99 &&
        Number.parseFloat(getComputedStyle(illMediaAction).opacity) >= 0.99,
    );
    for (const btn of [illHandle, illAction, illMediaHandle, illMediaAction, illReplaceButton]) {
      expect(getComputedStyle(btn).pointerEvents).toBe("auto");
      assertButtonHitTestable(btn);
    }
    // Multi-point hit tests on media section controls while MediaReplaceButton is transparent on desktop.
    assertButtonEdgesHitTestable(illMediaHandle);
    assertButtonEdgesHitTestable(illMediaAction);
    // Populated image replace button must never overlap the media section's handle or options button.
    assertRectsDisjoint(
      illMediaHandle.getBoundingClientRect(),
      illReplaceButton.getBoundingClientRect(),
    );
    assertRectsDisjoint(
      illMediaAction.getBoundingClientRect(),
      illReplaceButton.getBoundingClientRect(),
    );

    // Hover the populated image stage on desktop so MediaReplaceButton becomes opaque and stays hit-testable + clickable.
    const illMediaStage = requiredElement<HTMLElement>(
      illFrame,
      '[data-illustrated-explanation-role="media"] .sc-course-image-block__stage',
    );
    await userEvent.hover(illMediaStage);
    await waitForCondition(
      () => Number.parseFloat(getComputedStyle(illReplaceButton).opacity) >= 0.99,
    );
    assertButtonHitTestable(illReplaceButton);
    assertButtonHitTestable(illMediaHandle);
    assertButtonHitTestable(illMediaAction);
    assertRectsDisjoint(
      illMediaHandle.getBoundingClientRect(),
      illReplaceButton.getBoundingClientRect(),
    );
    assertRectsDisjoint(
      illMediaAction.getBoundingClientRect(),
      illReplaceButton.getBoundingClientRect(),
    );
    await userEvent.click(illReplaceButton);
    await waitForCondition(() => document.body.querySelector('[role="dialog"]'));
    await userEvent.keyboard("{Escape}");
    await waitForCondition(() => !document.body.querySelector('[role="dialog"]'));
    await userEvent.unhover(illMediaStage);

    const illControlsList = Array.from(
      illFrame.querySelectorAll<HTMLElement>(
        ".sc-course-illustrated-explanation__section-controls",
      ),
    );
    expect(illControlsList).toHaveLength(2);
    const [illControls, illMediaControls] = [
      requirePresent(illControlsList[0]),
      requirePresent(illControlsList[1]),
    ];
    const illH2 = requiredElement<HTMLElement>(illFrame, "h2");
    const illCaption = requiredElement<HTMLElement>(
      illFrame,
      '[data-illustrated-explanation-role="media"] p',
    );
    assertHeadingClearsControls(illH2, illControls);
    assertHeadingClearsControls(illCaption, illMediaControls);

    // Leading media caption after image removed must also clear the media section controls.
    const captionLeadingMediaSurface = requiredElement<HTMLElement>(
      illCaptionLeadingFrame,
      '.sc-course-illustrated-explanation__section-surface[data-illustrated-explanation-role="media"]',
    );
    const captionLeadingMediaControls = requiredElement<HTMLElement>(
      captionLeadingMediaSurface,
      ".sc-course-illustrated-explanation__section-controls",
    );
    const captionLeadingP = requiredElement<HTMLElement>(captionLeadingMediaSurface, "p");
    assertHeadingClearsControls(captionLeadingP, captionLeadingMediaControls);

    // Verify desktop 200% zoom still preserves clearance with zero horizontal overflow.
    document.documentElement.style.fontSize = "200%";
    await animationFrames(3);
    assertHeadingClearsControls(leadH1, leadControls);
    assertHeadingClearsControls(supportingP, supportingControls);
    assertHeadingClearsControls(illH2, illControls);
    assertHeadingClearsControls(illCaption, illMediaControls);
    assertHeadingClearsControls(captionLeadingP, captionLeadingMediaControls);
    assertRectsDisjoint(
      illMediaHandle.getBoundingClientRect(),
      illReplaceButton.getBoundingClientRect(),
    );
    assertRectsDisjoint(
      illMediaAction.getBoundingClientRect(),
      illReplaceButton.getBoundingClientRect(),
    );
    expect(host.scrollWidth).toBeLessThanOrEqual(host.clientWidth + 2);
    document.documentElement.style.fontSize = "";
    await animationFrames(2);

    // Finding (2) touch / no-hover: Emulate touch device (hover: none, pointer: coarse) at narrow 320px width and blur editor.
    const cdpSession = cdp();
    await cdpSession.send("Emulation.setTouchEmulationEnabled", {
      enabled: true,
      maxTouchPoints: 5,
    });
    await cdpSession.send("Emulation.setDeviceMetricsOverride", {
      width: 320,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    try {
      const activeElement = document.activeElement;
      if (activeElement instanceof HTMLElement || activeElement instanceof SVGElement) {
        activeElement.blur();
      }
      await animationFrames(3);
      expect(window.matchMedia("(hover: none)").matches).toBe(true);

      for (const btn of [
        leadHandle,
        leadAction,
        supportingHandle,
        supportingAction,
        illHandle,
        illAction,
        illMediaHandle,
        illMediaAction,
        illReplaceButton,
      ]) {
        await waitForCondition(() => Number.parseFloat(getComputedStyle(btn).opacity) >= 0.99);
        expect(getComputedStyle(btn).pointerEvents).toBe("auto");
        assertButtonHitTestable(btn);
      }
      assertRectsDisjoint(
        illMediaHandle.getBoundingClientRect(),
        illReplaceButton.getBoundingClientRect(),
      );
      assertRectsDisjoint(
        illMediaAction.getBoundingClientRect(),
        illReplaceButton.getBoundingClientRect(),
      );
      assertHeadingClearsControls(leadH1, leadControls);
      assertHeadingClearsControls(supportingP, supportingControls);
      assertHeadingClearsControls(illH2, illControls);
      assertHeadingClearsControls(illCaption, illMediaControls);
      assertHeadingClearsControls(captionLeadingP, captionLeadingMediaControls);
    } finally {
      await cdpSession.send("Emulation.clearDeviceMetricsOverride");
      await cdpSession.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  });
});

function richFlowLearnerDocument(): JSONContent {
  const lead = createEditorialLeadContent({ tone: "default", alignment: "start" });
  setNodeText(
    requirePresent(lead.content?.[0]?.content?.[0]?.content?.[0]),
    "How refraction guides light through lenses",
  );
  setNodeText(
    requirePresent(lead.content?.[0]?.content?.[0]?.content?.[1]),
    "Refraction bends a beam whenever light crosses between materials with different optical densities, letting curved glass focus images cleanly.",
  );
  requirePresent(lead.content?.[1]?.content?.[0]).content = [
    {
      type: "heading",
      attrs: { id: createEmbeddedNodeId(), level: 3 },
      content: [{ type: "text", text: "Lesson focus" }],
    },
    {
      type: "paragraph",
      attrs: { id: createEmbeddedNodeId() },
      content: [
        { type: "text", text: "Compare incident angles with wave speed changes in " },
        {
          type: "text",
          text: "Snell's law",
          marks: [{ type: "link", attrs: { href: "#snells-law" } }],
        },
        { type: "text", text: " before working through missing-asset resilience." },
      ],
    },
  ];

  const illustrated = createIllustratedExplanationContent({
    mediaPosition: "end",
    proportion: "balanced",
    surface: "tinted",
  });
  setNodeText(
    requirePresent(
      requirePresent(requirePresent(illustrated.content?.[0]?.content?.[0]).content)[0],
    ),
    "Tracing a ray across an air-to-glass boundary",
  );
  requirePresent(illustrated.content?.[0]?.content?.[0]?.content)[1] = {
    type: "paragraph",
    attrs: { id: createEmbeddedNodeId() },
    content: [
      {
        type: "text",
        text: "When a ray enters crown glass from air at an oblique angle, its speed drops and the beam bends toward the perpendicular normal line. ",
      },
      {
        type: "text",
        text: "Review boundary geometry",
        marks: [{ type: "link", attrs: { href: "#boundary-geometry" } }],
      },
      { type: "text", text: " to predict the exact exit path." },
    ],
  };
  requirePresent(illustrated.content?.[1]?.content?.[0]?.content)[0] = {
    type: "image_block",
    attrs: {
      id: createEmbeddedNodeId(),
      data: {
        mode: "managed",
        mediaId: "refraction-diagram",
        alt: "Incident ray in air bending toward the normal as a refracted ray in crown glass",
      },
    },
  };
  setNodeText(
    requirePresent(
      requirePresent(requirePresent(illustrated.content?.[1]?.content?.[0]).content)[1],
    ),
    "Figure 1: Optical refraction from air (n = 1.00) into crown glass (n = 1.52).",
  );

  const missingAssetStress = createIllustratedExplanationContent({
    mediaPosition: "start",
    proportion: "text-wide",
    surface: "plain",
  });
  setNodeText(
    requirePresent(
      requirePresent(requirePresent(missingAssetStress.content?.[0]?.content?.[0]).content)[0],
    ),
    "Understanding SupercalifragilisticexpialidociousPhotogrammetryCalibrationPipeline resilience when an editorial figure has not yet been uploaded",
  );
  setNodeText(
    requirePresent(
      requirePresent(requirePresent(missingAssetStress.content?.[0]?.content?.[0]).content)[1],
    ),
    "Even when an illustration is unavailable or awaiting upload, the narrative explanation and figure caption preserve reading order and comfortable contrast.",
  );
  setNodeText(
    requirePresent(
      requirePresent(requirePresent(missingAssetStress.content?.[1]?.content?.[0]).content)[1],
    ),
    "Figure 2: Placeholder frame while the calibrated lens diagram is pending upload.",
  );

  return pageDocument([lead, illustrated, missingAssetStress]);
}

function pageDocument(blocks: JSONContent[]): JSONContent {
  const document = createScaffoldDocumentContent({
    mode: "page",
    surfaceId: "flowpage0001",
  });
  const surface = document.content?.[0]?.content?.[0];
  if (!surface) throw new Error("Expected Page surface.");
  surface.content = blocks;
  return document;
}

function setNodeText(node: JSONContent, text: string): void {
  node.content = [{ type: "text", text }];
}

async function mountAuthoringPage(
  content: JSONContent,
  appearance: "light" | "dark",
): Promise<{ editor: Editor; host: HTMLElement }> {
  document.body.style.margin = "0";
  document.body.style.background = appearance === "dark" ? "#111113" : "#f4f4f5";

  const host = document.createElement("div");
  host.style.cssText =
    "box-sizing: border-box; width: 100%; min-height: 100vh; padding: 32px; display: flex; justify-content: center;";
  const ownerRoot = document.createElement("div");
  for (const [name, value] of Object.entries(authoringInteractionRootAttributes())) {
    ownerRoot.setAttribute(name, value);
  }
  ownerRoot.style.cssText = "width: 100%; max-width: 960px;";
  host.append(ownerRoot);
  document.body.append(host);
  mountedHosts.push(host);

  const editor = new Editor({
    extensions: [
      ...createCourseDocumentAuthoringExtensions({
        editable: true,
        composition: authoringComposition,
      }),
      UndoRedo,
    ],
    content,
  });
  mountedEditors.push(editor);

  const root = createRoot(ownerRoot);
  mountedRoots.push(root);
  root.render(
    <AppThemeProvider appearance={appearance}>
      <div style={{ width: "100%" }}>
        <ScaffoldServicesProvider ports={{ media: testMediaPort }}>
          {createAuthoringMovementTestRoot(
            editor,
            <CourseThemeProvider
              theme={createDefaultPersistedCourseTheme()}
              appearance={appearance}
              hasBackground={true}
            >
              <div
                className="scaffold-authoring-surface-view"
                data-course-mode="page"
                data-overflow-mode="grow"
                data-surface-size="fluid"
              >
                <EditorContent editor={editor} />
              </div>
            </CourseThemeProvider>,
            ownerRoot,
          )}
        </ScaffoldServicesProvider>
      </div>
    </AppThemeProvider>,
  );

  await waitForCondition(
    () =>
      (ownerRoot.querySelector(".sc-course-editorial-lead") ||
        ownerRoot.querySelector(".sc-course-illustrated-explanation")) &&
      (!ownerRoot.querySelector('[data-node="image_block"]') ||
        ownerRoot.querySelector(".sc-app-image-block-empty-action") ||
        ownerRoot.querySelector(".sc-course-image-block__stage")),
  );
  await animationFrames(2);

  return { editor, host: ownerRoot };
}

async function mountLearnerPage(
  content: JSONContent,
  width: number,
  appearance: "light" | "dark",
  designId = "scaffold-flow",
): Promise<{ host: HTMLElement }> {
  const readiness = checkRuntimeDocumentReadiness(content, runtimeComposition);
  if (readiness.status !== "supported") {
    throw new Error(`Expected prepared Flow learner document, got ${readiness.status}.`);
  }

  document.body.style.margin = "0";
  document.body.style.background = appearance === "dark" ? "#111113" : "#ffffff";

  let readyEditor: Editor | null = null;
  const host = document.createElement("div");
  host.style.width = `${width}px`;
  host.style.minHeight = "100vh";
  host.style.background = appearance === "dark" ? "#111113" : "#ffffff";
  document.body.append(host);
  mountedHosts.push(host);

  const root = createRoot(host);
  mountedRoots.push(root);
  const hostCanvas = appearance === "dark" ? "#111113" : "#ffffff";
  root.render(
    createAssessmentRuntimeTestRoot({
      children: (
        <div style={{ background: hostCanvas, minHeight: "100vh", width: "100%" }}>
          <ScaffoldServicesProvider ports={{ media: testMediaPort }}>
            <CourseThemeProvider
              theme={{
                ...createDefaultPersistedCourseTheme(),
                design: { id: designId, revision: "1" },
              }}
              appearance={appearance}
              hasBackground={false}
            >
              <PagePlayer
                preparedDocument={readiness.preparedDocument}
                surfaceId="flowpage0001"
                onRendererReady={(editor) => {
                  readyEditor = editor;
                }}
              />
            </CourseThemeProvider>
          </ScaffoldServicesProvider>
        </div>
      ),
    }),
  );

  await waitForCondition(
    () =>
      readyEditor !== null &&
      host.querySelector(".scaffold-runtime-surface-view") &&
      (!host.querySelector('[data-node="image_block"]') ||
        (host.querySelector(".sc-course-image-block__stage") &&
          !host.querySelector('[data-image-state="loading"]'))),
  );
  await animationFrames(2);
  return { host };
}

function findFirstPos(editor: Editor, nodeType: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found === -1 && node.type.name === nodeType) {
      found = pos;
      return false;
    }
    return true;
  });
  if (found < 0) throw new Error(`Missing "${nodeType}" node.`);
  return found;
}

function findSectionChildPos(
  editor: Editor,
  variant: string,
  sectionIndex: number,
  childType: string,
): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== "layout" || node.attrs["variant"] !== variant) return true;
    let offset = pos + 1;
    for (let index = 0; index < node.childCount; index += 1) {
      const section = node.child(index);
      if (index === sectionIndex) {
        section.descendants((descendant, relPos) => {
          if (found === -1 && descendant.type.name === childType) {
            found = offset + 1 + relPos;
            return false;
          }
          return true;
        });
        return false;
      }
      offset += section.nodeSize;
    }
    return false;
  });
  if (found < 0) {
    throw new Error(`Missing "${childType}" in "${variant}" section ${sectionIndex}.`);
  }
  return found;
}

function layoutSectionIds(editor: Editor, variant: string): string[] {
  const ids: string[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name !== "layout" || node.attrs["variant"] !== variant) return true;
    node.forEach((section) => {
      if (section.type.name === "section" && typeof section.attrs["id"] === "string") {
        ids.push(section.attrs["id"]);
      }
    });
    return false;
  });
  return ids;
}

function requiredElement<T extends Element>(root: ParentNode, selector: string): T {
  const match = root.querySelector<T>(selector);
  if (!match) throw new Error(`Expected element matching "${selector}".`);
  return match;
}

type Rgb = readonly [number, number, number];
type Rgba = readonly [number, number, number, number];

function contrastRatioOf(element: HTMLElement, canvasRgb: Rgb): number {
  const foreground = parseCssColor(getComputedStyle(element).color);
  const background = effectiveBackgroundRgb(element, canvasRgb);
  const blendedFg = blendRgba(foreground, background);
  const l1 = relativeLuminance(blendedFg);
  const l2 = relativeLuminance(background);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function effectiveBackgroundRgb(element: HTMLElement, canvasRgb: Rgb): Rgb {
  const layers: Rgba[] = [];
  let current: HTMLElement | null = element;
  while (current) {
    const parsed = parseCssColor(getComputedStyle(current).backgroundColor);
    if (parsed[3] > 0) layers.push(parsed);
    current = current.parentElement;
  }
  let rgb: Rgb = canvasRgb;
  for (let index = layers.length - 1; index >= 0; index -= 1) {
    rgb = blendRgba(requirePresent(layers[index]), rgb);
  }
  return rgb;
}

function blendRgba(foreground: Rgba, background: Rgb): Rgb {
  const alpha = foreground[3];
  return [
    foreground[0] * alpha + background[0] * (1 - alpha),
    foreground[1] * alpha + background[1] * (1 - alpha),
    foreground[2] * alpha + background[2] * (1 - alpha),
  ];
}

function parseCssColor(value: string): Rgba {
  const probe = document.createElement("canvas");
  probe.width = 1;
  probe.height = 1;
  const ctx = probe.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable.");
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = value;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return [r ?? 0, g ?? 0, b ?? 0, (a ?? 255) / 255];
}

function relativeLuminance([r, g, b]: Rgb): number {
  const channel = (value: number) => {
    const normalized = value / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

async function waitForCondition(condition: () => unknown): Promise<void> {
  const deadline = performance.now() + 8_000;
  while (!condition()) {
    if (performance.now() > deadline) {
      throw new Error("Timed out waiting for Flow browser test state.");
    }
    await animationFrames(1);
  }
  await animationFrames(1);
}

function assertButtonHitTestable(button: HTMLButtonElement): void {
  button.scrollIntoView({ block: "center", inline: "nearest" });
  const rect = button.getBoundingClientRect();
  expect(rect.width, `button "${button.getAttribute("aria-label")}" width`).toBeGreaterThan(0);
  expect(rect.height, `button "${button.getAttribute("aria-label")}" height`).toBeGreaterThan(0);
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const hit = document.elementFromPoint(cx, cy);
  expect(
    hit === button || (hit !== null && button.contains(hit)),
    `Expected elementFromPoint(${Math.round(cx)}, ${Math.round(cy)}) to hit "${button.getAttribute("aria-label")}", got ${hit?.tagName}.${hit?.className}`,
  ).toBe(true);
}

function assertButtonEdgesHitTestable(button: HTMLButtonElement): void {
  button.scrollIntoView({ block: "center", inline: "nearest" });
  const target =
    button.querySelector<HTMLElement>(".sc-app-compact-movement-handle__visual") ?? button;
  const rect = target.getBoundingClientRect();
  const points: ReadonlyArray<readonly [number, number]> = [
    [rect.left + rect.width / 2, rect.top + rect.height / 2],
    [rect.left + Math.min(3, rect.width / 4), rect.top + rect.height / 2],
    [rect.right - Math.min(3, rect.width / 4), rect.top + rect.height / 2],
    [rect.left + rect.width / 2, rect.top + Math.min(3, rect.height / 4)],
    [rect.left + rect.width / 2, rect.bottom - Math.min(3, rect.height / 4)],
  ];
  for (const [x, y] of points) {
    const hit = document.elementFromPoint(x, y);
    expect(
      hit === button || (hit !== null && button.contains(hit)),
      `Expected elementFromPoint(${Math.round(x)}, ${Math.round(y)}) to hit "${button.getAttribute("aria-label")}", got ${hit?.tagName}.${hit?.className}`,
    ).toBe(true);
  }
}

function assertRectsDisjoint(a: DOMRect, b: DOMRect): void {
  const overlapsHorizontally = a.left < b.right - 1 && a.right > b.left + 1;
  const overlapsVertically = a.top < b.bottom - 1 && a.bottom > b.top + 1;
  expect(
    overlapsHorizontally && overlapsVertically,
    `Expected rects (${Math.round(a.left)},${Math.round(a.top)},${Math.round(a.right)},${Math.round(a.bottom)}) and (${Math.round(b.left)},${Math.round(b.top)},${Math.round(b.right)},${Math.round(b.bottom)}) not to overlap`,
  ).toBe(false);
}

function assertHeadingClearsControls(heading: HTMLElement, controls: HTMLElement): number {
  const controlsRect = controls.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(heading);
  const lineRects = Array.from(range.getClientRects()).filter(
    (rect) => rect.width > 0 && rect.height > 0,
  );
  expect(lineRects.length).toBeGreaterThan(0);
  let adjacentLines = 0;
  for (const line of lineRects) {
    // A caption below the controls can use the full width of the media section.
    const clearVertically =
      line.top >= controlsRect.bottom - 1 || line.bottom <= controlsRect.top + 1;
    if (!clearVertically) adjacentLines++;
    expect(
      clearVertically || line.right <= controlsRect.left + 1,
      `Text line (${line.right}, ${line.top}–${line.bottom}) overlaps controls (${controlsRect.left}, ${controlsRect.top}–${controlsRect.bottom})`,
    ).toBe(true);
  }
  return adjacentLines;
}

async function animationFrames(count: number): Promise<void> {
  for (let frame = 0; frame < count; frame += 1) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}
