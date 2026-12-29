import type { Editor } from "@tiptap/core";
import { createRoot } from "react-dom/client";
import { expect, it } from "vite-plus/test";
import { cdp } from "vite-plus/test/browser/context";

import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { CourseDocumentEditor } from "@/document/authoring/CourseDocumentEditor.test-harness";
import { fixtureCourseDocument } from "@/document/authoring/testing/course-document-fixture";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { pageDefaultSurfaceDefinition } from "@/editor/surfaces/model/templates/page-default";
import { trackObserverRegistrations } from "./observer-registrations";

const warmup = 3;
const cycles = Number(import.meta.env.VITE_LIFETIME_CYCLES ?? 12);
if (!Number.isSafeInteger(cycles) || cycles < 1) {
  throw new Error("VITE_LIFETIME_CYCLES must be a positive integer.");
}

const composition = createCoreScaffoldAuthoringComposition();

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

async function settle() {
  await nextFrame();
  await nextFrame();
  await new Promise<void>((resolve) => setTimeout(resolve, 25));
}

async function waitUntil(condition: () => boolean, description: string) {
  const deadline = performance.now() + 5_000;
  while (!condition()) {
    if (performance.now() >= deadline) throw new Error(`Timed out waiting for ${description}`);
    await nextFrame();
  }
}

function makeSource(size: number) {
  const surface = pageDefaultSurfaceDefinition.createSurface({
    surfaceId: createEmbeddedNodeId(),
  });
  surface.content = Array.from({ length: size }, (_, index) => ({
    type: "paragraph",
    attrs: { id: createEmbeddedNodeId() },
    content: [{ type: "text", text: `Paragraph ${index + 1}: Scaffold editor lifetime fixture.` }],
  }));
  return {
    mode: "document" as const,
    content: fixtureCourseDocument({ mode: "page", surfaces: [surface] }),
  };
}

type ObserverTracker = ReturnType<typeof trackObserverRegistrations>;

async function mountAndClose(size: number, mode: "control" | "editor", observers: ObserverTracker) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let editor: Editor | undefined;
  let ready = 0;
  let destroyEvents = 0;
  let editorElement: Element | null = null;
  const start = performance.now();
  let openedAt = start;
  let closingAt = start;
  let registrationsWhileOpen = observers.snapshot();
  try {
    root.render(
      mode === "editor" ? (
        <CourseDocumentEditor
          composition={composition}
          source={makeSource(size)}
          onReady={(mounted) => {
            ready++;
            editor = mounted;
            mounted.on("destroy", () => {
              destroyEvents++;
            });
          }}
        />
      ) : (
        <div className="tiptap">
          {Array.from({ length: size }, (_, index) => (
            <p key={index}>Paragraph {index + 1}: Scaffold editor lifetime fixture.</p>
          ))}
        </div>
      ),
    );
    await waitUntil(() => {
      editorElement = host.querySelector(".tiptap");
      return (
        editorElement?.querySelectorAll("p").length === size && (mode === "control" || ready > 0)
      );
    }, `${mode} containing ${size} paragraphs`);
    openedAt = performance.now();
    await settle();
    registrationsWhileOpen = observers.snapshot();
  } finally {
    closingAt = performance.now();
    root.unmount();
    host.remove();
  }
  if (editor) await waitUntil(() => editor?.isDestroyed === true, "editor destruction");
  const sentinels: WeakRef<Element>[] = [new WeakRef(host)];
  if (editorElement) sentinels.push(new WeakRef<Element>(editorElement));
  const editorRef = editor && new WeakRef(editor);
  const destroyed = editor?.isDestroyed ?? null;
  const closeMs = performance.now() - closingAt;
  return {
    sentinels,
    editorRef,
    ready,
    destroyEvents,
    destroyed,
    mountMs: openedAt - start,
    closeMs,
    hostDetached: !host.isConnected,
    registrationsWhileOpen,
    registrationsAfterDestroy: observers.snapshot(),
  };
}

async function sample() {
  const session = cdp();
  await settle();
  await session.send("HeapProfiler.collectGarbage");
  await settle();
  await session.send("HeapProfiler.collectGarbage");
  const { usedSize } = await session.send("Runtime.getHeapUsage");
  const { nodes, documents, jsEventListeners } = await session.send("Memory.getDOMCounters");
  return { heapBytes: usedSize, nodes, documents, jsEventListeners };
}

for (const size of [12, 120, 480]) {
  for (const mode of ["control", "editor"] as const) {
    it(
      `${mode} lifetime with ${size} paragraphs`,
      async () => {
        const observers = trackObserverRegistrations();
        try {
          const browser = await cdp().send("Browser.getVersion");
          const initial = await sample();
          const initialRegistrations = observers.snapshot();
          const rows = [];
          const probes: { sentinels: WeakRef<Element>[]; editorRef?: WeakRef<Editor> }[] = [];

          for (let cycle = 1; cycle <= warmup + cycles; cycle++) {
            const { sentinels, editorRef, ...lifecycle } = await mountAndClose(
              size,
              mode,
              observers,
            );
            probes.push({ sentinels, ...(editorRef ? { editorRef } : {}) });
            const memory = await sample();
            rows.push({
              cycle,
              warmup: cycle <= warmup,
              ...memory,
              ...lifecycle,
              registrationsAfterGc: observers.snapshot(),
              survivingDetachedSentinels: probes.reduce(
                (count, probe) =>
                  count +
                  probe.sentinels.filter((ref) => ref.deref()?.isConnected === false).length,
                0,
              ),
              survivingEditors: probes.filter((probe) => probe.editorRef?.deref()).length,
            });
          }

          console.log(
            "LIFETIME_JSON " +
              JSON.stringify({
                size,
                mode,
                browser,
                initial,
                initialRegistrations,
                rows,
              }),
          );
          for (const row of rows) {
            expect(row.hostDetached, `cycle ${row.cycle} host removed`).toBe(true);
            expect(row.ready, `cycle ${row.cycle} editor ready count`).toBe(
              mode === "editor" ? 1 : 0,
            );
            expect(row.destroyEvents, `cycle ${row.cycle} destroy count`).toBe(row.ready);
            expect(row.destroyed, `cycle ${row.cycle} destruction state`).toBe(
              mode === "editor" ? true : null,
            );
            expect(row.registrationsAfterDestroy, `cycle ${row.cycle} observer cleanup`).toEqual(
              initialRegistrations,
            );
          }
        } finally {
          observers.restore();
        }
      },
      Math.max(120_000, cycles * 3_000),
    );
  }
}
