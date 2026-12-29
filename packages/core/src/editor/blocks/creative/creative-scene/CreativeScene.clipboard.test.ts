// @vitest-environment happy-dom
import { requirePresent, requireScene } from "./creative-scene.test-helpers";
import {
  EmbeddedNodeIdSchema,
  validatePortableScene,
  type EmbeddedNodeId,
  type PortableSceneImageMediaObjectV1,
  type PortableSceneV1,
} from "@scaffold/contracts";
import { Editor, type JSONContent } from "@tiptap/core";
import { UndoRedo } from "@tiptap/extensions";
import { TextSelection } from "@tiptap/pm/state";
import { waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { creativeSceneExtensionPack } from "@/composition/application/creative-scene-extension-pack";
import {
  AUTHORING_STRUCTURAL_CLIPBOARD_LIMITS,
  createCourseDocumentAuthoringEnvironment,
  createCourseDocumentAuthoringExtensions,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import {
  copyLocalActivityIntoEditor,
  pasteActivityFromClipboardIntoEditor,
} from "@/document/authoring/activity-copy-commands";
import {
  SCAFFOLD_STRUCTURAL_FRAGMENT_MIME,
  readStructuralFragmentClipboard,
  validateStructuralFragment,
} from "@/document/authoring/structural-clipboard";
import {
  bindClipboardMedia,
  getLastStructuralClipboardDiagnostic,
} from "@/document/authoring/structural-clipboard-policy";
import { createClipboardEvent } from "@/document/authoring/testing/clipboard-events";
import { establishAuthoringDocument } from "@/document/model/establishment";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createActivityDocumentContent } from "@/editor/shell/authoring/create-activity-document";
import { createScaffoldDocumentContent } from "@/format/artifact";
import type { MediaPort } from "@/host/ports/media";
import {
  createLabelledDiagramFixture,
  createTimedLabelledDiagramFixture,
} from "@/runtime/scene/__tests__/portable-scene-runtime-fixtures";
import * as sceneModel from "@/scene/model";
import { collectPortableSceneIds, compilePortableScene } from "@/scene/model";

import { CREATIVE_SCENE_INSERT_ID, CREATIVE_SCENE_NODE } from "./content";

const app = createScaffoldApplication({ packs: [creativeSceneExtensionPack] });
const authoringEnvironment = createCourseDocumentAuthoringEnvironment({
  composition: app.authoring,
});
const envState = getCourseDocumentAuthoringEnvironmentState(authoringEnvironment);

const mountedEditors: Editor[] = [];

afterEach(() => {
  while (mountedEditors.length > 0) {
    const editor = requirePresent(mountedEditors.pop());
    if (!editor.isDestroyed) {
      editor.view.dom.remove();
      editor.destroy();
    }
  }
  vi.restoreAllMocks();
});

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  Object.freeze(value);
  for (const child of Object.values(value)) {
    deepFreeze(child);
  }
  return value;
}

function createDeferred<T>() {
  let resolve: ((value: T) => void) | undefined;
  let reject: ((reason?: unknown) => void) | undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve: requirePresent(resolve), reject: requirePresent(reject) };
}

function assignMissingIds(root: JSONContent): JSONContent {
  const stack: JSONContent[] = [root];
  while (stack.length > 0) {
    const node = requirePresent(stack.pop());
    if (node.type && node.type !== "doc" && node.type !== "text") {
      if (!EmbeddedNodeIdSchema.safeParse(node.attrs?.["id"]).success) {
        node.attrs = { ...node.attrs, id: createEmbeddedNodeId() };
      }
    }
    for (const child of node.content ?? []) stack.push(child);
  }
  return root;
}

function createEditor(canonicalDoc: JSONContent): Editor {
  const established = establishAuthoringDocument({
    canonicalDocument: canonicalDoc,
    capabilities: envState.capabilities,
    authoringSchema: envState.schema,
  });
  if (established.status !== "supported") {
    throw new Error(`Expected supported authoring document, got ${established.status}`);
  }
  const host = document.createElement("div");
  document.body.append(host);
  const editor = new Editor({
    element: host,
    editable: true,
    extensions: [
      ...createCourseDocumentAuthoringExtensions({
        editable: true,
        composition: app.authoring,
      }),
      UndoRedo,
    ],
    content: established.workingDocument,
  });
  mountedEditors.push(editor);
  return editor;
}

function createEmptyFlowDoc(surfaceId: string): JSONContent {
  return assignMissingIds(createScaffoldDocumentContent({ mode: "page", surfaceId }));
}

function createFlowDocWithScene(
  scene: PortableSceneV1,
  sceneBlockId: EmbeddedNodeId = createEmbeddedNodeId(),
  surfaceId = createEmbeddedNodeId(),
): JSONContent {
  const doc = createScaffoldDocumentContent({ mode: "page", surfaceId });
  const surface = requirePresent(
    requirePresent(requirePresent(requirePresent(doc.content)[0]).content)[0],
  );
  surface.content = [
    {
      type: "paragraph",
      attrs: { id: createEmbeddedNodeId() },
      content: [{ type: "text", text: "Source intro" }],
    },
    {
      type: CREATIVE_SCENE_NODE,
      attrs: { id: sceneBlockId, data: scene },
    },
  ];
  return assignMissingIds(doc);
}

function createActivityDocWithScenes(
  scenes: ReadonlyArray<{ readonly blockId: EmbeddedNodeId; readonly scene: PortableSceneV1 }>,
): JSONContent {
  const created = createActivityDocumentContent({
    authoringEnvironment,
    blockActionIds: [CREATIVE_SCENE_INSERT_ID],
  });
  if (created.isErr()) {
    throw new Error(`Failed to create activity document: ${created.error.reason}`);
  }
  const doc = structuredClone(created.value);
  const surface = requirePresent(
    requirePresent(requirePresent(requirePresent(doc.content)[0]).content)[0],
  );
  surface.content = scenes.map(({ blockId, scene }) => ({
    type: CREATIVE_SCENE_NODE,
    attrs: { id: blockId, data: scene },
  }));
  return assignMissingIds(doc);
}

function copyRootViaCommand(
  sourceEditor: Editor,
  node: Parameters<Editor["commands"]["copyStructuralRoot"]>[0]["node"],
  rootKind: "block" | "surface",
  readableText: string,
): DataTransfer {
  const clipboardData = new DataTransfer();
  const originalExecCommand = Object.getOwnPropertyDescriptor(document, "execCommand");
  Object.defineProperty(document, "execCommand", {
    configurable: true,
    value: (command: string) => {
      if (command !== "copy") return false;
      sourceEditor.view.dom.dispatchEvent(createClipboardEvent("copy", clipboardData));
      return true;
    },
  });
  try {
    expect(
      sourceEditor.commands.copyStructuralRoot({
        node,
        rootKind,
        readableText,
      }),
    ).toBe(true);
  } finally {
    if (originalExecCommand) Object.defineProperty(document, "execCommand", originalExecCommand);
    else Reflect.deleteProperty(document, "execCommand");
  }
  return clipboardData;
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

function collectSceneBlocks(doc: JSONContent): JSONContent[] {
  const results: JSONContent[] = [];
  const stack: JSONContent[] = [doc];
  while (stack.length > 0) {
    const current = requirePresent(stack.pop());
    if (current.type === CREATIVE_SCENE_NODE) results.push(current);
    const children = current.content ?? [];
    for (let i = children.length - 1; i >= 0; i -= 1) stack.push(requirePresent(children[i]));
  }
  return results;
}

function findPrimaryManagedImage(scene: PortableSceneV1): PortableSceneImageMediaObjectV1 {
  const image = scene.objects.find(
    (obj): obj is PortableSceneImageMediaObjectV1 =>
      obj.kind === "media" && obj.mediaType === "image" && obj.source.mode === "managed",
  );
  if (!image) throw new Error("Expected managed image media object in scene.");
  return image;
}

function assertCopiedManagedSceneIntegrity(input: {
  readonly sourceBlockId: EmbeddedNodeId;
  readonly sourceScene: PortableSceneV1;
  readonly copiedBlock: JSONContent;
  readonly expectedMediaId: string;
}): void {
  const { copiedBlock, expectedMediaId, sourceBlockId, sourceScene } = input;
  expect(copiedBlock.type).toBe(CREATIVE_SCENE_NODE);
  expect(copiedBlock.attrs?.["id"]).not.toBe(sourceBlockId);
  expect(EmbeddedNodeIdSchema.safeParse(copiedBlock.attrs?.["id"]).success).toBe(true);

  const validated = validatePortableScene(copiedBlock.attrs?.["data"]);
  expect(validated.ok).toBe(true);
  if (!validated.ok) throw new Error("Expected copied scene to validate.");

  const copiedScene = validated.value;
  expect(compilePortableScene(copiedScene).isOk()).toBe(true);

  // Every declared scene-local ID (dataIds + contentNode nodeIds) must be completely disjoint.
  const sourceIds = collectPortableSceneIds(sourceScene);
  const copiedIds = collectPortableSceneIds(copiedScene);
  expect(copiedIds.allIds.size).toBe(sourceIds.allIds.size);
  for (const id of copiedIds.allIds) {
    expect(sourceIds.allIds.has(id)).toBe(false);
  }

  // Managed mediaId is preserved; longDescriptionContentNodeId is rewritten and resolves to the cloned contentNode.
  const sourceImage = findPrimaryManagedImage(sourceScene);
  const copiedImage = findPrimaryManagedImage(copiedScene);
  expect(sourceImage.longDescriptionContentNodeId).toBeDefined();
  expect(copiedImage.source).toEqual({ mode: "managed", mediaId: expectedMediaId });
  expect(copiedImage.longDescriptionContentNodeId).toBeDefined();
  expect(copiedImage.longDescriptionContentNodeId).not.toBe(
    sourceImage.longDescriptionContentNodeId,
  );

  const sourceLongDesc = sourceScene.contentNodes.find(
    (node) => node.id === sourceImage.longDescriptionContentNodeId,
  );
  const copiedLongDesc = copiedScene.contentNodes.find(
    (node) => node.id === copiedImage.longDescriptionContentNodeId,
  );
  expect(sourceLongDesc).toBeDefined();
  expect(copiedLongDesc).toBeDefined();
  expect(requirePresent(copiedLongDesc).document).toEqual(requirePresent(sourceLongDesc).document);
}

describe("Creative Scene clipboard, identity rewrite, and managed media integrity", () => {
  it("copies and pastes a managed scene with longDescriptionContentNodeId via copyStructuralRoot + DOM paste + bindClipboardMedia with single C2 rewrite, frozen fragment preservation, and typed missing-asset refusal", async () => {
    const sourceScene = createTimedLabelledDiagramFixture();
    const source = findPrimaryManagedImage(sourceScene).source;
    const expectedMediaId = source.mode === "managed" ? source.mediaId : "";
    expect(expectedMediaId).toBe("media-plant-cell-cross-section-v1");
    expect(findPrimaryManagedImage(sourceScene).longDescriptionContentNodeId).toBeDefined();

    const sourceBlockId = EmbeddedNodeIdSchema.parse("scnsrcblk001");
    const sourceEditor = createEditor(createFlowDocWithScene(sourceScene, sourceBlockId));
    const sourceBeforeSnapshot = JSON.stringify(sourceEditor.getJSON());

    const sourceBlockPos = findFirstPos(sourceEditor, CREATIVE_SCENE_NODE);
    const sourceBlockNode = requirePresent(sourceEditor.state.doc.nodeAt(sourceBlockPos));
    const clipboardData = copyRootViaCommand(
      sourceEditor,
      sourceBlockNode,
      "block",
      "Block: Creative scene",
    );

    const encodedBeforePaste = clipboardData.getData(SCAFFOLD_STRUCTURAL_FRAGMENT_MIME);
    expect(encodedBeforePaste.length).toBeGreaterThan(0);

    // Prove the public structural fragment validator freezes the decoded fragment tree cleanly.
    const decodedForCheck = readStructuralFragmentClipboard(
      clipboardData,
      AUTHORING_STRUCTURAL_CLIPBOARD_LIMITS,
    );
    expect(decodedForCheck.status).toBe("ok");
    if (decodedForCheck.status !== "ok") throw new Error("Expected decoded structural fragment.");
    const validatedFragment = validateStructuralFragment({
      fragment: decodedForCheck.fragment,
      schema: envState.schema,
      capabilities: {
        blocks: app.capabilities.blocks.registry,
        layouts: app.capabilities.layouts.registry,
        surfaces: app.capabilities.surfaces.registry,
      },
    });
    expect(validatedFragment.status).toBe("ok");
    if (validatedFragment.status !== "ok") throw new Error("Expected valid structural fragment.");
    expect(Object.isFrozen(validatedFragment.value.source)).toBe(true);
    const sourceAttrs = validatedFragment.value.source["attrs"];
    if (sourceAttrs === null || typeof sourceAttrs !== "object" || !("data" in sourceAttrs)) {
      throw new Error("Expected the validated clipboard source to contain scene data.");
    }
    expect(Object.isFrozen(sourceAttrs.data)).toBe(true);

    const destEditor = createEditor(createEmptyFlowDoc("scndestflw01"));
    const destParaPos = findFirstPos(destEditor, "paragraph");
    destEditor.view.dispatch(
      destEditor.state.tr.setSelection(TextSelection.create(destEditor.state.doc, destParaPos + 1)),
    );
    const destBeforePaste = destEditor.getJSON();

    const rewriteSpy = vi.spyOn(sceneModel, "rewritePortableSceneIdentity");

    // 1. Missing managed asset via bindClipboardMedia -> typed missing-asset diagnostic, zero mutation, zero rewrite.
    const releaseMissing = bindClipboardMedia(destEditor, {
      resolve: async () => {
        throw new Error("Asset missing on destination");
      },
    });
    const missingPasteEvent = createClipboardEvent("paste", clipboardData);
    destEditor.view.dom.dispatchEvent(missingPasteEvent);
    expect(missingPasteEvent.defaultPrevented).toBe(true);
    await waitFor(() =>
      expect(getLastStructuralClipboardDiagnostic(destEditor)).toMatchObject({
        reason: "missing-asset",
        missingMediaIds: [expectedMediaId],
      }),
    );
    expect(destEditor.getJSON()).toEqual(destBeforePaste);
    expect(rewriteSpy).toHaveBeenCalledTimes(0);
    releaseMissing();

    // 2. Available managed asset via bindClipboardMedia -> paste commits with C2 rewrite called EXACTLY ONCE.
    const deferredResolve = createDeferred<string>();
    const releaseAvailable = bindClipboardMedia(destEditor, {
      resolve: async (mediaId) => {
        expect(mediaId).toBe(expectedMediaId);
        return deferredResolve.promise;
      },
    });
    try {
      const pasteEvent = createClipboardEvent("paste", clipboardData);
      destEditor.view.dom.dispatchEvent(pasteEvent);
      expect(pasteEvent.defaultPrevented).toBe(true);

      // Preflight must not run identity rewrite before async media verification passes.
      expect(rewriteSpy).toHaveBeenCalledTimes(0);

      deferredResolve.resolve("https://cdn.example.test/plant-cell.png");
      await waitFor(() => expect(collectSceneBlocks(destEditor.getJSON())).toHaveLength(1));
      expect(getLastStructuralClipboardDiagnostic(destEditor)).toBeNull();
    } finally {
      releaseAvailable();
    }

    expect(rewriteSpy).toHaveBeenCalledTimes(1);
    expect(clipboardData.getData(SCAFFOLD_STRUCTURAL_FRAGMENT_MIME)).toBe(encodedBeforePaste);
    expect(JSON.stringify(sourceEditor.getJSON())).toBe(sourceBeforeSnapshot);

    const [pastedBlock] = collectSceneBlocks(destEditor.getJSON());
    assertCopiedManagedSceneIntegrity({
      sourceBlockId,
      sourceScene,
      copiedBlock: requirePresent(pastedBlock),
      expectedMediaId,
    });
  });

  it("prevents async preflight vs commit double rewrite when pasting a page-activity Surface with managed Creative Scenes through bindClipboardMedia", async () => {
    const firstScene = createLabelledDiagramFixture();
    const secondScene = createTimedLabelledDiagramFixture();
    const firstBlockId = EmbeddedNodeIdSchema.parse("scnactblk001");
    const secondBlockId = EmbeddedNodeIdSchema.parse("scnactblk002");
    const expectedMediaId = "media-plant-cell-cross-section-v1";

    const sourceActivityDoc = createActivityDocWithScenes([
      { blockId: firstBlockId, scene: firstScene },
      { blockId: secondBlockId, scene: secondScene },
    ]);
    const sourceEditor = createEditor(sourceActivityDoc);
    const sourceSurfaceNode = requirePresent(
      requirePresent(sourceEditor.state.doc.firstChild).firstChild,
    );
    const surfaceClipboard = copyRootViaCommand(
      sourceEditor,
      sourceSurfaceNode,
      "surface",
      "Surface: Activity",
    );
    const encodedBeforePaste = surfaceClipboard.getData(SCAFFOLD_STRUCTURAL_FRAGMENT_MIME);

    const destEditor = createEditor(createEmptyFlowDoc("scndestact01"));
    const paraPos = findFirstPos(destEditor, "paragraph");
    destEditor.view.dispatch(
      destEditor.state.tr.setSelection(TextSelection.create(destEditor.state.doc, paraPos + 1)),
    );
    const beforeDest = destEditor.getJSON();

    const rewriteSpy = vi.spyOn(sceneModel, "rewritePortableSceneIdentity");

    // 1. Missing managed asset refuses without mutating or running C2 identity rewrites.
    const releaseMissing = bindClipboardMedia(destEditor, {
      resolve: async () => {
        throw new Error("404 missing asset");
      },
    });
    destEditor.view.dom.dispatchEvent(createClipboardEvent("paste", surfaceClipboard));
    await waitFor(() =>
      expect(getLastStructuralClipboardDiagnostic(destEditor)).toMatchObject({
        reason: "missing-asset",
        missingMediaIds: [expectedMediaId],
      }),
    );
    expect(destEditor.getJSON()).toEqual(beforeDest);
    expect(rewriteSpy).toHaveBeenCalledTimes(0);
    releaseMissing();

    // 2. Available managed asset runs preflight with 0 rewrites and commit with EXACTLY 1 rewrite per pasted scene block (2 total, never 4).
    const deferred = createDeferred<string>();
    const releaseAvailable = bindClipboardMedia(destEditor, {
      resolve: async (mediaId) => {
        expect(mediaId).toBe(expectedMediaId);
        return deferred.promise;
      },
    });
    try {
      const pasteEvent = createClipboardEvent("paste", surfaceClipboard);
      destEditor.view.dom.dispatchEvent(pasteEvent);
      expect(pasteEvent.defaultPrevented).toBe(true);
      expect(rewriteSpy).toHaveBeenCalledTimes(0);

      deferred.resolve("https://cdn.example.test/plant-cell.png");
      await waitFor(() => expect(collectSceneBlocks(destEditor.getJSON())).toHaveLength(2));
      expect(getLastStructuralClipboardDiagnostic(destEditor)).toBeNull();
    } finally {
      releaseAvailable();
    }

    expect(rewriteSpy).toHaveBeenCalledTimes(2);
    expect(surfaceClipboard.getData(SCAFFOLD_STRUCTURAL_FRAGMENT_MIME)).toBe(encodedBeforePaste);

    const [pastedFirst, pastedSecond] = collectSceneBlocks(destEditor.getJSON());
    assertCopiedManagedSceneIntegrity({
      sourceBlockId: firstBlockId,
      sourceScene: firstScene,
      copiedBlock: requirePresent(pastedFirst),
      expectedMediaId,
    });
    assertCopiedManagedSceneIntegrity({
      sourceBlockId: secondBlockId,
      sourceScene: secondScene,
      copiedBlock: requirePresent(pastedSecond),
      expectedMediaId,
    });

    // The two pasted blocks are also mutually disjoint from each other.
    const idsFirst = collectPortableSceneIds(
      requireScene(requirePresent(requirePresent(pastedFirst).attrs)["data"]),
    );
    const idsSecond = collectPortableSceneIds(
      requireScene(requirePresent(requirePresent(pastedSecond).attrs)["data"]),
    );
    for (const id of idsFirst.allIds) {
      expect(idsSecond.allIds.has(id)).toBe(false);
    }
  });

  it("proves pasteActivityFromClipboardIntoEditor and copyLocalActivityIntoEditor with deeply frozen managed scene inputs", async () => {
    const sourceScene = createLabelledDiagramFixture();
    const expectedMediaId = "media-plant-cell-cross-section-v1";
    const sourceBlockId = EmbeddedNodeIdSchema.parse("scncmdblk001");

    const sourceActivityDoc = createActivityDocWithScenes([
      { blockId: sourceBlockId, scene: sourceScene },
    ]);
    const sourceEditor = createEditor(sourceActivityDoc);
    const sourceSurfaceNode = requirePresent(
      requirePresent(sourceEditor.state.doc.firstChild).firstChild,
    );
    const surfaceClipboard = copyRootViaCommand(
      sourceEditor,
      sourceSurfaceNode,
      "surface",
      "Surface: Activity",
    );

    const destEditor = createEditor(createEmptyFlowDoc("scndestcmd01"));
    const paraPos = findFirstPos(destEditor, "paragraph");
    destEditor.view.dispatch(
      destEditor.state.tr.setSelection(TextSelection.create(destEditor.state.doc, paraPos + 1)),
    );
    const beforePasteCmd = destEditor.getJSON();

    const rewriteSpy = vi.spyOn(sceneModel, "rewritePortableSceneIdentity");

    // 1. pasteActivityFromClipboardIntoEditor: missing-asset refuses cleanly with zero mutation & zero rewrite.
    const missingPasteResult = pasteActivityFromClipboardIntoEditor({
      editor: destEditor,
      dataTransfer: surfaceClipboard,
      carrierLimits: AUTHORING_STRUCTURAL_CLIPBOARD_LIMITS,
      assets: { availableMediaIds: new Set<string>() },
    });
    expect(missingPasteResult.isErr()).toBe(true);
    if (missingPasteResult.isErr()) {
      expect(missingPasteResult.error).toMatchObject({
        reason: "missing-asset",
        missingMediaIds: [expectedMediaId],
      });
    }
    expect(destEditor.getJSON()).toEqual(beforePasteCmd);
    expect(rewriteSpy).toHaveBeenCalledTimes(0);

    // 2. pasteActivityFromClipboardIntoEditor: available asset succeeds with EXACTLY 1 C2 rewrite.
    const okPasteResult = pasteActivityFromClipboardIntoEditor({
      editor: destEditor,
      dataTransfer: surfaceClipboard,
      carrierLimits: AUTHORING_STRUCTURAL_CLIPBOARD_LIMITS,
      assets: { availableMediaIds: new Set<string>([expectedMediaId]) },
    });
    expect(okPasteResult.isOk()).toBe(true);
    expect(rewriteSpy).toHaveBeenCalledTimes(1);

    const [pastedByCommand] = collectSceneBlocks(destEditor.getJSON());
    assertCopiedManagedSceneIntegrity({
      sourceBlockId,
      sourceScene,
      copiedBlock: requirePresent(pastedByCommand),
      expectedMediaId,
    });

    // 3. copyLocalActivityIntoEditor with deeply frozen activity-document and async MediaPort.
    const frozenActivityDoc = deepFreeze(structuredClone(sourceActivityDoc));
    const frozenSnapshot = JSON.stringify(frozenActivityDoc);

    const destEditor2 = createEditor(createEmptyFlowDoc("scndestcmd02"));
    const destSurface2Id = EmbeddedNodeIdSchema.parse("scndestcmd02");
    const beforeCopyCmd = destEditor2.getJSON();

    const missingPort: MediaPort = {
      resolve: vi.fn(async () => {
        throw new Error("Missing in destination");
      }),
      upload: vi.fn(),
    };
    const missingCopyResult = await copyLocalActivityIntoEditor({
      editor: destEditor2,
      source: { kind: "activity-document", document: frozenActivityDoc },
      destination: { kind: "flow-surface", surfaceId: destSurface2Id },
      mediaPort: missingPort,
    });
    expect(missingCopyResult.isErr()).toBe(true);
    if (missingCopyResult.isErr()) {
      expect(missingCopyResult.error).toMatchObject({
        reason: "missing-asset",
        missingMediaIds: [expectedMediaId],
      });
    }
    expect(destEditor2.getJSON()).toEqual(beforeCopyCmd);
    expect(JSON.stringify(frozenActivityDoc)).toBe(frozenSnapshot);
    expect(rewriteSpy).toHaveBeenCalledTimes(1);

    const availablePort: MediaPort = {
      resolve: vi.fn(async (mediaId: string) => {
        expect(mediaId).toBe(expectedMediaId);
        return "https://cdn.example.test/plant-cell.png";
      }),
      upload: vi.fn(),
    };
    const okCopyResult = await copyLocalActivityIntoEditor({
      editor: destEditor2,
      source: { kind: "activity-document", document: frozenActivityDoc },
      destination: { kind: "flow-surface", surfaceId: destSurface2Id },
      mediaPort: availablePort,
    });
    expect(okCopyResult.isOk()).toBe(true);
    expect(rewriteSpy).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(frozenActivityDoc)).toBe(frozenSnapshot);

    const [copiedByLocalCommand] = collectSceneBlocks(destEditor2.getJSON());
    assertCopiedManagedSceneIntegrity({
      sourceBlockId,
      sourceScene,
      copiedBlock: requirePresent(copiedByLocalCommand),
      expectedMediaId,
    });
  });
});
