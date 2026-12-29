import { EmbeddedNodeIdSchema } from "@scaffold/contracts";
import { fireEvent } from "@testing-library/react";
import type { JSONContent } from "@tiptap/core";
import { render as renderBrowserReact } from "vitest-browser-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import {
  ScaffoldAuthoringEntry,
  type ScaffoldAuthoringArtifact,
  type ScaffoldLearnerPreviewContent,
} from "@scaffold/core/authoring";
import { createScaffoldApplication } from "@scaffold/core/extensions";
import { createScaffoldArtifact, projectCourseStructure } from "@scaffold/core/format";
import {
  artifactSaveSucceeded,
  learnerPublicationStatusSucceeded,
  learnerPublishSucceeded,
  type ArtifactSavePayload,
  type LearnerPublicationPayload,
  type ScaffoldAuthoringEntryHostServices,
} from "@scaffold/core/ports";
import { ScaffoldLearnerApp } from "@scaffold/core/runtime";
import "@scaffold/core/styles.css";

import {
  HOST_EXTENSION_PACK_IDS,
  HOST_SECOND_SURFACE_IDS,
  collectJsonNodes,
  createMultiSurfaceHostExtensionPack,
  createTestHostExtensionPack,
  findJsonNode,
} from "../composition/application/fixtures/host-extension-pack-fixture";

describe("@scaffold/core/extensions browser lifecycle", () => {
  it("proves checked creation, save, re-establish, preview, learner roundtrip, and missing-pack preservation & publication refusal", async () => {
    await page.viewport(1_440, 1_000);

    const hostPack = createTestHostExtensionPack();
    const hostApp = createScaffoldApplication({ packs: [hostPack] });
    const coreApp = createScaffoldApplication();

    // 1. Mount authoring with hostApp and create a Core Content slide, host Block, host Layout, and host Slide.
    const initialArtifact: ScaffoldAuthoringArtifact = createScaffoldArtifact({
      id: "host-pack-e2e-artifact",
      title: "Host Pack Lifecycle",
      mode: "slideshow",
      initialCourseSectionTitle: "Introduction",
    });

    let savedHostArtifact: ScaffoldAuthoringArtifact | null = null;
    let hostSaveCount = 0;
    const hostSaveArtifact = vi.fn(async (payload: ArtifactSavePayload) => {
      hostSaveCount += 1;
      savedHostArtifact = structuredClone(payload.artifact);
      return artifactSaveSucceeded({ artifactRevision: `host-rev-${hostSaveCount}` });
    });
    let publishedPayload: LearnerPublicationPayload | null = null;
    const hostPublish = vi.fn(async (payload: LearnerPublicationPayload) => {
      publishedPayload = structuredClone(payload);
      return learnerPublishSucceeded({
        currentArtifactRevision: payload.sourceArtifactRevision,
        publishedArtifactRevision: payload.sourceArtifactRevision,
        publishedAt: "2026-12-27T08:00:00.000Z",
      });
    });

    const hostServices = createHostServices(hostSaveArtifact, hostPublish, "host-rev-0");
    let previewContentSnapshots: Array<ScaffoldLearnerPreviewContent | null> = [];

    const creationRender = await renderBrowserReact(
      <ScaffoldAuthoringEntry
        application={hostApp}
        artifact={initialArtifact}
        services={hostServices}
        hostHeaderActions={({ saveNow }) => ({
          utility: (
            <button type="button" onClick={() => void saveNow()}>
              Save host document
            </button>
          ),
        })}
      />,
    );

    try {
      // Wait for mounted slideshow editor and add a Core Content slide after slide 1.
      const addAfterSlide1 = page.getByRole("button", { name: "Add slide after slide 1" });
      await expect.element(addAfterSlide1).toBeVisible();
      await userEvent.click(addAfterSlide1);

      const pickerDialog1 = page.getByRole("dialog", { name: "Choose a slide layout" });
      await expect.element(pickerDialog1).toBeVisible();
      await userEvent.click(pickerDialog1.getByRole("tab", { name: "Content layouts" }));
      await userEvent.click(pickerDialog1.getByText("Content", { exact: true }).first());
      await userEvent.click(pickerDialog1.getByRole("button", { name: "Add Content slide" }));

      await expect.poll(() => document.querySelectorAll('[data-node="surface"]').length).toBe(2);

      // Focus the main region in Slide 2 and insert our host Block and host Layout via BlockStrip.
      await expect
        .poll(() =>
          document.querySelector<HTMLElement>(
            '[data-surface-variant="slide-content"] [data-node="region"] [data-node="layer"] p',
          ),
        )
        .not.toBeNull();
      const slide2Paragraph = requiredElement<HTMLElement>(
        document,
        '[data-surface-variant="slide-content"] [data-node="region"] [data-node="layer"] p',
      );
      slide2Paragraph.scrollIntoView({ block: "center" });
      const range = document.createRange();
      range.selectNodeContents(slide2Paragraph);
      range.collapse(true);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      const proseMirrorRoot = requiredElement<HTMLElement>(document, ".ProseMirror");
      proseMirrorRoot.focus();
      await userEvent.keyboard("Core slide text");

      const blockStrip = page.getByRole("complementary", { name: "Insert block" });
      await userEvent.click(blockStrip.getByRole("button", { name: "Content" }));
      await userEvent.click(page.getByRole("button", { name: HOST_EXTENSION_PACK_IDS.blockTitle }));

      await expect
        .poll(() =>
          document.querySelector(
            `[data-host-block-authoring="${HOST_EXTENSION_PACK_IDS.blockNodeType}"]`,
          ),
        )
        .not.toBeNull();

      // Move selection out of the atomic host Block NodeSelection into the paragraph before inserting the Layout.
      const slide2ParagraphAfterBlock = requiredElement<HTMLElement>(
        document,
        '[data-surface-variant="slide-content"] [data-node="region"] [data-node="layer"] p',
      );
      const afterBlockRange = document.createRange();
      afterBlockRange.selectNodeContents(slide2ParagraphAfterBlock);
      afterBlockRange.collapse(false);
      const afterBlockSelection = window.getSelection();
      afterBlockSelection?.removeAllRanges();
      afterBlockSelection?.addRange(afterBlockRange);
      proseMirrorRoot.focus();

      await userEvent.click(blockStrip.getByRole("button", { name: "Containers" }));
      await userEvent.click(
        page.getByRole("button", { name: HOST_EXTENSION_PACK_IDS.layoutTitle }),
      );

      await expect
        .poll(() => ({
          block: document.querySelector(
            `[data-host-block-authoring="${HOST_EXTENSION_PACK_IDS.blockNodeType}"]`,
          ),
          layout: document.querySelector(
            `[data-host-layout-authoring="${HOST_EXTENSION_PACK_IDS.layoutId}"]`,
          ),
        }))
        .toEqual({
          block: expect.any(HTMLElement),
          layout: expect.any(HTMLElement),
        });

      // Add our host Slide after slide 2 via the mounted slide template picker.
      const addAfterSlide2 = page.getByRole("button", { name: "Add slide after slide 2" });
      await expect.element(addAfterSlide2).toBeVisible();
      await userEvent.click(addAfterSlide2);

      const pickerDialog2 = page.getByRole("dialog", { name: "Choose a slide layout" });
      await expect.element(pickerDialog2).toBeVisible();
      await userEvent.click(pickerDialog2.getByRole("tab", { name: "Content layouts" }));
      await userEvent.click(
        pickerDialog2.getByText(HOST_EXTENSION_PACK_IDS.slideTitle, { exact: true }).first(),
      );
      await userEvent.click(
        pickerDialog2.getByRole("button", {
          name: `Add ${HOST_EXTENSION_PACK_IDS.slideTitle} slide`,
        }),
      );

      await expect
        .poll(() =>
          document.querySelector(
            `[data-host-slide-authoring="${HOST_EXTENSION_PACK_IDS.slideVariantId}"]`,
          ),
        )
        .not.toBeNull();

      // Authoring lane renders only authoring views, never runtime views.
      expect(document.querySelector("[data-host-block-runtime]")).toBeNull();
      expect(document.querySelector("[data-host-layout-runtime]")).toBeNull();
      expect(document.querySelector("[data-host-slide-runtime]")).toBeNull();

      // Save through the public host header action.
      await userEvent.click(page.getByRole("button", { name: "Save host document" }));
      await expect.poll(() => hostSaveArtifact.mock.calls.length).toBe(1);
    } finally {
      await creationRender.unmount();
    }

    if (!savedHostArtifact) {
      throw new Error("Expected saved canonical artifact from hostApp.");
    }
    const persistedArtifact: ScaffoldAuthoringArtifact = savedHostArtifact;
    const savedContent = persistedArtifact.content as JSONContent;

    // Verify canonical saved JSON contains valid stable IDs and zero compatibility nodes.
    expect(
      collectJsonNodes(savedContent, (node) => node.type?.startsWith("unavailable_") === true),
    ).toEqual([]);

    const savedBlock = findJsonNode(
      savedContent,
      (node) => node.type === HOST_EXTENSION_PACK_IDS.blockNodeType,
    );
    const savedLayout = findJsonNode(
      savedContent,
      (node) =>
        node.type === "layout" && node.attrs?.["variant"] === HOST_EXTENSION_PACK_IDS.layoutId,
    );
    const savedSlide = findJsonNode(
      savedContent,
      (node) =>
        node.type === "surface" &&
        node.attrs?.["variant"] === HOST_EXTENSION_PACK_IDS.slideVariantId,
    );

    expect(savedBlock).toBeDefined();
    expect(savedLayout).toBeDefined();
    expect(savedSlide).toBeDefined();

    const savedBlockId = EmbeddedNodeIdSchema.parse(savedBlock?.attrs?.["id"]);
    const savedLayoutId = EmbeddedNodeIdSchema.parse(savedLayout?.attrs?.["id"]);
    const savedSlideId = EmbeddedNodeIdSchema.parse(savedSlide?.attrs?.["id"]);

    expect(savedBlock?.attrs?.["data"]).toEqual({
      label: HOST_EXTENSION_PACK_IDS.blockDefaultLabel,
    });
    expect(savedSlide?.attrs?.["settings"]).toEqual({ tone: "calm" });

    const savedStructure = projectCourseStructure(savedContent);
    expect(savedStructure?.kind).toBe("slideshow");
    expect(savedStructure?.surfaceIds).toHaveLength(3);
    expect(savedStructure?.surfaceIds[2]).toBe(savedSlideId);

    // 2. Re-establish saved artifact in a fresh hostApp authoring mount, exercise Preview + Publish.
    const reestablishServices = createHostServices(
      hostSaveArtifact,
      hostPublish,
      `host-rev-${hostSaveCount}`,
    );
    // A remote learner host can lack the pack even when local Preview works.
    const remoteRender = await renderBrowserReact(
      <ScaffoldAuthoringEntry
        application={hostApp}
        artifact={persistedArtifact}
        services={{
          ...reestablishServices,
          learnerPublication: {
            ...reestablishServices.learnerPublication,
            destination: { status: "known", composition: coreApp.runtime },
          },
        }}
      />,
    );
    try {
      await userEvent.click(page.getByRole("button", { name: "Switch to preview" }));
      await expect.element(page.getByTestId("scaffold-runtime-host")).toBeVisible();
      await userEvent.click(page.getByRole("button", { name: "Switch to editing" }));
      const publish = page.getByRole("button", { name: "Publish" });
      await expect.element(publish).toHaveAttribute("aria-disabled", "false");
      await userEvent.click(publish);
      await expect.element(publish).toHaveAttribute("data-publish-state", "unavailable-content");
      expect(hostPublish).not.toHaveBeenCalled();
    } finally {
      await remoteRender.unmount();
    }

    const reestablishRender = await renderBrowserReact(
      <ScaffoldAuthoringEntry
        application={hostApp}
        artifact={persistedArtifact}
        services={reestablishServices}
        onPreviewContentChange={(content) => {
          previewContentSnapshots.push(content);
        }}
      />,
    );

    try {
      await expect
        .poll(() =>
          document
            .querySelector(`[data-host-block-authoring="${HOST_EXTENSION_PACK_IDS.blockNodeType}"]`)
            ?.getAttribute("data-node-id"),
        )
        .toBe(savedBlockId);
      expect(
        document
          .querySelector(`[data-host-layout-authoring="${HOST_EXTENSION_PACK_IDS.layoutId}"]`)
          ?.getAttribute("data-node-id"),
      ).toBe(savedLayoutId);
      expect(
        document
          .querySelector(`[data-host-slide-authoring="${HOST_EXTENSION_PACK_IDS.slideVariantId}"]`)
          ?.getAttribute("data-id"),
      ).toBe(savedSlideId);

      // Enter Preview and verify runtime views + stable IDs across slides.
      await userEvent.click(page.getByRole("button", { name: "Switch to preview" }));
      await expect.element(page.getByRole("button", { name: "Switch to editing" })).toBeVisible();
      await expect.element(page.getByTestId("scaffold-runtime-host")).toBeVisible();

      const previewContent = previewContentSnapshots.find((entry) => entry !== null);
      expect(previewContent).toBeDefined();
      expect(
        findJsonNode(
          previewContent?.learnerContent,
          (node) => node.type === HOST_EXTENSION_PACK_IDS.blockNodeType,
        )?.attrs?.["id"],
      ).toBe(savedBlockId);
      expect(
        findJsonNode(
          previewContent?.learnerContent,
          (node) =>
            node.type === "layout" && node.attrs?.["variant"] === HOST_EXTENSION_PACK_IDS.layoutId,
        )?.attrs?.["id"],
      ).toBe(savedLayoutId);
      expect(
        findJsonNode(
          previewContent?.learnerContent,
          (node) =>
            node.type === "surface" &&
            node.attrs?.["variant"] === HOST_EXTENSION_PACK_IDS.slideVariantId,
        )?.attrs?.["id"],
      ).toBe(savedSlideId);

      await assertRuntimeSlideshowRoundtrip(savedBlockId, savedLayoutId, savedSlideId);

      // Exit preview and publish.
      await userEvent.click(page.getByRole("button", { name: "Switch to editing" }));
      await expect.element(page.getByRole("button", { name: "Switch to preview" })).toBeVisible();

      const publishButton = page.getByRole("button", { name: "Publish" });
      await expect.element(publishButton).toHaveAttribute("aria-disabled", "false");
      await userEvent.click(publishButton);
      await expect.poll(() => hostPublish.mock.calls.length).toBe(1);
    } finally {
      await reestablishRender.unmount();
    }

    if (!publishedPayload) {
      throw new Error("Expected published learner payload from hostApp.");
    }
    const capturedPublication: LearnerPublicationPayload = publishedPayload;
    const publishedLearnerContent = capturedPublication.learnerContent as JSONContent;
    expect(
      findJsonNode(
        publishedLearnerContent,
        (node) => node.type === HOST_EXTENSION_PACK_IDS.blockNodeType,
      )?.attrs?.["id"],
    ).toBe(savedBlockId);
    expect(
      findJsonNode(
        publishedLearnerContent,
        (node) =>
          node.type === "layout" && node.attrs?.["variant"] === HOST_EXTENSION_PACK_IDS.layoutId,
      )?.attrs?.["id"],
    ).toBe(savedLayoutId);
    expect(
      findJsonNode(
        publishedLearnerContent,
        (node) =>
          node.type === "surface" &&
          node.attrs?.["variant"] === HOST_EXTENSION_PACK_IDS.slideVariantId,
      )?.attrs?.["id"],
    ).toBe(savedSlideId);

    // 3. Learner runtime roundtrip with hostApp.runtime preserves all stable IDs.
    const learnerRender = await renderBrowserReact(
      <ScaffoldLearnerApp
        bootstrap={{
          artifactId: persistedArtifact.id,
          title: persistedArtifact.title,
          mode: "slideshow",
          publication: {
            status: "supported",
            learnerContent: publishedLearnerContent,
          },
        }}
        composition={hostApp.runtime}
        services={{}}
      />,
    );
    try {
      await expect.element(page.getByTestId("scaffold-runtime-host")).toBeVisible();
      await assertRuntimeSlideshowRoundtrip(savedBlockId, savedLayoutId, savedSlideId);
    } finally {
      await learnerRender.unmount();
    }

    // 4. Open saved artifact in second isolated app WITHOUT the host pack (coreApp):
    //    verify safe preservation of all 3 unavailable kinds + lossless save + publication refusal.
    let savedCoreArtifact: ScaffoldAuthoringArtifact | null = null;
    const coreSaveArtifact = vi.fn(async (payload: ArtifactSavePayload) => {
      savedCoreArtifact = structuredClone(payload.artifact);
      return artifactSaveSucceeded({ artifactRevision: "core-rev-1" });
    });
    const corePublish = vi.fn(async (payload: LearnerPublicationPayload) =>
      learnerPublishSucceeded({
        currentArtifactRevision: payload.sourceArtifactRevision,
        publishedArtifactRevision: payload.sourceArtifactRevision,
        publishedAt: "2026-12-27T08:05:00.000Z",
      }),
    );

    const missingPackRender = await renderBrowserReact(
      <ScaffoldAuthoringEntry
        application={coreApp}
        artifact={persistedArtifact}
        services={createHostServices(coreSaveArtifact, corePublish, "core-rev-0")}
        hostHeaderActions={({ saveNow }) => ({
          utility: (
            <button type="button" onClick={() => void saveNow()}>
              Save host document
            </button>
          ),
        })}
      />,
    );

    try {
      await expect
        .poll(() => ({
          blocks: document.querySelectorAll('[data-unavailable-content-kind="block"]').length,
          layouts: document.querySelectorAll('[data-unavailable-content-kind="layout"]').length,
          surfaces: document.querySelectorAll('[data-unavailable-content-kind="surface"]').length,
        }))
        .toEqual({ blocks: 1, layouts: 1, surfaces: 1 });

      expect(document.querySelector('[data-testid="scaffold-authoring-unavailable"]')).toBeNull();
      expect(document.querySelector("[data-host-block-authoring]")).toBeNull();
      expect(document.querySelector("[data-host-layout-authoring]")).toBeNull();
      expect(document.querySelector("[data-host-slide-authoring]")).toBeNull();

      // Private host copy must not leak into rendered compatibility placeholders.
      for (const placeholder of document.querySelectorAll("[data-unavailable-content-kind]")) {
        expect(placeholder.textContent).not.toContain(HOST_EXTENSION_PACK_IDS.blockDefaultLabel);
        expect(placeholder.textContent).not.toContain(HOST_EXTENSION_PACK_IDS.slideDefaultText);
      }

      // Verify isolated coreApp authoring UI does not expose host Block, Layout, or Slide in catalogues.
      const coreBlockStrip = page.getByRole("complementary", { name: "Insert block" });
      await userEvent.click(coreBlockStrip.getByRole("button", { name: "Content" }));
      expect(
        page.getByRole("button", { name: HOST_EXTENSION_PACK_IDS.blockTitle, exact: true }).query(),
      ).toBeNull();
      await userEvent.keyboard("{Escape}");

      await userEvent.click(coreBlockStrip.getByRole("button", { name: "Containers" }));
      expect(
        page
          .getByRole("button", { name: HOST_EXTENSION_PACK_IDS.layoutTitle, exact: true })
          .query(),
      ).toBeNull();
      await userEvent.keyboard("{Escape}");

      await userEvent.click(page.getByRole("button", { name: "Add slide after slide 1" }));
      const corePickerDialog = page.getByRole("dialog", { name: "Choose a slide layout" });
      await expect.element(corePickerDialog).toBeVisible();
      await userEvent.click(corePickerDialog.getByRole("tab", { name: "Content layouts" }));
      expect(
        corePickerDialog.getByText(HOST_EXTENSION_PACK_IDS.slideTitle, { exact: true }).query(),
      ).toBeNull();
      await userEvent.click(
        corePickerDialog.getByRole("button", { name: "Close template picker" }),
      );

      // Preview must be refused in the missing-pack app, naming all 3 missing capability kinds.
      await userEvent.click(page.getByRole("button", { name: "Switch to preview" }));
      await expect
        .element(page.getByRole("alert"))
        .toHaveTextContent(
          "Preview unavailable: 1 block capability is not installed, 1 layout capability is not installed, 1 surface capability is not installed.",
        );
      expect(document.querySelector('[data-testid="scaffold-runtime-host"]')).toBeNull();

      // Edit unrelated Core paragraph right beside unavailable Block/Layout AND document title,
      // then save -> must losslessly preserve all 3 host subtrees.
      const coreSlideParagraph = requiredElement<HTMLElement>(
        document,
        '[data-surface-variant="slide-content"] [data-node="region"] [data-node="layer"] p',
      );
      coreSlideParagraph.scrollIntoView({ block: "center" });
      const coreEditRange = document.createRange();
      coreEditRange.selectNodeContents(coreSlideParagraph);
      coreEditRange.collapse(false);
      const coreSelection = window.getSelection();
      coreSelection?.removeAllRanges();
      coreSelection?.addRange(coreEditRange);
      requiredElement<HTMLElement>(document, ".ProseMirror").focus();
      await userEvent.keyboard(" edited in core");

      const titleInput = requiredElement<HTMLInputElement>(document, "#scaffold-document-title");
      fireEvent.change(titleInput, { target: { value: "Updated without host pack" } });
      await userEvent.click(page.getByRole("button", { name: "Save host document" }));
      await expect.poll(() => coreSaveArtifact.mock.calls.length).toBe(1);

      // Publication must be refused when unavailable content is present; publish port is never called.
      const corePublishButton = page.getByRole("button", { name: "Publish" });
      await userEvent.click(corePublishButton);
      await expect
        .poll(
          () =>
            document.querySelector('[data-publish-state="unavailable-content"]') !== null ||
            document.querySelector('button[aria-disabled="true"][data-publish-state]') !== null,
        )
        .toBe(true);
      await expect.element(corePublishButton).toHaveAttribute("aria-disabled", "true");
      expect(corePublish).not.toHaveBeenCalled();
    } finally {
      await missingPackRender.unmount();
    }

    if (!savedCoreArtifact) {
      throw new Error("Expected saved canonical artifact from coreApp.");
    }
    const preservedArtifact: ScaffoldAuthoringArtifact = savedCoreArtifact;
    const preservedContent = preservedArtifact.content as JSONContent;
    expect(preservedArtifact.title).toBe("Updated without host pack");
    expect(
      findJsonNode(
        preservedContent,
        (node) =>
          node.type === "text" &&
          typeof node.text === "string" &&
          node.text.includes("edited in core"),
      ),
    ).toBeDefined();
    expect(
      collectJsonNodes(preservedContent, (node) => node.type?.startsWith("unavailable_") === true),
    ).toEqual([]);
    expect(
      findJsonNode(preservedContent, (node) => node.type === HOST_EXTENSION_PACK_IDS.blockNodeType),
    ).toEqual(savedBlock);
    expect(
      findJsonNode(
        preservedContent,
        (node) =>
          node.type === "layout" && node.attrs?.["variant"] === HOST_EXTENSION_PACK_IDS.layoutId,
      ),
    ).toEqual(savedLayout);
    expect(
      findJsonNode(
        preservedContent,
        (node) =>
          node.type === "surface" &&
          node.attrs?.["variant"] === HOST_EXTENSION_PACK_IDS.slideVariantId,
      ),
    ).toEqual(savedSlide);

    // 5. Missing-pack learner runtime refuses raw published content.
    const missingPackLearnerRender = await renderBrowserReact(
      <ScaffoldLearnerApp
        bootstrap={{
          artifactId: persistedArtifact.id,
          title: persistedArtifact.title,
          mode: "slideshow",
          publication: {
            status: "supported",
            learnerContent: publishedLearnerContent,
          },
        }}
        composition={coreApp.runtime}
        services={{}}
      />,
    );
    try {
      await expect
        .element(page.getByTestId("scaffold-runtime-unavailable"))
        .toHaveAttribute("data-runtime-unavailable-reason", "invalid-learner-content");
      expect(document.querySelector('[data-testid="course-document-runtime-renderer"]')).toBeNull();
    } finally {
      await missingPackLearnerRender.unmount();
    }

    // 6. Reopen the artifact saved by coreApp back in hostApp -> all 3 host items return live with stable IDs.
    const roundtripBackRender = await renderBrowserReact(
      <ScaffoldAuthoringEntry
        application={hostApp}
        artifact={preservedArtifact}
        services={createHostServices(hostSaveArtifact, hostPublish, "core-rev-1")}
      />,
    );
    try {
      await expect
        .poll(() =>
          document
            .querySelector(`[data-host-block-authoring="${HOST_EXTENSION_PACK_IDS.blockNodeType}"]`)
            ?.getAttribute("data-node-id"),
        )
        .toBe(savedBlockId);
      expect(
        document
          .querySelector(`[data-host-layout-authoring="${HOST_EXTENSION_PACK_IDS.layoutId}"]`)
          ?.getAttribute("data-node-id"),
      ).toBe(savedLayoutId);
      expect(
        document
          .querySelector(`[data-host-slide-authoring="${HOST_EXTENSION_PACK_IDS.slideVariantId}"]`)
          ?.getAttribute("data-id"),
      ).toBe(savedSlideId);
      expect(document.querySelectorAll("[data-unavailable-content-kind]")).toHaveLength(0);
      expect(requiredElement<HTMLInputElement>(document, "#scaffold-document-title").value).toBe(
        "Updated without host pack",
      );
    } finally {
      await roundtripBackRender.unmount();
    }
  });

  it("proves a second host Surface variant end-to-end across template picker, preview, learner runtime, and missing-pack preservation", async () => {
    await page.viewport(1_440, 1_000);

    const multiSurfaceApp = createScaffoldApplication({
      packs: [createMultiSurfaceHostExtensionPack()],
    });
    const coreApp = createScaffoldApplication();

    const initialArtifact: ScaffoldAuthoringArtifact = createScaffoldArtifact({
      id: "multi-surface-e2e-artifact",
      title: "Multi Surface Lifecycle",
      mode: "slideshow",
      initialCourseSectionTitle: "Introduction",
    });

    let savedArtifact: ScaffoldAuthoringArtifact | null = null;
    const hostSaveArtifact = vi.fn(async (payload: ArtifactSavePayload) => {
      savedArtifact = structuredClone(payload.artifact);
      return artifactSaveSucceeded({ artifactRevision: "multi-rev-1" });
    });
    let publishedPayload: LearnerPublicationPayload | null = null;
    const hostPublish = vi.fn(async (payload: LearnerPublicationPayload) => {
      publishedPayload = structuredClone(payload);
      return learnerPublishSucceeded({
        currentArtifactRevision: payload.sourceArtifactRevision,
        publishedArtifactRevision: payload.sourceArtifactRevision,
        publishedAt: "2026-12-27T08:10:00.000Z",
      });
    });

    // 1. Add both host Surface variants through the real slide template picker (Content + Image tabs),
    //    save, preview, and publish.
    const creationRender = await renderBrowserReact(
      <ScaffoldAuthoringEntry
        application={multiSurfaceApp}
        artifact={initialArtifact}
        services={createHostServices(hostSaveArtifact, hostPublish, "multi-rev-0")}
        hostHeaderActions={({ saveNow }) => ({
          utility: (
            <button type="button" onClick={() => void saveNow()}>
              Save host document
            </button>
          ),
        })}
      />,
    );

    try {
      // Slide 2: first host Surface variant in "Content layouts".
      const addAfterSlide1 = page.getByRole("button", { name: "Add slide after slide 1" });
      await expect.element(addAfterSlide1).toBeVisible();
      await userEvent.click(addAfterSlide1);

      const pickerDialog1 = page.getByRole("dialog", { name: "Choose a slide layout" });
      await expect.element(pickerDialog1).toBeVisible();
      await userEvent.click(pickerDialog1.getByRole("tab", { name: "Content layouts" }));
      await userEvent.click(
        pickerDialog1.getByText(HOST_EXTENSION_PACK_IDS.slideTitle, { exact: true }).first(),
      );
      await userEvent.click(
        pickerDialog1.getByRole("button", {
          name: `Add ${HOST_EXTENSION_PACK_IDS.slideTitle} slide`,
        }),
      );

      await expect
        .poll(() =>
          document.querySelector(
            `[data-host-slide-authoring="${HOST_EXTENSION_PACK_IDS.slideVariantId}"]`,
          ),
        )
        .not.toBeNull();

      // Slide 3: second host Surface variant in "Image layouts".
      const addAfterSlide2 = page.getByRole("button", { name: "Add slide after slide 2" });
      await expect.element(addAfterSlide2).toBeVisible();
      await userEvent.click(addAfterSlide2);

      const pickerDialog2 = page.getByRole("dialog", { name: "Choose a slide layout" });
      await expect.element(pickerDialog2).toBeVisible();
      await userEvent.click(pickerDialog2.getByRole("tab", { name: "Image layouts" }));
      await userEvent.click(
        pickerDialog2.getByText(HOST_SECOND_SURFACE_IDS.slideTitle, { exact: true }).first(),
      );
      await userEvent.click(
        pickerDialog2.getByRole("button", {
          name: `Add ${HOST_SECOND_SURFACE_IDS.slideTitle} slide`,
        }),
      );

      await expect
        .poll(() =>
          document.querySelector(
            `[data-host-split-slide-authoring="${HOST_SECOND_SURFACE_IDS.slideVariantId}"]`,
          ),
        )
        .not.toBeNull();
      expect(
        document
          .querySelector(
            `[data-host-split-slide-authoring="${HOST_SECOND_SURFACE_IDS.slideVariantId}"]`,
          )
          ?.getAttribute("data-host-split-ratio"),
      ).toBe("balanced");
      expect(document.querySelector("[data-host-split-slide-runtime]")).toBeNull();

      // Save and verify Preview + Publish in the same authoring session.
      await userEvent.click(page.getByRole("button", { name: "Save host document" }));
      await expect.poll(() => hostSaveArtifact.mock.calls.length).toBe(1);

      await userEvent.click(page.getByRole("button", { name: "Switch to preview" }));
      await expect.element(page.getByTestId("scaffold-runtime-host")).toBeVisible();

      const runtimeHost = requiredElement<HTMLElement>(
        document,
        '[data-testid="scaffold-runtime-host"]',
      );
      const counter = () => runtimeHost.textContent?.match(/(\d+)\s+of\s+(\d+)/)?.[1] ?? null;
      await expect
        .poll(() => runtimeHost.querySelector('button[aria-label="Next slide"]'))
        .not.toBeNull();

      await returnToFirstSlide(runtimeHost, counter);

      // Advance to slide 2 (first host Surface variant) and slide 3 (second host Surface variant).
      fireEvent.click(
        requiredElement<HTMLButtonElement>(runtimeHost, 'button[aria-label="Next slide"]'),
      );
      await expect.poll(() => counter()).toBe("2");
      await expect
        .poll(() =>
          runtimeHost.querySelector(
            `[data-host-slide-runtime="${HOST_EXTENSION_PACK_IDS.slideVariantId}"]`,
          ),
        )
        .not.toBeNull();

      fireEvent.click(
        requiredElement<HTMLButtonElement>(runtimeHost, 'button[aria-label="Next slide"]'),
      );
      await expect.poll(() => counter()).toBe("3");
      await expect
        .poll(() =>
          runtimeHost.querySelector(
            `[data-host-split-slide-runtime="${HOST_SECOND_SURFACE_IDS.slideVariantId}"]`,
          ),
        )
        .not.toBeNull();
      expect(
        runtimeHost
          .querySelector(
            `[data-host-split-slide-runtime="${HOST_SECOND_SURFACE_IDS.slideVariantId}"]`,
          )
          ?.getAttribute("data-host-split-ratio"),
      ).toBe("balanced");
      expect(runtimeHost.textContent).toContain(HOST_SECOND_SURFACE_IDS.primaryDefaultText);
      expect(runtimeHost.textContent).toContain(HOST_SECOND_SURFACE_IDS.asideDefaultText);
      expect(runtimeHost.querySelector("[data-host-split-slide-authoring]")).toBeNull();

      await userEvent.click(page.getByRole("button", { name: "Switch to editing" }));
      const publishButton = page.getByRole("button", { name: "Publish" });
      await expect.element(publishButton).toHaveAttribute("aria-disabled", "false");
      await userEvent.click(publishButton);
      await expect.poll(() => hostPublish.mock.calls.length).toBe(1);
    } finally {
      await creationRender.unmount();
    }

    if (!savedArtifact || !publishedPayload) {
      throw new Error("Expected saved artifact and published payload for multi-surface pack.");
    }
    const persistedArtifact: ScaffoldAuthoringArtifact = savedArtifact;
    const savedContent = persistedArtifact.content as JSONContent;
    const capturedPublication: LearnerPublicationPayload = publishedPayload;
    const publishedLearnerContent = capturedPublication.learnerContent as JSONContent;

    const savedSlide = findJsonNode(
      savedContent,
      (node) =>
        node.type === "surface" &&
        node.attrs?.["variant"] === HOST_EXTENSION_PACK_IDS.slideVariantId,
    );
    const savedSplitSlide = findJsonNode(
      savedContent,
      (node) =>
        node.type === "surface" &&
        node.attrs?.["variant"] === HOST_SECOND_SURFACE_IDS.slideVariantId,
    );
    expect(savedSlide).toBeDefined();
    expect(savedSplitSlide).toBeDefined();

    const savedSlideId = EmbeddedNodeIdSchema.parse(savedSlide?.attrs?.["id"]);
    const savedSplitSlideId = EmbeddedNodeIdSchema.parse(savedSplitSlide?.attrs?.["id"]);
    expect(savedSplitSlide?.attrs?.["settings"]).toEqual({ splitRatio: "balanced" });
    expect(
      collectJsonNodes(savedSplitSlide, (node) => node.type === "region").map(
        (region) => region.attrs?.["role"],
      ),
    ).toEqual(["primary", "aside"]);
    expect(projectCourseStructure(savedContent)?.surfaceIds).toHaveLength(3);

    // 2. Learner runtime with multiSurfaceApp.runtime renders the second Surface variant with stable ID.
    const learnerRender = await renderBrowserReact(
      <ScaffoldLearnerApp
        bootstrap={{
          artifactId: persistedArtifact.id,
          title: persistedArtifact.title,
          mode: "slideshow",
          publication: { status: "supported", learnerContent: publishedLearnerContent },
        }}
        composition={multiSurfaceApp.runtime}
        services={{}}
      />,
    );
    try {
      await expect.element(page.getByTestId("scaffold-runtime-host")).toBeVisible();
      const runtimeHost = requiredElement<HTMLElement>(
        document,
        '[data-testid="scaffold-runtime-host"]',
      );
      const nextButton = () =>
        requiredElement<HTMLButtonElement>(runtimeHost, 'button[aria-label="Next slide"]');
      await expect
        .poll(() => runtimeHost.querySelector('button[aria-label="Next slide"]'))
        .not.toBeNull();
      fireEvent.click(nextButton());
      await expect
        .poll(() =>
          runtimeHost
            .querySelector(`[data-host-slide-runtime="${HOST_EXTENSION_PACK_IDS.slideVariantId}"]`)
            ?.getAttribute("data-node-id"),
        )
        .toBe(savedSlideId);
      fireEvent.click(nextButton());
      await expect
        .poll(() =>
          runtimeHost
            .querySelector(
              `[data-host-split-slide-runtime="${HOST_SECOND_SURFACE_IDS.slideVariantId}"]`,
            )
            ?.getAttribute("data-node-id"),
        )
        .toBe(savedSplitSlideId);
    } finally {
      await learnerRender.unmount();
    }

    // 3. Missing-pack coreApp preserves both host Surfaces safely, refuses Preview/Publish,
    //    and saves losslessly.
    let savedCoreArtifact: ScaffoldAuthoringArtifact | null = null;
    const coreSaveArtifact = vi.fn(async (payload: ArtifactSavePayload) => {
      savedCoreArtifact = structuredClone(payload.artifact);
      return artifactSaveSucceeded({ artifactRevision: "core-multi-rev-1" });
    });
    const corePublish = vi.fn(async (payload: LearnerPublicationPayload) =>
      learnerPublishSucceeded({
        currentArtifactRevision: payload.sourceArtifactRevision,
        publishedArtifactRevision: payload.sourceArtifactRevision,
        publishedAt: "2026-12-27T08:15:00.000Z",
      }),
    );

    const missingPackRender = await renderBrowserReact(
      <ScaffoldAuthoringEntry
        application={coreApp}
        artifact={persistedArtifact}
        services={createHostServices(coreSaveArtifact, corePublish, "core-multi-rev-0")}
        hostHeaderActions={({ saveNow }) => ({
          utility: (
            <button type="button" onClick={() => void saveNow()}>
              Save host document
            </button>
          ),
        })}
      />,
    );
    try {
      await expect
        .poll(() => document.querySelectorAll('[data-unavailable-content-kind="surface"]').length)
        .toBe(2);

      for (const placeholder of document.querySelectorAll("[data-unavailable-content-kind]")) {
        expect(placeholder.textContent).not.toContain(HOST_SECOND_SURFACE_IDS.primaryDefaultText);
        expect(placeholder.textContent).not.toContain(HOST_SECOND_SURFACE_IDS.asideDefaultText);
      }

      // Second host Surface variant is absent from isolated coreApp's Image layouts tab.
      await userEvent.click(page.getByRole("button", { name: "Add slide after slide 1" }));
      const corePicker = page.getByRole("dialog", { name: "Choose a slide layout" });
      await expect.element(corePicker).toBeVisible();
      await userEvent.click(corePicker.getByRole("tab", { name: "Image layouts" }));
      expect(
        corePicker.getByText(HOST_SECOND_SURFACE_IDS.slideTitle, { exact: true }).query(),
      ).toBeNull();
      await userEvent.click(corePicker.getByRole("button", { name: "Close template picker" }));

      // Preview refusal reports 2 missing surface capabilities.
      await userEvent.click(page.getByRole("button", { name: "Switch to preview" }));
      await expect
        .element(page.getByRole("alert"))
        .toHaveTextContent("Preview unavailable: 2 surface capabilities are not installed.");

      await userEvent.click(page.getByRole("button", { name: "Save host document" }));
      await expect.poll(() => coreSaveArtifact.mock.calls.length).toBe(1);

      const corePublishButton = page.getByRole("button", { name: "Publish" });
      await userEvent.click(corePublishButton);
      await expect.element(corePublishButton).toHaveAttribute("aria-disabled", "true");
      expect(corePublish).not.toHaveBeenCalled();
    } finally {
      await missingPackRender.unmount();
    }

    if (!savedCoreArtifact) {
      throw new Error("Expected coreApp lossless save for multi-surface artifact.");
    }
    const preservedContent = (savedCoreArtifact as ScaffoldAuthoringArtifact)
      .content as JSONContent;
    expect(
      collectJsonNodes(preservedContent, (node) => node.type?.startsWith("unavailable_") === true),
    ).toEqual([]);
    expect(
      findJsonNode(
        preservedContent,
        (node) =>
          node.type === "surface" &&
          node.attrs?.["variant"] === HOST_EXTENSION_PACK_IDS.slideVariantId,
      ),
    ).toEqual(savedSlide);
    expect(
      findJsonNode(
        preservedContent,
        (node) =>
          node.type === "surface" &&
          node.attrs?.["variant"] === HOST_SECOND_SURFACE_IDS.slideVariantId,
      ),
    ).toEqual(savedSplitSlide);
  });
});

async function assertRuntimeSlideshowRoundtrip(
  expectedBlockId: string,
  expectedLayoutId: string,
  expectedSlideId: string,
): Promise<void> {
  const runtimeHost = requiredElement<HTMLElement>(
    document,
    '[data-testid="scaffold-runtime-host"]',
  );
  const counter = () => runtimeHost.textContent?.match(/(\d+)\s+of\s+(\d+)/)?.[1] ?? null;

  await expect
    .poll(() => runtimeHost.querySelector('button[aria-label="Next slide"]'))
    .not.toBeNull();

  // Move to slide 1 first if needed via Previous slide, so traversal is deterministic.
  await returnToFirstSlide(runtimeHost, counter);

  // Advance to slide 2 (Core slide containing host Block and host Layout).
  const nextForSlide2 = requiredElement<HTMLButtonElement>(
    runtimeHost,
    'button[aria-label="Next slide"]',
  );
  expect(nextForSlide2.disabled).toBe(false);
  fireEvent.click(nextForSlide2);
  await expect.poll(() => counter()).toBe("2");
  await expect
    .poll(() =>
      runtimeHost
        .querySelector(`[data-host-block-runtime="${HOST_EXTENSION_PACK_IDS.blockNodeType}"]`)
        ?.getAttribute("data-node-id"),
    )
    .toBe(expectedBlockId);
  expect(
    runtimeHost
      .querySelector(`[data-host-layout-runtime="${HOST_EXTENSION_PACK_IDS.layoutId}"]`)
      ?.getAttribute("data-node-id"),
  ).toBe(expectedLayoutId);

  // Advance to slide 3 (host Slide).
  const nextForSlide3 = requiredElement<HTMLButtonElement>(
    runtimeHost,
    'button[aria-label="Next slide"]',
  );
  expect(nextForSlide3.disabled).toBe(false);
  fireEvent.click(nextForSlide3);
  await expect.poll(() => counter()).toBe("3");
  await expect
    .poll(() =>
      runtimeHost
        .querySelector(`[data-host-slide-runtime="${HOST_EXTENSION_PACK_IDS.slideVariantId}"]`)
        ?.getAttribute("data-node-id"),
    )
    .toBe(expectedSlideId);
  expect(
    runtimeHost
      .querySelector(`[data-host-slide-runtime="${HOST_EXTENSION_PACK_IDS.slideVariantId}"]`)
      ?.getAttribute("data-host-slide-tone"),
  ).toBe("calm");

  // Runtime host must never mount authoring views.
  expect(runtimeHost.querySelector("[data-host-block-authoring]")).toBeNull();
  expect(runtimeHost.querySelector("[data-host-layout-authoring]")).toBeNull();
  expect(runtimeHost.querySelector("[data-host-slide-authoring]")).toBeNull();
}

async function returnToFirstSlide(
  runtimeHost: HTMLElement,
  counter: () => string | null,
): Promise<void> {
  await expect.poll(counter).not.toBeNull();
  const startingSlide = Number(counter());
  for (let slide = startingSlide; slide > 1; slide -= 1) {
    const previous = requiredElement<HTMLButtonElement>(
      runtimeHost,
      'button[aria-label="Previous slide"]',
    );
    await expect.element(previous).toBeEnabled();
    fireEvent.click(previous);
    await expect.poll(counter).toBe(String(slide - 1));
  }
  expect(counter()).toBe("1");
}

function createHostServices(
  saveArtifact: ScaffoldAuthoringEntryHostServices["artifactPersistence"]["saveArtifact"],
  publish: ScaffoldAuthoringEntryHostServices["learnerPublication"]["publish"],
  initialRevision: string,
): ScaffoldAuthoringEntryHostServices {
  return {
    artifactCreation: {
      createArtifactMetadata: vi.fn(async () => ({
        id: "unused-created-artifact",
      })),
    },
    artifactPersistence: { saveArtifact },
    learnerPublication: {
      getStatus: async () =>
        learnerPublicationStatusSucceeded({
          currentArtifactRevision: initialRevision,
          publishedArtifactRevision: null,
          publishedAt: null,
        }),
      publish,
    },
    media: null,
  };
}

function requiredElement<T extends Element>(container: ParentNode, selector: string): T {
  const element = container.querySelector<T>(selector);
  if (!element) throw new Error(`Expected element matching "${selector}".`);
  return element;
}
