import "@/styles/globals.css";

import {
  EmbeddedNodeIdSchema,
  PresentationConfigurationV1Schema,
  type TimelineActionV1,
} from "@scaffold/contracts";
import type { Editor, JSONContent } from "@tiptap/core";
import { Result } from "better-result";
import { Profiler } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { createCourseDocumentAuthoringEnvironment } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { CourseDocumentEditor } from "@/document/authoring/CourseDocumentEditor";
import { getEditorNavigationForEditor } from "@/document/authoring/editor-navigation";
import { prepareCourseDocumentAuthoringMount } from "@/document/authoring/prepared-authoring-mount";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import type {
  AuthorPreviewReports,
  AuthorPreviewTransport,
} from "@/editor/shell/authoring/author-preview-session-controller";
import { SurfaceWorkspacesPanel } from "@/editor/shell/workspaces/SurfaceWorkspacesPanel";
import { slideContentSurfaceDefinition } from "@/editor/surfaces/model/templates/slide-content";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { OverlayBoundary } from "@/ui/overlays/OverlayBoundary";

const surfaceId = EmbeddedNodeIdSchema.parse("benchsurface");
export const layerIds = [id("layer", 0), id("layer", 1)] as const;
export const dragTarget = id("block", 0);
const durationMs = 6_000;
const request = { workspace: "timeline", surfaceId, nonce: 1 } as const;
const idle = { status: "idle" } as const;
const unsubscribe = () => undefined;
const previewTransport: AuthorPreviewTransport = {
  getSnapshot: () => idle,
  subscribe: () => unsubscribe,
  play: () => Result.err({ reason: "preview-not-ready", operation: "play", status: "idle" }),
  pause: () => Result.err({ reason: "preview-not-ready", operation: "pause", status: "idle" }),
  seek: async () => {
    throw new Error("The authoring seek must stay on the local Timeline.");
  },
};
const idleReport = { ...idle, latestReport: null };
const previewReports: AuthorPreviewReports = {
  getSnapshot: () => idleReport,
  subscribe: () => unsubscribe,
  subscribeReports: () => unsubscribe,
};

function id(prefix: string, index: number) {
  return EmbeddedNodeIdSchema.parse(prefix + String(index).padStart(12 - prefix.length, "0"));
}

export function firstTarget(layer: number, targets: number) {
  return id("block", layer * (targets / 2));
}

function createContent(targets: number) {
  const surface = slideContentSurfaceDefinition.createSurface({ surfaceId });
  const region = surface.content?.[1];
  if (!region) throw new Error("Missing main Region.");
  region.content = layerIds.map((layerId, layer) => {
    const blocks = Array.from({ length: targets / 2 }, (_, index): JSONContent => ({
      type: "paragraph",
      attrs: { id: id("block", layer * (targets / 2) + index) },
      content: [{ type: "text", text: `Layer ${layer + 1} paragraph ${index + 1}` }],
    }));
    return createLayerWithContent(blocks, { createId: () => layerId });
  });
  const actions = Array.from({ length: targets / 3 }, (_, index) => ({
    kind: "animate",
    id: id("action", index),
    targetId: id("block", index * 3),
    atMs: index === 0 ? 1_000 : 3_000 + (index % 5) * 400,
    isEnabled: true,
    visual: {
      kind: "emphasize",
      durationMs: 600,
      easing: { kind: "preset", preset: "linear" },
      effect: "outline",
    },
  })).sort((left, right) => left.atMs - right.atMs);
  const document = createScaffoldDocumentContent({
    mode: "slideshow",
    initialCourseSectionTitle: "Benchmark",
    surfaceId,
  });
  const course = document.content?.[0];
  const section = course?.content?.[0];
  if (!course || !section) throw new Error("Missing course or Section.");
  course.attrs = {
    ...course.attrs,
    presentation: PresentationConfigurationV1Schema.parse({
      schemaVersion: 1,
      autoAdvance: false,
      allowPrevious: true,
      surfaces: [{ surfaceId, durationMs, layerTracks: [], actions }],
    }),
  };
  course.content = [section, surface];
  let next = 0;
  const stack = [document];
  while (stack.length) {
    const node = stack.pop();
    if (!node) throw new Error("Missing fixture node.");
    if (node.type !== "doc" && node.type !== "text") {
      node.attrs = { ...node.attrs, id: node.attrs?.["id"] ?? id("struct", next++) };
    }
    stack.push(...(node.content ?? []));
  }
  return document;
}

export function required<T extends Element>(root: ParentNode, selector: string): T {
  const value = root.querySelector<T>(selector);
  if (!value) throw new Error(`Missing ${selector}`);
  return value;
}

export async function renderedWhen(predicate: () => boolean) {
  const deadline = performance.now() + 8_000;
  for (;;) {
    const frame = await new Promise<number>((resolve) => requestAnimationFrame(resolve));
    if (predicate()) return performance.now();
    if (frame > deadline) throw new Error("Timed out waiting for mounted state.");
  }
}

export async function mountFixture(targets: number) {
  const environment = createCourseDocumentAuthoringEnvironment({
    composition: createCoreScaffoldAuthoringComposition(),
    editable: true,
  });
  const prepared = prepareCourseDocumentAuthoringMount(createContent(targets), environment);
  if (prepared.status !== "supported") throw new Error(JSON.stringify(prepared));
  const { mount } = prepared;
  const host = document.createElement("div");
  host.style.width = "1200px";
  document.body.append(host);
  const root = createRoot(host);
  const counts = { editorCommits: 0, workspaceCommits: 0, documentWrites: 0, timingWrites: 0 };
  let readyEditor: Editor | undefined;
  const onReady = (editor: Editor) => {
    readyEditor = editor;
  };

  function render(editor?: Editor) {
    flushSync(() =>
      root.render(
        <>
          <Profiler id="editor" onRender={() => counts.editorCommits++}>
            <div
              className="sc-editor-shell"
              data-scroll-model="contained"
              style={{ height: 240, overflow: "auto" }}
            >
              <CourseDocumentEditor mount={mount} onReady={onReady} />
            </div>
          </Profiler>
          {editor && (
            <Profiler id="workspace" onRender={() => counts.workspaceCommits++}>
              <div style={{ display: "flex", flexDirection: "column", height: 560 }}>
                <AppThemeProvider appearance="light">
                  <OverlayBoundary container={host} kind="viewport">
                    <ScaffoldServicesProvider ports={{ media: null }}>
                      <SurfaceWorkspacesPanel
                        editor={editor}
                        previewTransport={previewTransport}
                        previewReports={previewReports}
                        previewActive={false}
                        request={request}
                        onClose={unsubscribe}
                      />
                    </ScaffoldServicesProvider>
                  </OverlayBoundary>
                </AppThemeProvider>
              </div>
            </Profiler>
          )}
        </>,
      ),
    );
  }

  const destroy = () => {
    flushSync(() => root.unmount());
    host.remove();
  };
  try {
    render();
    await renderedWhen(() => readyEditor !== undefined);
    const editor = readyEditor;
    if (!editor) throw new Error("Editor did not mount.");
    render(editor);
    const timeline = ".sc-presentation-timeline";
    await renderedWhen(() => host.querySelector(timeline) !== null);
    const allTargets = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "All targets",
    );
    if (!allTargets) throw new Error("Missing All targets.");
    allTargets.click();
    await renderedWhen(() => allTargets.getAttribute("aria-pressed") === "true");

    editor.on("transaction", ({ transaction }) => {
      if (transaction.docChanged) counts.documentWrites++;
      if (
        transaction.before.firstChild?.attrs["presentation"] !==
        transaction.doc.firstChild?.attrs["presentation"]
      ) {
        counts.timingWrites++;
      }
    });
    return {
      host,
      editor,
      navigation: getEditorNavigationForEditor(editor),
      counts,
      // Poll only the scalar during the timed window. Validate the whole configuration
      // before the drag and after the settling timestamp.
      firstActionTime(): unknown {
        return editor.state.doc.firstChild?.attrs["presentation"]?.surfaces?.[0]?.actions?.[0]
          ?.atMs;
      },
      actions(): readonly TimelineActionV1[] {
        const configuration = PresentationConfigurationV1Schema.parse(
          editor.state.doc.firstChild?.attrs["presentation"],
        );
        const surface = configuration.surfaces[0];
        if (!surface) throw new Error("Missing the benchmark Surface configuration.");
        return surface.actions;
      },
      destroy,
    };
  } catch (error) {
    destroy();
    throw error;
  }
}
