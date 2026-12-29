// @vitest-environment happy-dom

import { EmbeddedNodeIdSchema, ScaffoldDocumentContentSchema } from "@scaffold/contracts";
import { Editor, type JSONContent } from "@tiptap/core";
import { UndoRedo } from "@tiptap/extensions";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { cleanup, render, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { createArtifactSavePayload } from "@/authoring/publication/artifact-save-bundle";
import { prepareLearnerContent } from "@/authoring/publication/prepare-learner-content";
import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import {
  createCourseDocumentAuthoringEnvironment,
  createCourseDocumentAuthoringExtensions,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { canonicalizeAuthoringDocument } from "@/document/model/establishment";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { ContentRuntimeHost } from "@/runtime/app/ContentRuntimeHost";

import { prepareScaffoldArtifactForAuthoring } from "./prepare-scaffold-artifact-for-authoring";
import { getCourseDocumentAuthoringMountState } from "./prepared-authoring-mount";
import { SCAFFOLD_STRUCTURAL_FRAGMENT_MIME } from "./structural-clipboard";
import { bindClipboardMedia } from "./structural-clipboard-policy";
import { createClipboardEvent } from "./testing/clipboard-events";
import { requirePresent } from "./testing/require-present";

const application = createScaffoldApplication();
const environment = createCourseDocumentAuthoringEnvironment({
  composition: application.authoring,
});
const { capabilities, schema: authoringSchema } =
  getCourseDocumentAuthoringEnvironmentState(environment);
const external = { mode: "external", src: "https://example.invalid/rainfall-chart.png" } as const;
const managed = { mode: "managed", mediaId: "rainfall-chart" } as const;
const authoredAlt = "  Rainfall rises from March to May.  ";
const editors: Editor[] = [];

afterEach(() => {
  for (const editor of editors.splice(0)) {
    const host = editor.view.dom.parentElement;
    editor.destroy();
    host?.remove();
  }
  cleanup();
});

it.each(
  [external, managed].flatMap((source) => [
    { label: "absent alt", data: source, renderedAlt: "" },
    { label: "explicit empty alt", data: { ...source, alt: "" }, renderedAlt: "" },
    { label: "authored alt", data: { ...source, alt: authoredAlt }, renderedAlt: authoredAlt },
    { label: "whitespace alt", data: { ...source, alt: "   " }, renderedAlt: "" },
  ]),
)(
  "preserves $label through $data.mode Image copy, history, save, reopen, and publication",
  async ({ data, renderedAlt }) => {
    const sourceId = createEmbeddedNodeId();
    const trailingId = createEmbeddedNodeId();
    const content = createScaffoldDocumentContent({
      mode: "page",
      surfaceId: createEmbeddedNodeId(),
    });
    requirePresent(content.content?.[0]?.content?.[0]).content = [
      { type: "image_block", attrs: { id: sourceId, data: { ...data } } },
      { type: "paragraph", attrs: { id: trailingId } },
    ];

    const editor = mountEditor(content);
    const original = [{ id: sourceId, data }];
    expect(imageTargets(editor.getJSON())).toStrictEqual(original);

    editor.view.dispatch(
      editor.state.tr.setSelection(
        NodeSelection.create(editor.state.doc, positionOf(editor, sourceId)),
      ),
    );
    const clipboard = new DataTransfer();
    const copy = createClipboardEvent("copy", clipboard);
    editor.view.dom.dispatchEvent(copy);
    expect(copy.defaultPrevented).toBe(true);
    const fragment: { rootKind: string; content: JSONContent } = JSON.parse(
      clipboard.getData(SCAFFOLD_STRUCTURAL_FRAGMENT_MIME),
    );
    expect(fragment.rootKind).toBe("block");
    expect(imageTargets(fragment.content)).toStrictEqual(original);

    editor.view.dispatch(
      editor.state.tr.setSelection(
        TextSelection.create(editor.state.doc, positionOf(editor, trailingId) + 1),
      ),
    );
    const paste = createClipboardEvent("paste", clipboard);
    const resolve = vi.fn(async (id: string) => `https://example.invalid/draft/${id}`);
    const release = bindClipboardMedia(editor, { resolve });
    try {
      editor.view.dom.dispatchEvent(paste);
      expect(paste.defaultPrevented).toBe(true);
      if (data.mode === "managed") {
        expect(resolve.mock.calls).toEqual([[managed.mediaId]]);
        expect(imageTargets(editor.getJSON())).toStrictEqual(original);
        await waitFor(() => expect(imageTargets(editor.getJSON())).toHaveLength(2));
      } else {
        expect(resolve).not.toHaveBeenCalled();
      }
    } finally {
      release();
    }

    const pastedId = EmbeddedNodeIdSchema.parse(
      requirePresent(imageTargets(editor.getJSON())[1]).id,
    );
    expect([sourceId, trailingId, content.content?.[0]?.content?.[0]?.attrs?.["id"]]).not.toContain(
      pastedId,
    );
    const duplicated = [...original, { id: pastedId, data }];
    expect(imageTargets(editor.getJSON())).toStrictEqual(duplicated);
    expect(editor.commands.undo()).toBe(true);
    expect(imageTargets(editor.getJSON())).toStrictEqual(original);
    expect(editor.commands.redo()).toBe(true);
    expect(imageTargets(editor.getJSON())).toStrictEqual(duplicated);

    const canonical = canonicalizeAuthoringDocument({
      workingDocument: editor.getJSON(),
      capabilities,
      authoringSchema,
    });
    if (canonical.status !== "ready")
      throw new Error(`Could not save Image document: ${canonical.status}`);

    const payload = createArtifactSavePayload({
      artifact: {
        id: "image-alt-preservation",
        mode: "page",
        title: "Rainfall",
        content: canonical.canonicalDocument,
      },
    });
    expect(imageTargets(payload.artifact.content)).toStrictEqual(duplicated);

    const stored: { artifact: unknown } = JSON.parse(JSON.stringify(payload));
    const reopened = prepareScaffoldArtifactForAuthoring(stored.artifact, environment);
    if (reopened.status !== "supported")
      throw new Error(`Could not reopen Image document: ${reopened.status}`);
    expect(imageTargets(reopened.artifact.content)).toStrictEqual(duplicated);
    const reopenedEditor = mountEditor(
      getCourseDocumentAuthoringMountState(reopened.authoringMount).workingDocument,
    );
    expect(imageTargets(reopenedEditor.getJSON())).toStrictEqual(duplicated);

    const publication = prepareLearnerContent(
      ScaffoldDocumentContentSchema.parse(reopened.artifact.content),
      { capabilities, authoringSchema },
    );
    if (publication.isErr())
      throw new Error(`Could not project Image document: ${publication.error.reason}`);
    const { learnerContent } = publication.value;
    expect(imageTargets(learnerContent)).toStrictEqual(duplicated);

    const publishedUrl = "https://example.invalid/published/rainfall-chart";
    const media = {
      resolve: async (id: string) => `https://example.invalid/published/${id}`,
      upload: async () => {
        throw new Error("Unexpected upload during learner rendering");
      },
    };
    const expectedSrc = data.mode === "managed" ? publishedUrl : external.src;
    const { container } = render(
      <ScaffoldServicesProvider ports={{ media }}>
        <ContentRuntimeHost
          artifactId={reopened.artifact.id}
          composition={application.runtime}
          publication={{ status: "supported", learnerContent }}
        />
      </ScaffoldServicesProvider>,
    );
    await waitFor(() => {
      const images = [...container.querySelectorAll("img")];
      expect(
        images.map((image) => ({
          src: image.getAttribute("src"),
          alt: image.getAttribute("alt"),
        })),
      ).toStrictEqual([
        { src: expectedSrc, alt: renderedAlt },
        { src: expectedSrc, alt: renderedAlt },
      ]);
    });
    if (renderedAlt) {
      expect(within(container).getAllByRole("img", { name: authoredAlt.trim() })).toHaveLength(2);
    } else {
      expect(within(container).queryAllByRole("img")).toHaveLength(0);
    }
  },
);

function mountEditor(content: JSONContent): Editor {
  const element = document.createElement("div");
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: [
      ...createCourseDocumentAuthoringExtensions({
        editable: true,
        composition: application.authoring,
      }),
      UndoRedo,
    ],
    content,
  });
  editors.push(editor);
  return editor;
}

function positionOf(editor: Editor, id: string): number {
  let position: number | undefined;
  editor.state.doc.descendants((node, pos) => {
    if (node.attrs["id"] === id) position = pos;
  });
  return requirePresent(position);
}

function imageTargets(node: JSONContent): { id: unknown; data: unknown }[] {
  if (node.type === "image_block") {
    const data: unknown = node.attrs?.["data"];
    if (data === null || typeof data !== "object") throw new Error("Expected Image data.");
    // Canonical JSON uses null-prototype records. Preserve own-field presence for strict comparison.
    return [{ id: node.attrs?.["id"], data: { ...data } }];
  }
  return node.content?.flatMap(imageTargets) ?? [];
}
