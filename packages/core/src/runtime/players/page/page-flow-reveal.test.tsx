// @vitest-environment happy-dom

import { Editor, type JSONContent } from "@tiptap/core";
import { UndoRedo } from "@tiptap/extensions";
import { EditorContent } from "@tiptap/react";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { StrictMode, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { createEditorialLeadContent } from "@/editor/arrangements/layout/editorial-lead/editorial-lead-content";
import { editorialLeadLayoutDefinition } from "@/editor/arrangements/layout/editorial-lead/editorial-lead-definition";
import { createIllustratedExplanationContent } from "@/editor/arrangements/layout/illustrated-explanation/illustrated-explanation-content";
import { illustratedExplanationLayoutDefinition } from "@/editor/arrangements/layout/illustrated-explanation/illustrated-explanation-definition";
import { triggerFlowAppearancePreview } from "@/editor/arrangements/layout/authoring/flow-appearance-preview";
import {
  FLOW_APPEARANCE_ATTR,
  FLOW_REVEAL_ITEM_ATTR,
  FLOW_REVEAL_PREVIEW_ATTR,
  FLOW_REVEAL_STATE_ATTR,
  FLOW_REVEAL_TARGET_ATTR,
} from "@/editor/arrangements/layout/shared/model/flow-appearance";
import { createAuthoringMovementTestRoot } from "@/editor/movement/tests/authoring-movement-test-root";
import { createAuthoringNodeTarget } from "@/editor/prosemirror/authoring-target";
import { applySettingsSheetSettings } from "@/editor/shell/settings/sheets/ConfigurationSettingsSheet";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { createAssessmentRuntimeTestRoot } from "@/runtime/assessment/test-utils";
import { requirePresent } from "@/runtime/foundation/testing/require-present";
import { checkRuntimeDocumentReadiness } from "@/runtime/renderer/CourseDocumentRuntimeRenderer";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import { PagePlayer } from "./PagePlayer";
import { attachPageFlowReveal } from "./page-flow-reveal";

const authoringComposition = createCoreScaffoldAuthoringComposition();
const runtimeComposition = createCoreScaffoldRuntimeComposition();

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("page-flow-reveal unit guarantees", () => {
  it("reveals targets immediately when IntersectionObserver is unavailable", () => {
    const originalObserver = window.IntersectionObserver;
    const host = document.createElement("div");
    const target = createRevealTarget("fade");
    host.append(target);
    document.body.append(host);

    Object.defineProperty(window, "IntersectionObserver", {
      configurable: true,
      value: undefined,
    });

    try {
      expect(target.getAttribute(FLOW_REVEAL_STATE_ATTR)).toBeNull();
      const dispose = attachPageFlowReveal(host);
      expect(target.getAttribute(FLOW_REVEAL_STATE_ATTR)).toBe("revealed");
      dispose();
    } finally {
      Object.defineProperty(window, "IntersectionObserver", {
        configurable: true,
        value: originalObserver,
      });
      host.remove();
    }
  });

  it("reveals pending targets immediately when reduced motion is enabled or toggled on", () => {
    const listeners = new Set<EventListenerOrEventListenerObject>();
    let reduced = false;
    let reducedMotionQuery: MediaQueryList | undefined;
    const matchMediaSpy = vi.spyOn(window, "matchMedia").mockImplementation((query) => {
      class TestMediaQuery extends EventTarget {
        get matches() {
          return query.includes("prefers-reduced-motion") && reduced;
        }

        override addEventListener(
          type: string,
          listener: EventListenerOrEventListenerObject | null,
          options?: boolean | AddEventListenerOptions,
        ) {
          if (type === "change" && listener) listeners.add(listener);
          super.addEventListener(type, listener, options);
        }

        override removeEventListener(
          type: string,
          listener: EventListenerOrEventListenerObject | null,
          options?: boolean | EventListenerOptions,
        ) {
          if (type === "change" && listener) listeners.delete(listener);
          super.removeEventListener(type, listener, options);
        }
      }
      const mediaQuery: MediaQueryList = Object.assign(new TestMediaQuery(), {
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
      });
      if (query.includes("prefers-reduced-motion")) reducedMotionQuery = mediaQuery;
      return mediaQuery;
    });

    const observed = new Set<Element>();
    let disconnectCount = 0;
    const originalObserver = window.IntersectionObserver;
    class FakeObserver {
      observe(el: Element) {
        observed.add(el);
      }
      unobserve(el: Element) {
        observed.delete(el);
      }
      disconnect() {
        disconnectCount += 1;
        observed.clear();
      }
    }
    Object.defineProperty(window, "IntersectionObserver", {
      configurable: true,
      value: FakeObserver,
    });

    const host = document.createElement("div");
    const target = createRevealTarget("stagger");
    target.getBoundingClientRect = () => new DOMRect(0, 1200, 600, 200);
    host.append(target);
    document.body.append(host);

    const originalInnerHeight = window.innerHeight;
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });

    try {
      const dispose = attachPageFlowReveal(host);
      expect(target.getAttribute(FLOW_REVEAL_STATE_ATTR)).toBe("pending");
      expect(observed.has(target)).toBe(true);

      const mediaQuery = requirePresent(reducedMotionQuery);
      reduced = true;
      mediaQuery.dispatchEvent(new Event("change"));

      expect(target.getAttribute(FLOW_REVEAL_STATE_ATTR)).toBe("revealed");
      expect(disconnectCount).toBeGreaterThanOrEqual(1);
      expect(observed.size).toBe(0);

      dispose();
      expect(listeners.size).toBe(0);
    } finally {
      Object.defineProperty(window, "IntersectionObserver", {
        configurable: true,
        value: originalObserver,
      });
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        value: originalInnerHeight,
      });
      matchMediaSpy.mockRestore();
      host.remove();
    }
  });

  it("disconnects every IntersectionObserver cleanly under React StrictMode mount and unmount", async () => {
    let created = 0;
    let disconnected = 0;
    const originalObserver = window.IntersectionObserver;
    class CountingObserver {
      constructor() {
        created += 1;
      }
      observe() {}
      unobserve() {}
      disconnect() {
        disconnected += 1;
      }
    }
    Object.defineProperty(window, "IntersectionObserver", {
      configurable: true,
      value: CountingObserver,
    });

    const doc = pageDocument([
      createEditorialLeadContent({ tone: "default", alignment: "start", appearance: "fade" }),
    ]);
    const readiness = checkRuntimeDocumentReadiness(doc, runtimeComposition);
    if (readiness.status !== "supported") {
      throw new Error(`Expected supported document, got ${readiness.status}.`);
    }

    try {
      const { unmount } = render(
        createElement(
          StrictMode,
          null,
          createAssessmentRuntimeTestRoot({
            children: (
              <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
                <PagePlayer
                  preparedDocument={readiness.preparedDocument}
                  surfaceId="flowstrict01"
                />
              </CourseThemeProvider>
            ),
          }),
        ),
      );

      await waitFor(() => {
        expect(document.body.querySelector(".sc-course-editorial-lead")).not.toBeNull();
      });

      // StrictMode double-invokes mount -> cleanup -> mount, so at most 1 observer stays active.
      expect(created - disconnected).toBeLessThanOrEqual(1);

      unmount();
      expect(disconnected).toBe(created);
    } finally {
      Object.defineProperty(window, "IntersectionObserver", {
        configurable: true,
        value: originalObserver,
      });
    }
  });

  it("exposes a contextual author preview button only for fade/stagger and keeps authored history untouched", async () => {
    const noneLead = createEditorialLeadContent({
      tone: "default",
      alignment: "start",
      appearance: "none",
    });
    const staggerExplanation = createIllustratedExplanationContent({
      mediaPosition: "end",
      proportion: "balanced",
      surface: "plain",
      appearance: "stagger",
    });
    const layoutId = String(staggerExplanation.attrs?.["id"]);

    const editor = new Editor({
      extensions: [
        ...createCourseDocumentAuthoringExtensions({
          editable: true,
          composition: authoringComposition,
        }),
        UndoRedo,
      ],
      content: pageDocument([noneLead, staggerExplanation]),
    });

    const beforeJson = editor.getJSON();

    try {
      render(createAuthoringMovementTestRoot(editor, createElement(EditorContent, { editor })));

      await waitFor(() => {
        expect(document.body.querySelector(".sc-course-editorial-lead")).not.toBeNull();
        expect(document.body.querySelector(".sc-course-illustrated-explanation")).not.toBeNull();
      });

      const leadEl = requirePresent(document.body.querySelector(".sc-course-editorial-lead"));
      const explanationEl = requirePresent(
        document.body.querySelector(".sc-course-illustrated-explanation"),
      );

      // Contextual: hidden for appearance="none", shown for appearance="stagger".
      expect(leadEl.querySelector("[data-flow-appearance-preview-trigger]")).toBeNull();
      const previewButton = explanationEl.querySelector<HTMLButtonElement>(
        "[data-flow-appearance-preview-trigger]",
      );
      expect(previewButton).not.toBeNull();
      expect(editor.can().undo()).toBe(false);

      // A second mount with the same persisted ID cannot preview this editor.
      triggerFlowAppearancePreview(document.createElement("div"), layoutId);
      expect(explanationEl.hasAttribute(FLOW_REVEAL_PREVIEW_ATTR)).toBe(false);
      act(() => triggerFlowAppearancePreview(editor.view.dom, layoutId));
      expect(explanationEl.getAttribute(FLOW_REVEAL_PREVIEW_ATTR)).toBe("arming");
      fireEvent.click(requirePresent(previewButton));
      expect(explanationEl.getAttribute(FLOW_REVEAL_PREVIEW_ATTR)).toBe("arming");

      // Preview never writes to ProseMirror state or undo history.
      expect(editor.can().undo()).toBe(false);
      expect(editor.getJSON()).toEqual(beforeJson);
    } finally {
      editor.destroy();
    }
  });

  it("round-trips validated appearance settings through ConfigurationSettingsSheet apply and rejects invalid values", () => {
    const lead = createEditorialLeadContent(undefined);
    const explanation = createIllustratedExplanationContent(undefined);
    const leadId = String(lead.attrs?.["id"]);
    const explanationId = String(explanation.attrs?.["id"]);

    const editor = new Editor({
      extensions: [
        ...createCourseDocumentAuthoringExtensions({
          editable: true,
          composition: authoringComposition,
        }),
        UndoRedo,
      ],
      content: pageDocument([lead, explanation]),
    });

    try {
      const leadTarget = createAuthoringNodeTarget(editor, { id: leadId, nodeType: "layout" });
      const explanationTarget = createAuthoringNodeTarget(editor, {
        id: explanationId,
        nodeType: "layout",
      });

      const leadSaved = applySettingsSheetSettings({
        attr: editorialLeadLayoutDefinition.configuration.attr,
        schema: editorialLeadLayoutDefinition.configuration.schema,
        target: leadTarget,
        values: { tone: "accent", alignment: "center", appearance: "fade" },
      });
      expect(leadSaved).toEqual({ ok: true });
      expect(leadTarget.read()?.node.attrs["options"]).toEqual({
        tone: "accent",
        alignment: "center",
        appearance: "fade",
      });

      const explanationSaved = applySettingsSheetSettings({
        attr: illustratedExplanationLayoutDefinition.configuration.attr,
        schema: illustratedExplanationLayoutDefinition.configuration.schema,
        target: explanationTarget,
        values: {
          mediaPosition: "start",
          proportion: "media-wide",
          surface: "tinted",
          appearance: "stagger",
        },
      });
      expect(explanationSaved).toEqual({ ok: true });
      expect(explanationTarget.read()?.node.attrs["options"]).toEqual({
        mediaPosition: "start",
        proportion: "media-wide",
        surface: "tinted",
        appearance: "stagger",
      });

      const invalidSaved = applySettingsSheetSettings({
        attr: editorialLeadLayoutDefinition.configuration.attr,
        schema: editorialLeadLayoutDefinition.configuration.schema,
        target: leadTarget,
        values: { tone: "default", alignment: "start", appearance: "fly-in" },
      });
      expect(invalidSaved.ok).toBe(false);
      expect(leadTarget.read()?.node.attrs["options"]).toEqual({
        tone: "accent",
        alignment: "center",
        appearance: "fade",
      });

      // Normal undo reverts authored setting changes cleanly.
      expect(editor.commands.undo()).toBe(true);
      expect(explanationTarget.read()?.node.attrs["options"]).toEqual({
        mediaPosition: "end",
        proportion: "balanced",
        surface: "plain",
        appearance: "none",
      });
    } finally {
      editor.destroy();
    }
  });
});

function createRevealTarget(appearance: "fade" | "stagger"): HTMLDivElement {
  const target = document.createElement("div");
  target.setAttribute(FLOW_APPEARANCE_ATTR, appearance);
  target.setAttribute(FLOW_REVEAL_TARGET_ATTR, "");
  const itemA = document.createElement("div");
  itemA.setAttribute(FLOW_REVEAL_ITEM_ATTR, "");
  const itemB = document.createElement("div");
  itemB.setAttribute(FLOW_REVEAL_ITEM_ATTR, "");
  target.append(itemA, itemB);
  return target;
}

function pageDocument(blocks: JSONContent[]): JSONContent {
  const document = createScaffoldDocumentContent({ mode: "page", surfaceId: "flowstrict01" });
  const surface = document.content?.[0]?.content?.[0];
  if (!surface) throw new Error("Expected Page surface.");
  surface.content = blocks;
  return document;
}
