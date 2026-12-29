import { Editor, type JSONContent } from "@tiptap/core";
import { UndoRedo } from "@tiptap/extensions";
import { EditorContent } from "@tiptap/react";
import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser/context";

import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { triggerFlowAppearancePreview } from "@/editor/arrangements/layout/authoring/flow-appearance-preview";
import { createEditorialLeadContent } from "@/editor/arrangements/layout/editorial-lead/editorial-lead-content";
import { createIllustratedExplanationContent } from "@/editor/arrangements/layout/illustrated-explanation/illustrated-explanation-content";
import { createStickyIllustrationContent } from "@/editor/arrangements/layout/sticky-illustration/sticky-illustration-content";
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

import { PagePlayer } from "./PagePlayer";

const authoringComposition = createCoreScaffoldAuthoringComposition();
const runtimeComposition = createCoreScaffoldRuntimeComposition();

const testMediaPort: MediaPort = {
  context: "runtime",
  resolve: async () =>
    `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 240"><rect width="400" height="240" fill="#dbeafe"/></svg>`,
    )}`,
  upload: async () => {
    throw new Error("Upload is not used in Flow reveal browser tests.");
  },
};

const mountedRoots: Root[] = [];
const mountedEditors: Editor[] = [];
const mountedHosts: HTMLElement[] = [];

afterEach(() => {
  document.documentElement.style.fontSize = "";
  document.body.style.margin = "";
  document.body.style.background = "";
  if (window.location.hash) {
    history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  for (const root of mountedRoots.splice(0)) root.unmount();
  for (const editor of mountedEditors.splice(0)) editor.destroy();
  for (const host of mountedHosts.splice(0)) host.remove();
});

describe("Flow F2 scroll reveal in PagePlayer", () => {
  it("observes nested scroll containers, reveals fade and stagger once on entry, never autoplays or hijacks scroll, and preserves answers when scrolling back", async () => {
    await page.viewport(1280, 900);

    const topLead = createEditorialLeadContent({
      tone: "default",
      alignment: "start",
      appearance: "fade",
    });
    setFirstText(topLead, "heading", "Opening optical overview");
    setFirstText(topLead, "paragraph", "Visible immediately above the fold.");

    const belowFade = createEditorialLeadContent({
      tone: "subtle",
      alignment: "start",
      appearance: "fade",
    });
    setFirstText(belowFade, "heading", "Below-fold fade section");
    setFirstText(belowFade, "paragraph", "Fades in once when scrolled into the nested container.");

    const belowStagger = createIllustratedExplanationContent({
      mediaPosition: "end",
      proportion: "balanced",
      surface: "tinted",
      appearance: "stagger",
    });
    setFirstText(belowStagger, "heading", "Below-fold staggered explanation");
    setFirstText(belowStagger, "paragraph", "Reveals sections in reading order without autoplay.");

    const controlNone = createEditorialLeadContent({
      tone: "default",
      alignment: "start",
      appearance: "none",
    });
    setFirstText(controlNone, "heading", "Static Flow section");

    const mcq = mcqBlock("flowmcq00001", "Which wave property changes in glass?");
    const doc = pageDocument([
      topLead,
      ...spacerParagraphs(12),
      belowFade,
      ...spacerParagraphs(8),
      belowStagger,
      mcq,
      controlNone,
    ]);

    const scrollContainer = document.createElement("div");
    scrollContainer.style.cssText =
      "width: 960px; height: 420px; overflow-y: auto; border: 1px solid #d4d4d8; margin: 24px auto;";
    document.body.append(scrollContainer);
    mountedHosts.push(scrollContainer);

    await mountLearnerPageInContainer(doc, scrollContainer);

    const leads = Array.from(
      scrollContainer.querySelectorAll<HTMLElement>(".sc-course-editorial-lead"),
    );
    expect(leads).toHaveLength(3);
    const [topLeadEl, belowFadeEl, controlNoneEl] = [
      requirePresent(leads[0]),
      requirePresent(leads[1]),
      requirePresent(leads[2]),
    ];
    const belowStaggerEl = requiredElement<HTMLElement>(
      scrollContainer,
      ".sc-course-illustrated-explanation",
    );

    // Above-the-fold layout is revealed immediately.
    expect(topLeadEl.getAttribute("data-flow-reveal-state")).toBe("revealed");
    expect(Number.parseFloat(getComputedStyle(topLeadEl).opacity)).toBe(1);

    // Control with appearance="none" is never armed as a reveal target.
    expect(controlNoneEl.getAttribute("data-flow-appearance")).toBe("none");
    expect(controlNoneEl.hasAttribute("data-flow-reveal-target")).toBe(false);
    expect(controlNoneEl.hasAttribute("data-flow-reveal-state")).toBe(false);

    // Below-the-fold fade and stagger layouts start pending relative to the nested container.
    expect(belowFadeEl.getAttribute("data-flow-reveal-state")).toBe("pending");
    expect(belowStaggerEl.getAttribute("data-flow-reveal-state")).toBe("pending");

    // No autoplay and no scroll hijacking while idle.
    const initialScrollTop = scrollContainer.scrollTop;
    await sleep(180);
    expect(scrollContainer.scrollTop).toBe(initialScrollTop);
    expect(belowFadeEl.getAttribute("data-flow-reveal-state")).toBe("pending");
    expect(belowStaggerEl.getAttribute("data-flow-reveal-state")).toBe("pending");

    // Scroll nested container down to bring fade layout into view.
    scrollElementIntoContainerView(scrollContainer, belowFadeEl, 40);
    await waitForCondition(() => belowFadeEl.getAttribute("data-flow-reveal-state") === "revealed");
    expect(belowStaggerEl.getAttribute("data-flow-reveal-state")).toBe("pending");

    // Scroll further to reveal staggered explanation and MCQ.
    scrollElementIntoContainerView(scrollContainer, belowStaggerEl, 40);
    await waitForCondition(
      () => belowStaggerEl.getAttribute("data-flow-reveal-state") === "revealed",
    );

    const staggerItems = Array.from(
      belowStaggerEl.querySelectorAll<HTMLElement>("[data-flow-reveal-item]"),
    );
    expect(staggerItems).toHaveLength(2);
    const delay0 = Number.parseFloat(
      getComputedStyle(requirePresent(staggerItems[0])).transitionDelay,
    );
    const delay1 = Number.parseFloat(
      getComputedStyle(requirePresent(staggerItems[1])).transitionDelay,
    );
    expect(delay1).toBeGreaterThan(delay0);

    // Answer the MCQ below the revealed Flow layout.
    scrollContainer.scrollTop = scrollContainer.scrollHeight;
    await animationFrames(2);
    const choiceB = requiredElement<HTMLElement>(
      scrollContainer,
      '[data-selectable-choice-option][data-id="flowchoice02"]',
    );
    const choiceInput =
      choiceB.querySelector<HTMLInputElement>("input") ??
      (choiceB.matches("button, input") ? choiceB : choiceB.querySelector<HTMLElement>("button"));
    if (!choiceInput) throw new Error("Expected interactive MCQ option control.");
    choiceInput.click();
    await animationFrames(2);

    const submitButton = Array.from(scrollContainer.querySelectorAll("button")).find((btn) =>
      /check|submit/i.test(btn.textContent ?? ""),
    );
    if (submitButton) {
      submitButton.click();
      await animationFrames(2);
    }

    const answerCheckedBeforeScrollBack =
      choiceInput instanceof HTMLInputElement
        ? choiceInput.checked
        : choiceInput.getAttribute("aria-checked") === "true" ||
          choiceInput.getAttribute("aria-pressed") === "true" ||
          choiceB.getAttribute("data-selected") === "true";
    expect(answerCheckedBeforeScrollBack).toBe(true);

    // Scroll all the way back up, then back down: reveal never resets and answer never resets.
    scrollContainer.scrollTop = 0;
    await animationFrames(4);
    expect(belowFadeEl.getAttribute("data-flow-reveal-state")).toBe("revealed");
    expect(belowStaggerEl.getAttribute("data-flow-reveal-state")).toBe("revealed");

    scrollContainer.scrollTop = scrollContainer.scrollHeight;
    await animationFrames(4);
    const answerCheckedAfterScrollBack =
      choiceInput instanceof HTMLInputElement
        ? choiceInput.checked
        : choiceInput.getAttribute("aria-checked") === "true" ||
          choiceInput.getAttribute("aria-pressed") === "true" ||
          choiceB.getAttribute("data-selected") === "true";
    expect(answerCheckedAfterScrollBack).toBe(true);
    expect(belowFadeEl.getAttribute("data-flow-reveal-state")).toBe("revealed");
    expect(belowStaggerEl.getAttribute("data-flow-reveal-state")).toBe("revealed");
  });

  it("preserves keyboard tab stops and reveals pending Flow layouts immediately on focus or deep link", async () => {
    await page.viewport(1280, 720);

    const deepLinkId = "deeptarget01";
    const topLead = createEditorialLeadContent({
      tone: "default",
      alignment: "start",
      appearance: "none",
    });
    requirePresent(topLead.content?.[0]?.content?.[0]?.content)[1] = {
      type: "paragraph",
      attrs: { id: createEmbeddedNodeId() },
      content: [
        {
          type: "text",
          text: "Jump to deep-linked section",
          marks: [{ type: "link", attrs: { href: `#${deepLinkId}` } }],
        },
      ],
    };

    const focusTargetLayout = createEditorialLeadContent({
      tone: "accent",
      alignment: "start",
      appearance: "fade",
    });
    requirePresent(requirePresent(focusTargetLayout.content?.[0]?.content?.[0]).content)[1] = {
      type: "paragraph",
      attrs: { id: createEmbeddedNodeId() },
      content: [
        {
          type: "text",
          text: "Focusable link inside pending layout",
          marks: [{ type: "link", attrs: { href: "#focused-link" } }],
        },
      ],
    };

    const deepLinkLayout = createIllustratedExplanationContent({
      mediaPosition: "end",
      proportion: "balanced",
      surface: "plain",
      appearance: "stagger",
    });
    deepLinkLayout.attrs = { ...deepLinkLayout.attrs, id: deepLinkId };
    setFirstText(deepLinkLayout, "heading", "Deep-linked staggered layout");

    const scrollContainer = document.createElement("div");
    scrollContainer.style.cssText =
      "width: 960px; height: 360px; overflow-y: auto; border: 1px solid #d4d4d8;";
    document.body.append(scrollContainer);
    mountedHosts.push(scrollContainer);

    await mountLearnerPageInContainer(
      pageDocument([
        topLead,
        ...spacerParagraphs(14),
        focusTargetLayout,
        ...spacerParagraphs(14),
        deepLinkLayout,
      ]),
      scrollContainer,
    );

    const focusLayoutEl = requiredElement<HTMLElement>(
      scrollContainer,
      '.sc-course-editorial-lead[data-flow-appearance="fade"]',
    );
    const deepLayoutEl = requiredElement<HTMLElement>(
      scrollContainer,
      '.sc-course-illustrated-explanation[data-flow-appearance="stagger"]',
    );

    expect(focusLayoutEl.getAttribute("data-flow-reveal-state")).toBe("pending");
    expect(deepLayoutEl.getAttribute("data-flow-reveal-state")).toBe("pending");

    // Tabbing from top link into the pending layout works without lost tab stops and reveals immediately.
    const links = Array.from(scrollContainer.querySelectorAll<HTMLAnchorElement>("a[href]"));
    expect(links).toHaveLength(2);
    expect(getComputedStyle(requirePresent(links[1])).visibility).toBe("visible");
    expect(getComputedStyle(requirePresent(links[1])).display).not.toBe("none");

    requirePresent(links[0]).focus();
    expect(document.activeElement).toBe(links[0]);
    await userEvent.tab();
    expect(document.activeElement).toBe(links[1]);
    await waitForCondition(
      () => focusLayoutEl.getAttribute("data-flow-reveal-state") === "revealed",
    );

    // Navigating via deep-link hash immediately reveals the deep-linked Flow layout.
    window.location.hash = `#${deepLinkId}`;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await waitForCondition(
      () => deepLayoutEl.getAttribute("data-flow-reveal-state") === "revealed",
    );
  });

  it("reveals cleanly at 200% zoom without horizontal overflow", async () => {
    document.documentElement.style.fontSize = "200%";
    await page.viewport(720, 760);

    const topLead = createEditorialLeadContent({
      tone: "default",
      alignment: "start",
      appearance: "fade",
    });
    setFirstText(topLead, "heading", "Zoomed Flow opener");

    const lowerExplanation = createIllustratedExplanationContent({
      mediaPosition: "end",
      proportion: "balanced",
      surface: "tinted",
      appearance: "stagger",
    });
    setFirstText(lowerExplanation, "heading", "Zoomed staggered explanation");

    const scrollContainer = document.createElement("div");
    scrollContainer.style.cssText =
      "width: 100%; height: 420px; overflow-y: auto; box-sizing: border-box;";
    document.body.append(scrollContainer);
    mountedHosts.push(scrollContainer);

    await mountLearnerPageInContainer(
      pageDocument([topLead, ...spacerParagraphs(10), lowerExplanation]),
      scrollContainer,
    );

    const player = requiredElement<HTMLElement>(scrollContainer, ".sc-page-player");
    const lowerEl = requiredElement<HTMLElement>(
      scrollContainer,
      ".sc-course-illustrated-explanation",
    );
    expect(lowerEl.getAttribute("data-flow-reveal-state")).toBe("pending");

    scrollElementIntoContainerView(scrollContainer, lowerEl, 40);
    await waitForCondition(() => lowerEl.getAttribute("data-flow-reveal-state") === "revealed");
    expect(player.scrollWidth).toBeLessThanOrEqual(player.clientWidth + 2);
  });

  it("tears down cleanly under StrictMode and remounts with zero stale observers", async () => {
    await page.viewport(1024, 720);

    const NativeObserver = window.IntersectionObserver;
    let constructed = 0;
    let disconnected = 0;

    class InstrumentedIntersectionObserver extends NativeObserver {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        super(callback, options);
        constructed += 1;
      }
      override disconnect(): void {
        disconnected += 1;
        super.disconnect();
      }
    }

    Object.defineProperty(window, "IntersectionObserver", {
      configurable: true,
      value: InstrumentedIntersectionObserver,
    });

    try {
      const topLead = createEditorialLeadContent({
        tone: "default",
        alignment: "start",
        appearance: "fade",
      });
      const belowExplanation = createIllustratedExplanationContent({
        mediaPosition: "end",
        proportion: "balanced",
        surface: "plain",
        appearance: "stagger",
      });

      const scrollContainer = document.createElement("div");
      scrollContainer.style.cssText = "width: 900px; height: 360px; overflow-y: auto;";
      document.body.append(scrollContainer);
      mountedHosts.push(scrollContainer);

      const doc = pageDocument([topLead, ...spacerParagraphs(12), belowExplanation]);
      const { root } = await mountLearnerPageInContainer(doc, scrollContainer, {
        strictMode: true,
      });

      // StrictMode double-invokes mount -> cleanup -> mount, leaving exactly one active observer.
      expect(constructed).toBeGreaterThanOrEqual(1);
      expect(constructed - disconnected).toBe(1);

      const belowEl = requiredElement<HTMLElement>(
        scrollContainer,
        ".sc-course-illustrated-explanation",
      );
      expect(belowEl.getAttribute("data-flow-reveal-state")).toBe("pending");

      scrollElementIntoContainerView(scrollContainer, belowEl, 40);
      await waitForCondition(() => belowEl.getAttribute("data-flow-reveal-state") === "revealed");

      root.unmount();
      mountedRoots.splice(mountedRoots.indexOf(root), 1);
      expect(disconnected).toBe(constructed);

      // Remounting into the same container creates a fresh observer with zero stale observers.
      scrollContainer.scrollTop = 0;
      const remounted = await mountLearnerPageInContainer(doc, scrollContainer, {
        strictMode: true,
      });
      expect(constructed - disconnected).toBe(1);
      const remountedBelowEl = requiredElement<HTMLElement>(
        scrollContainer,
        ".sc-course-illustrated-explanation",
      );
      expect(remountedBelowEl.getAttribute("data-flow-reveal-state")).toBe("pending");
      scrollElementIntoContainerView(scrollContainer, remountedBelowEl, 40);
      await waitForCondition(
        () => remountedBelowEl.getAttribute("data-flow-reveal-state") === "revealed",
      );
      remounted.root.unmount();
      mountedRoots.splice(mountedRoots.indexOf(remounted.root), 1);
      expect(disconnected).toBe(constructed);
    } finally {
      Object.defineProperty(window, "IntersectionObserver", {
        configurable: true,
        value: NativeObserver,
      });
    }
  });

  it("reveals immediately under prefers-reduced-motion without waiting for scroll", async () => {
    await page.viewport(1024, 720);

    const originalMatchMedia = window.matchMedia.bind(window);
    const overrideMatchMedia: typeof window.matchMedia = (query) => {
      const real = originalMatchMedia(query);
      if (!query.includes("prefers-reduced-motion")) return real;
      return {
        matches: true,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => true,
      };
    };

    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: overrideMatchMedia,
    });

    try {
      const belowFade = createEditorialLeadContent({
        tone: "accent",
        alignment: "start",
        appearance: "fade",
      });
      const belowStagger = createIllustratedExplanationContent({
        mediaPosition: "end",
        proportion: "balanced",
        surface: "tinted",
        appearance: "stagger",
      });

      const scrollContainer = document.createElement("div");
      scrollContainer.style.cssText = "width: 900px; height: 320px; overflow-y: auto;";
      document.body.append(scrollContainer);
      mountedHosts.push(scrollContainer);

      await mountLearnerPageInContainer(
        pageDocument([...spacerParagraphs(14), belowFade, belowStagger]),
        scrollContainer,
      );

      const fadeEl = requiredElement<HTMLElement>(scrollContainer, ".sc-course-editorial-lead");
      const staggerEl = requiredElement<HTMLElement>(
        scrollContainer,
        ".sc-course-illustrated-explanation",
      );

      expect(fadeEl.getAttribute("data-flow-reveal-state")).toBe("revealed");
      expect(staggerEl.getAttribute("data-flow-reveal-state")).toBe("revealed");
      expect(Number.parseFloat(getComputedStyle(fadeEl).opacity)).toBe(1);
      for (const item of staggerEl.querySelectorAll<HTMLElement>("[data-flow-reveal-item]")) {
        expect(Number.parseFloat(getComputedStyle(item).opacity)).toBe(1);
      }
    } finally {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
    }
  });

  it("observes the iframe viewport cleanly when embedded inside an iframe and degrades cleanly without IntersectionObserver", async () => {
    await page.viewport(1280, 900);

    const frame = document.createElement("iframe");
    frame.style.cssText = "width: 820px; height: 360px; border: 1px solid #d4d4d8;";
    document.body.append(frame);
    mountedHosts.push(frame);

    const frameDoc = frame.contentDocument;
    const frameWin = frame.contentWindow;
    if (!frameDoc || !frameWin) throw new Error("Expected iframe document and window.");

    copyStylesToDocument(document, frameDoc);
    frameDoc.body.style.margin = "0";
    const mount = frameDoc.createElement("div");
    frameDoc.body.append(mount);

    const topLead = createEditorialLeadContent({
      tone: "default",
      alignment: "start",
      appearance: "fade",
    });
    setFirstText(topLead, "heading", "Iframe opener");

    const belowStagger = createIllustratedExplanationContent({
      mediaPosition: "end",
      proportion: "balanced",
      surface: "plain",
      appearance: "stagger",
    });
    setFirstText(belowStagger, "heading", "Iframe below-fold staggered section");

    const { root } = await mountLearnerPageInContainer(
      pageDocument([topLead, ...spacerParagraphs(14), belowStagger]),
      mount,
    );

    const topEl = requiredElement<HTMLElement>(mount, ".sc-course-editorial-lead");
    const belowEl = requiredElement<HTMLElement>(mount, ".sc-course-illustrated-explanation");

    expect(topEl.getAttribute("data-flow-reveal-state")).toBe("revealed");
    expect(belowEl.getAttribute("data-flow-reveal-state")).toBe("pending");

    frameWin.scrollTo(0, frameWin.scrollY + belowEl.getBoundingClientRect().top - 40);
    await waitForCondition(() => belowEl.getAttribute("data-flow-reveal-state") === "revealed");
    expect(Number.parseFloat(frameWin.getComputedStyle(belowEl).opacity)).toBe(1);

    root.unmount();
    mountedRoots.splice(mountedRoots.indexOf(root), 1);

    // Also verify missing IntersectionObserver inside an embedded iframe reveals immediately.
    const fallbackFrame = document.createElement("iframe");
    fallbackFrame.style.cssText = "width: 820px; height: 320px; border: 1px solid #d4d4d8;";
    document.body.append(fallbackFrame);
    mountedHosts.push(fallbackFrame);

    const fallbackDoc = fallbackFrame.contentDocument;
    const fallbackWin = fallbackFrame.contentWindow;
    if (!fallbackDoc || !fallbackWin) throw new Error("Expected fallback iframe document.");

    copyStylesToDocument(document, fallbackDoc);
    Object.defineProperty(fallbackWin, "IntersectionObserver", {
      configurable: true,
      value: undefined,
    });
    const fallbackMount = fallbackDoc.createElement("div");
    fallbackDoc.body.append(fallbackMount);

    await mountLearnerPageInContainer(
      pageDocument([...spacerParagraphs(14), belowStagger]),
      fallbackMount,
    );

    const fallbackEl = requiredElement<HTMLElement>(
      fallbackMount,
      ".sc-course-illustrated-explanation",
    );
    expect(fallbackEl.getAttribute("data-flow-reveal-state")).toBe("revealed");
  });

  it("runs contextual author preview in browser without mutating document or undo history", async () => {
    await page.viewport(1280, 800);

    const fadeLead = createEditorialLeadContent({
      tone: "accent",
      alignment: "start",
      appearance: "fade",
    });
    setFirstText(fadeLead, "heading", "Previewable editorial lead");

    const host = document.createElement("div");
    for (const [name, value] of Object.entries(authoringInteractionRootAttributes())) {
      host.setAttribute(name, value);
    }
    host.style.cssText = "width: 960px; margin: 24px auto;";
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
      content: pageDocument([fadeLead]),
    });
    mountedEditors.push(editor);

    const root = createRoot(host);
    mountedRoots.push(root);
    root.render(
      <AppThemeProvider appearance="light">
        <ScaffoldServicesProvider ports={{ media: testMediaPort }}>
          {createAuthoringMovementTestRoot(
            editor,
            <CourseThemeProvider
              theme={createDefaultPersistedCourseTheme()}
              appearance="light"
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
            host,
          )}
        </ScaffoldServicesProvider>
      </AppThemeProvider>,
    );

    await waitForCondition(() => host.querySelector("[data-flow-appearance-preview-trigger]"));

    const leadEl = requiredElement<HTMLElement>(host, ".sc-course-editorial-lead");
    const previewButton = requiredElement<HTMLButtonElement>(
      host,
      "[data-flow-appearance-preview-trigger]",
    );

    const beforeDoc = editor.getJSON();
    expect(editor.can().undo()).toBe(false);

    previewButton.click();
    await waitForCondition(() => leadEl.getAttribute("data-flow-reveal-preview") === "playing");
    await waitForCondition(() => leadEl.getAttribute("data-flow-reveal-preview") === null);

    expect(editor.can().undo()).toBe(false);
    expect(editor.getJSON()).toEqual(beforeDoc);
    expect(Number.parseFloat(getComputedStyle(leadEl).opacity)).toBe(1);
  });

  it("explains reduced motion instead of silently doing nothing when previewing appearance", async () => {
    await page.viewport(1280, 800);

    const cdpSession = cdp();
    await cdpSession.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });

    try {
      expect(window.matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);

      const fadeLead = createEditorialLeadContent({
        tone: "accent",
        alignment: "start",
        appearance: "fade",
      });
      setFirstText(fadeLead, "heading", "Reduced motion lead");

      const staggerIllustrated = createIllustratedExplanationContent({
        mediaPosition: "end",
        proportion: "balanced",
        surface: "plain",
        appearance: "stagger",
      });
      setFirstText(staggerIllustrated, "heading", "Reduced motion illustrated");

      const fadeSticky = createStickyIllustrationContent({
        mediaPosition: "start",
        proportion: "balanced",
        surface: "plain",
        appearance: "fade",
      });
      setFirstText(fadeSticky, "heading", "Reduced motion sticky");

      const host = document.createElement("div");
      for (const [name, value] of Object.entries(authoringInteractionRootAttributes())) {
        host.setAttribute(name, value);
      }
      host.style.cssText = "width: 960px; margin: 24px auto;";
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
        content: pageDocument([fadeLead, staggerIllustrated, fadeSticky]),
      });
      mountedEditors.push(editor);

      const root = createRoot(host);
      mountedRoots.push(root);
      root.render(
        <AppThemeProvider appearance="light">
          <ScaffoldServicesProvider ports={{ media: testMediaPort }}>
            {createAuthoringMovementTestRoot(
              editor,
              <CourseThemeProvider
                theme={createDefaultPersistedCourseTheme()}
                appearance="light"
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
              host,
            )}
          </ScaffoldServicesProvider>
        </AppThemeProvider>,
      );

      await waitForCondition(
        () => host.querySelectorAll("[data-flow-appearance-preview-trigger]").length === 3,
      );

      const beforeDoc = editor.getJSON();
      const triggers = Array.from(
        host.querySelectorAll<HTMLButtonElement>("[data-flow-appearance-preview-trigger]"),
      );

      // Click the inline Preview appearance button on editorial-lead under reduced motion.
      requirePresent(triggers[0]).click();
      await waitForCondition(() =>
        host.querySelector(".sc-course-editorial-lead [data-flow-appearance-preview-notice]"),
      );
      const leadNotice = requiredElement<HTMLElement>(
        host,
        ".sc-course-editorial-lead [data-flow-appearance-preview-notice]",
      );
      expect(leadNotice.getAttribute("role")).toBe("status");
      expect(leadNotice.textContent?.toLowerCase()).toMatch(/reduced motion/);
      expect(
        requiredElement<HTMLElement>(host, ".sc-course-editorial-lead").getAttribute(
          "data-flow-reveal-preview",
        ),
      ).toBeNull();

      // Trigger via the quick-menu custom event path on illustrated-explanation as well.
      const illustratedId: unknown = requirePresent(staggerIllustrated.attrs)["id"];
      if (typeof illustratedId !== "string") throw new Error("Expected illustrated layout ID");
      triggerFlowAppearancePreview(editor.view.dom, illustratedId);
      await waitForCondition(() =>
        host.querySelector(
          ".sc-course-illustrated-explanation [data-flow-appearance-preview-notice]",
        ),
      );
      const illustratedNotice = requiredElement<HTMLElement>(
        host,
        ".sc-course-illustrated-explanation [data-flow-appearance-preview-notice]",
      );
      expect(illustratedNotice.textContent?.toLowerCase()).toMatch(/reduced motion/);

      // Click on sticky-illustration under reduced motion as well.
      requirePresent(triggers[2]).click();
      await waitForCondition(() =>
        host.querySelector(".sc-course-sticky-illustration [data-flow-appearance-preview-notice]"),
      );

      expect(editor.can().undo()).toBe(false);
      expect(editor.getJSON()).toEqual(beforeDoc);

      // Re-enable normal motion and confirm preview runs normally and clears the notice.
      await cdpSession.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
      });
      await animationFrames(2);
      expect(window.matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(false);

      const leadEl = requiredElement<HTMLElement>(host, ".sc-course-editorial-lead");
      requirePresent(triggers[0]).click();
      await waitForCondition(() => leadEl.getAttribute("data-flow-reveal-preview") === "playing");
      expect(
        host.querySelector(".sc-course-editorial-lead [data-flow-appearance-preview-notice]"),
      ).toBeNull();
      await waitForCondition(() => leadEl.getAttribute("data-flow-reveal-preview") === null);
    } finally {
      await cdpSession.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "" }],
      });
    }
  });
});

async function mountLearnerPageInContainer(
  content: JSONContent,
  container: HTMLElement,
  options: { strictMode?: boolean } = {},
): Promise<{ root: Root }> {
  const readiness = checkRuntimeDocumentReadiness(content, runtimeComposition);
  if (readiness.status !== "supported") {
    throw new Error(`Expected prepared Flow learner document, got ${readiness.status}.`);
  }

  let readyEditor: Editor | null = null;
  const root = createRoot(container);
  mountedRoots.push(root);

  const tree = createAssessmentRuntimeTestRoot({
    children: (
      <ScaffoldServicesProvider ports={{ media: testMediaPort }}>
        <CourseThemeProvider
          theme={createDefaultPersistedCourseTheme()}
          appearance="light"
          hasBackground={false}
        >
          <PagePlayer
            preparedDocument={readiness.preparedDocument}
            surfaceId="flowreveal01"
            onRendererReady={(editor) => {
              readyEditor = editor;
            }}
          />
        </CourseThemeProvider>
      </ScaffoldServicesProvider>
    ),
  });

  root.render(options.strictMode ? <StrictMode>{tree}</StrictMode> : tree);

  await waitForCondition(
    () => readyEditor !== null && container.querySelector(".scaffold-runtime-surface-view"),
  );
  await animationFrames(2);
  return { root };
}

function pageDocument(blocks: JSONContent[]): JSONContent {
  const document = createScaffoldDocumentContent({
    mode: "page",
    surfaceId: "flowreveal01",
  });
  const surface = document.content?.[0]?.content?.[0];
  if (!surface) throw new Error("Expected Page surface.");
  surface.content = blocks;
  return document;
}

function spacerParagraphs(count: number): JSONContent[] {
  return Array.from({ length: count }, (_, index) => ({
    type: "paragraph",
    attrs: { id: createEmbeddedNodeId() },
    content: [
      {
        type: "text",
        text: `Reading passage ${index + 1}: Waves propagate through transparent media at speeds determined by refractive index, shaping how optical instruments collect and focus light across every boundary.`,
      },
    ],
  }));
}

function mcqBlock(id: string, prompt: string): JSONContent {
  return {
    type: "mcq",
    attrs: {
      id,
      assessment: {
        correctOptionId: "flowchoice02",
        feedbackByOptionId: {},
        summaryFeedback: null,
      },
      settings: {
        feedbackMode: "on_submit",
        isGraded: true,
        showAnswer: true,
        legend: "Check your understanding",
        points: 1,
        maxAttempts: null,
      },
    },
    content: [
      {
        type: "assessment_title",
        attrs: { id: createEmbeddedNodeId() },
        content: [emptyParagraph()],
      },
      {
        type: "assessment_instructions",
        attrs: { id: createEmbeddedNodeId() },
        content: [emptyParagraph()],
      },
      {
        type: "assessment_prompt",
        attrs: { id: createEmbeddedNodeId() },
        content: [textParagraph(prompt)],
      },
      {
        type: "assessment_choices_group",
        attrs: { id: createEmbeddedNodeId() },
        content: [
          selectableChoice("flowchoice01", "Frequency"),
          selectableChoice("flowchoice02", "Wave speed"),
        ],
      },
      {
        type: "assessment_actions_group",
        attrs: { id: createEmbeddedNodeId() },
        content: [
          { type: "assessment_hints_group", attrs: { id: createEmbeddedNodeId() } },
          { type: "assessment_summary_feedback", attrs: { id: createEmbeddedNodeId() } },
        ],
      },
    ],
  };
}

function selectableChoice(id: string, text: string): JSONContent {
  return {
    type: "selectable_choice",
    attrs: { id },
    content: [
      {
        type: "selectable_choice_body",
        attrs: { id: createEmbeddedNodeId() },
        content: [textParagraph(text)],
      },
    ],
  };
}

function emptyParagraph(): JSONContent {
  return { type: "paragraph", attrs: { id: createEmbeddedNodeId() } };
}

function textParagraph(text: string): JSONContent {
  return {
    type: "paragraph",
    attrs: { id: createEmbeddedNodeId() },
    content: [{ type: "text", text }],
  };
}

function setFirstText(root: JSONContent, type: string, text: string): void {
  const visit = (node: JSONContent): boolean => {
    if (node.type === type) {
      node.content = [{ type: "text", text }];
      return true;
    }
    for (const child of node.content ?? []) {
      if (visit(child)) return true;
    }
    return false;
  };
  if (!visit(root)) throw new Error(`Missing "${type}" node.`);
}

function copyStylesToDocument(sourceDoc: Document, targetDoc: Document): void {
  for (const styleEl of Array.from(sourceDoc.querySelectorAll("style, link[rel='stylesheet']"))) {
    targetDoc.head.append(styleEl.cloneNode(true));
  }
}

function scrollElementIntoContainerView(
  scrollContainer: HTMLElement,
  element: HTMLElement,
  topMarginPx = 40,
): void {
  const delta =
    element.getBoundingClientRect().top - scrollContainer.getBoundingClientRect().top - topMarginPx;
  scrollContainer.scrollTop += delta;
}

function requiredElement<T extends Element>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`Expected element matching ${selector}.`);
  return found;
}

async function waitForCondition(condition: () => unknown, timeoutMs = 5_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!condition()) {
    if (performance.now() > deadline) {
      throw new Error("Timed out waiting for Flow reveal browser condition.");
    }
    await animationFrames(1);
  }
  await animationFrames(1);
}

async function animationFrames(count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

async function sleep(ms: number): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
}
