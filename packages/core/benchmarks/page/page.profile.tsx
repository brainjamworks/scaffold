import { waitFor } from "@testing-library/react";
import type { Editor, JSONContent } from "@tiptap/core";
import { Profiler, StrictMode, useCallback, type ProfilerOnRenderCallback } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser/context";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { ScaffoldAuthoringApp } from "@/editor/shell/authoring/ScaffoldAuthoringApp";
import {
  artifactSaveSucceeded,
  learnerPublicationStatusSucceeded,
  learnerPublishSucceeded,
  type ScaffoldAuthoringHostServices,
} from "@/entrypoints/ports";
import { createScaffoldArtifact } from "@/format/artifact";
import "@/styles/globals.css";

const instrumentation = vi.hoisted(() => ({
  onEntry: () => {},
  onCommit: (() => {}) as ProfilerOnRenderCallback,
  onReady: (_editor: Editor) => {},
}));

vi.mock("@/document/authoring/CourseDocumentEditor", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/document/authoring/CourseDocumentEditor")>();
  return {
    ...actual,
    CourseDocumentEditor: (props: Parameters<typeof actual.CourseDocumentEditor>[0]) => {
      instrumentation.onEntry();
      const notifyReady = props.onReady;
      const onReady = useCallback(
        (editor: Editor) => {
          instrumentation.onReady(editor);
          notifyReady?.(editor);
        },
        [notifyReady],
      );
      return (
        <Profiler id="editor" onRender={instrumentation.onCommit}>
          <actual.CourseDocumentEditor {...props} onReady={onReady} />
        </Profiler>
      );
    },
  };
});

const sizes = [12, 120, 480];
const warmups = 2;
const samples = 10;
const baseText = "Review the worked example, then record what changed and how you verified it.";

function makeFixture(paragraphs: number) {
  const artifact = createScaffoldArtifact({
    id: "page-profile",
    mode: "page",
    title: "Profile Page",
  });
  const course = artifact.content.content?.[0];
  const surface = course?.content?.find((node) => node.type === "surface");
  if (!course?.attrs || !surface?.attrs) throw new Error("Expected a Page with one Surface");
  course.attrs.id = "course000001";
  surface.attrs.id = "surface00001";
  surface.content = Array.from({ length: paragraphs }, (_, index) => ({
    type: "paragraph",
    attrs: { id: `p${String(index).padStart(11, "0")}` },
    content: [{ type: "text", text: `Lesson ${index + 1}. ${baseText}` }],
  }));
  return artifact;
}

function countNodes(node: JSONContent): number {
  return 1 + (node.content ?? []).reduce((count, child) => count + countNodes(child), 0);
}

function twoFrames() {
  return new Promise<void>((done) =>
    requestAnimationFrame(() => requestAnimationFrame(() => done())),
  );
}

type Commit = { phase: string; actualMs: number };
type TransactionCounts = {
  dispatched: number;
  docChanged: number;
  appended: number;
  appendedDocChanged: number;
};

async function runSample(paragraphs: number, round: number) {
  const fixture = makeFixture(paragraphs);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const shellCommits: Commit[] = [];
  const editorCommits: Commit[] = [];
  const mutations: MutationRecord[] = [];
  const observer = new MutationObserver((records) => mutations.push(...records));
  observer.observe(host, { subtree: true, childList: true, attributes: true, characterData: true });
  const transactions: TransactionCounts = {
    dispatched: 0,
    docChanged: 0,
    appended: 0,
    appendedDocChanged: 0,
  };
  let entryAttempts = 0;
  let readyCalls = 0;
  let readyAt: number | undefined;
  let editor: Editor | undefined;
  instrumentation.onEntry = () => {
    entryAttempts++;
  };
  instrumentation.onCommit = (_id, phase, actualMs) => editorCommits.push({ phase, actualMs });
  instrumentation.onReady = (readyEditor) => {
    readyCalls++;
    if (editor) return;
    editor = readyEditor;
    readyAt = performance.now();
    readyEditor.on("transaction", ({ transaction, appendedTransactions }) => {
      transactions.dispatched++;
      transactions.docChanged += Number(transaction.docChanged);
      transactions.appended += appendedTransactions.length;
      transactions.appendedDocChanged += appendedTransactions.filter(
        (entry) => entry.docChanged,
      ).length;
    });
  };

  let statusReads = 0;
  const services: ScaffoldAuthoringHostServices = {
    artifactPersistence: {
      saveArtifact: async () => artifactSaveSucceeded({ artifactRevision: "saved" }),
    },
    learnerPublication: {
      getStatus: async () => {
        statusReads++;
        return learnerPublicationStatusSucceeded({
          currentArtifactRevision: "loaded",
          publishedArtifactRevision: null,
          publishedAt: null,
        });
      },
      publish: async () =>
        learnerPublishSucceeded({
          currentArtifactRevision: "saved",
          publishedArtifactRevision: "saved",
          publishedAt: "2026-12-28T00:00:00.000Z",
        }),
    },
    media: null,
  };
  const application = createScaffoldApplication();

  function requireEditor() {
    if (!editor) throw new Error("Page editor did not report ready");
    return editor;
  }

  function outlineButton(open: boolean) {
    const name = open ? "Hide Document Outline" : "Show Document Outline";
    const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
    if (!button) throw new Error(`Missing ${name} button`);
    return button;
  }

  async function measure(name: string, action: () => void | Promise<void>) {
    shellCommits.length = 0;
    editorCommits.length = 0;
    mutations.length = 0;
    observer.takeRecords();
    const before = { ...transactions };
    const beforeEntries = entryAttempts;
    const beforeReady = readyCalls;
    const started = performance.now();
    await action();
    const actionMs = performance.now() - started;
    await twoFrames();
    const elapsedMs = performance.now() - started;
    mutations.push(...observer.takeRecords());
    const dom = requireEditor().view.dom;
    return {
      name,
      actionMs,
      elapsedMs,
      readyMs: name === "startup" && readyAt !== undefined ? readyAt - started : null,
      entryAttempts: entryAttempts - beforeEntries,
      readyCalls: readyCalls - beforeReady,
      shellCommits: shellCommits.slice(),
      editorCommits: editorCommits.slice(),
      transactions: {
        dispatched: transactions.dispatched - before.dispatched,
        docChanged: transactions.docChanged - before.docChanged,
        appended: transactions.appended - before.appended,
        appendedDocChanged: transactions.appendedDocChanged - before.appendedDocChanged,
      },
      dom: {
        hostElements: host.querySelectorAll("*").length,
        editorElements: dom.querySelectorAll("*").length,
        paragraphs: dom.querySelectorAll("p").length,
        outlineRows: host.querySelectorAll('[role="treeitem"]').length,
        pageOverview: host.querySelectorAll('[aria-label="Page overview"]').length,
        childList: mutations.filter((record) => record.type === "childList").length,
        attributes: mutations.filter((record) => record.type === "attributes").length,
        characterData: mutations.filter((record) => record.type === "characterData").length,
        editorRecords: mutations.filter((record) => dom.contains(record.target)).length,
      },
    };
  }

  try {
    const startup = await measure("startup", async () => {
      root.render(
        <StrictMode>
          <Profiler
            id="shell"
            onRender={(_id, phase, actualMs) => shellCommits.push({ phase, actualMs })}
          >
            <ScaffoldAuthoringApp
              application={application}
              artifact={fixture}
              services={services}
            />
          </Profiler>
        </StrictMode>,
      );
      await waitFor(() => expect(editor && statusReads > 0).toBe(true), {
        container: host,
        interval: 10,
      });
    });
    const liveEditor = requireEditor();
    const dom = liveEditor.view.dom;
    expect(startup.dom.paragraphs).toBe(paragraphs);
    const ready = readyCalls;

    const openButton = outlineButton(false);
    const open = await measure("outlineOpen", () => openButton.click());
    expect(outlineButton(true)).toBeDefined();
    expect(open.dom.pageOverview).toBe(1);
    expect(open.transactions.docChanged + open.transactions.appendedDocChanged).toBe(0);

    // Establish focus and the same caret before each sample's measured keystrokes.
    dom.focus();
    await twoFrames();
    expect(document.activeElement).toBe(dom);
    const previousText = liveEditor.state.doc.textContent;
    const typing = await measure("typing", () => userEvent.keyboard("x"));
    expect(liveEditor.state.doc.textContent).toBe(`x${previousText}`);
    expect(dom.querySelector("p")?.textContent?.startsWith("xLesson 1.")).toBe(true);
    expect(typing.transactions.docChanged).toBeGreaterThan(0);

    const selection = await measure("selection", () =>
      userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}"),
    );
    expect(liveEditor.state.selection.to - liveEditor.state.selection.from).toBe(1);
    expect(window.getSelection()?.toString()).toBe("L");
    expect(selection.transactions.docChanged + selection.transactions.appendedDocChanged).toBe(0);

    // Collapse the range before Enter so insertion preserves the original text.
    await userEvent.keyboard("{ArrowLeft}");
    await twoFrames();
    const insertion = await measure("insertion", () => userEvent.keyboard("{Enter}"));
    expect(insertion.dom.paragraphs).toBe(paragraphs + 1);
    expect(insertion.dom.pageOverview).toBe(0);
    expect(insertion.dom.outlineRows).toBe(paragraphs + 1);
    expect(liveEditor.state.doc.textContent).toBe(`x${previousText}`);
    expect(insertion.transactions.docChanged).toBeGreaterThan(0);

    const closeButton = outlineButton(true);
    const close = await measure("outlineClose", () => closeButton.click());
    expect(outlineButton(false)).toBeDefined();
    expect(close.transactions.docChanged + close.transactions.appendedDocChanged).toBe(0);
    expect(host.querySelector(".ProseMirror")).toBe(dom);
    expect(liveEditor.view.dom).toBe(dom);
    expect(liveEditor.isDestroyed).toBe(false);
    expect(readyCalls).toBe(ready);
    console.log(
      "PAGE_SAMPLE",
      JSON.stringify({
        paragraphs,
        round,
        warmup: round < warmups,
        steps: [startup, open, typing, selection, insertion, close],
      }),
    );
  } finally {
    observer.disconnect();
    root.unmount();
    host.remove();
  }
}

it("profiles the mounted Page editor across three paragraph counts", async () => {
  console.log(
    "PAGE_ENV",
    JSON.stringify({
      userAgent: navigator.userAgent,
      viewport: [innerWidth, innerHeight],
      devicePixelRatio,
      warmups,
      samples,
    }),
  );
  for (const paragraphs of sizes) {
    const { content } = makeFixture(paragraphs);
    console.log(
      "PAGE_FIXTURE",
      JSON.stringify({
        paragraphs,
        nodes: countNodes(content),
        bytes: new TextEncoder().encode(JSON.stringify(content)).length,
      }),
    );
  }
  for (let round = 0; round < warmups + samples; round++) {
    for (const paragraphs of sizes) await runSample(paragraphs, round);
  }
});
