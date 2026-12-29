import { EmbeddedNodeIdSchema, PresentationConfigurationV1Schema } from "@scaffold/contracts";
import { Editor } from "@tiptap/core";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { getDocumentTreeForEditor } from "@/document/authoring/document-tree";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { requirePresent } from "@/document/authoring/testing/require-present";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";

import { PresentationActionEditor } from "./PresentationActionEditor";
import { PresentationTimelineController } from "./presentation-timeline-controller";
import { projectPresentationTimeline } from "./presentation-timeline-projection";
import "./PresentationTimeline.css";

const surfaceId = EmbeddedNodeIdSchema.parse("surface00001");
const targetId = EmbeddedNodeIdSchema.parse("paragraph001");
const actionId = "reveal000001";

it.each([
  { name: "Start (ms)", value: "1200", expectedStart: 1200, expectedDuration: 500, invalid: "-1" },
  { name: "Duration (ms)", value: "700", expectedStart: 500, expectedDuration: 700, invalid: "0" },
])(
  "keeps keyboard focus in $name after saving at 320px and 200% text",
  async ({ name, value, expectedStart, expectedDuration, invalid }) => {
    await page.viewport(320, 720);
    const html = document.documentElement;
    const previousFontSize = html.style.fontSize;
    html.style.fontSize = "32px";
    const host = document.createElement("div");
    host.style.width = "320px";
    host.style.setProperty("--sc-app-color-focus-outline", "blue");
    document.body.append(host);
    const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
    const region = requirePresent(surface.content?.[1]);
    for (const child of surface.content ?? []) {
      child.attrs = { ...child.attrs, id: createEmbeddedNodeId() };
    }
    region.content = [
      {
        type: "layer",
        attrs: { id: "layer0000001" },
        content: [{ type: "paragraph", attrs: { id: targetId } }],
      },
    ];
    const editor = new Editor({
      extensions: createCourseDocumentAuthoringExtensions({
        editable: true,
        composition: createCoreScaffoldAuthoringComposition(),
      }),
      content: {
        type: "doc",
        content: [
          {
            type: "courseDocument",
            attrs: {
              mode: "slideshow",
              surfaceSize: "16x9",
              overflowMode: "fit",
              presentation: {
                schemaVersion: 1,
                autoAdvance: false,
                allowPrevious: true,
                surfaces: [
                  {
                    surfaceId,
                    durationMs: 5_000,
                    layerTracks: [],
                    actions: [
                      {
                        id: actionId,
                        kind: "animate",
                        targetId,
                        isEnabled: true,
                        atMs: 500,
                        visual: {
                          kind: "reveal",
                          transition: {
                            kind: "fade",
                            durationMs: 500,
                            easing: { kind: "preset", preset: "ease-out" },
                          },
                        },
                      },
                    ],
                  },
                ],
              },
            },
            content: [
              { type: "courseSection", attrs: { id: "section00001", title: "Presentation" } },
              surface,
            ],
          },
        ],
      },
    });
    function readConfiguration() {
      return PresentationConfigurationV1Schema.parse(
        editor.getJSON().content?.[0]?.attrs?.["presentation"],
      );
    }
    function project() {
      return projectPresentationTimeline(
        surfaceId,
        getDocumentTreeForEditor(editor).getSnapshot(),
        readConfiguration(),
      );
    }
    const configuration = readConfiguration();
    const action = requirePresent(configuration.surfaces[0]?.actions[0]);
    const controller = new PresentationTimelineController({
      initialProjection: project(),
      initialSelectedTargetId: targetId,
      initialViewport: { durationMs: 5_000, viewportWidthPx: 320 },
      zoomBounds: { minPixelsPerSecond: 10, maxPixelsPerSecond: 200 },
    });
    controller.selectAction(action.id, targetId);
    const root = createRoot(host);
    function render() {
      flushSync(() =>
        root.render(
          <PresentationActionEditor
            editor={editor}
            controller={controller}
            projection={project()}
          />,
        ),
      );
    }
    let commits = 0;
    editor.on("transaction", ({ transaction }) => {
      if (
        transaction.before.firstChild?.attrs["presentation"] !==
        transaction.doc.firstChild?.attrs["presentation"]
      ) {
        commits += 1;
        render();
      }
    });
    try {
      render();
      const field = page.getByRole("spinbutton", { name });

      await userEvent.fill(field, invalid);
      expect(field.element()).toBeInvalid();
      await userEvent.keyboard("{Enter}");
      expect(document.activeElement).toBe(field.element());
      expect(commits).toBe(0);
      expect(readConfiguration()).toEqual(configuration);

      await userEvent.fill(field, value);
      await userEvent.keyboard("{Enter}");
      expect(commits).toBe(1);
      expect(readConfiguration().surfaces[0]?.actions).toMatchObject([
        {
          id: actionId,
          atMs: expectedStart,
          visual: { transition: { durationMs: expectedDuration } },
        },
      ]);

      const focused = field.element();
      expect(document.activeElement).toBe(focused);
      expect(focused.matches(":focus-visible")).toBe(true);
      expect(getComputedStyle(focused).outlineStyle).toBe("solid");
      expect(getComputedStyle(focused).outlineWidth).toBe("2px");
      await userEvent.keyboard("1");
      expect(field.element()).toHaveValue(Number(value + "1"));
      expect(commits).toBe(1);
    } finally {
      flushSync(() => root.unmount());
      controller.destroy();
      editor.destroy();
      host.remove();
      html.style.fontSize = previousFontSize;
    }
  },
);
