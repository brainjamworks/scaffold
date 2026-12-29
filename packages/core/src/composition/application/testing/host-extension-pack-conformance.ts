import { EmbeddedNodeIdSchema, ScaffoldDocumentContentSchema } from "@scaffold/contracts";
import { Editor, type JSONContent } from "@tiptap/core";
import { expect } from "vite-plus/test";

import { prepareLearnerContent } from "@/authoring/publication/prepare-learner-content";
import {
  createScaffoldApplication,
  type ScaffoldApplication,
  type ScaffoldExtensionPack,
} from "@/composition/application/create-scaffold-application";
import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { insertCatalogItemChecked } from "@/document/authoring/layers/insert-catalog-item";
import {
  canonicalizeAuthoringDocument,
  establishAuthoringDocument,
} from "@/document/model/establishment";
import { createCatalogNodeChecked } from "@/editor/insertion/checked-insertion";
import { insertSurfaceTemplateAfterSurface } from "@/editor/surfaces/authoring/surface-template-insertion";
import { createScaffoldDocumentContent } from "@/format/artifact";

export interface HostPackBlockExpectation {
  readonly nodeType: string;
  readonly insertId: string;
  readonly expectsDocumentTree?: boolean;
}

export interface HostPackLayoutExpectation {
  readonly id: string;
  readonly expectsDocumentTree?: boolean;
}

export interface HostPackSurfaceExpectation {
  readonly variantId: string;
  readonly mode?: "page" | "slideshow";
  readonly expectsCatalogue?: boolean;
  readonly expectsDocumentTree?: boolean;
}

export interface HostExtensionPackExpectation {
  readonly blocks?: readonly HostPackBlockExpectation[];
  readonly layouts?: readonly HostPackLayoutExpectation[];
  readonly surfaces?: readonly HostPackSurfaceExpectation[];
}

export interface HostPackCompositionConformanceInput {
  readonly packs: readonly ScaffoldExtensionPack[];
  readonly expected: HostExtensionPackExpectation;
  readonly isolatedApps?: readonly ScaffoldApplication[];
}

export interface HostPackCompositionConformanceResult {
  readonly hostApp: ScaffoldApplication;
  readonly coreApp: ScaffoldApplication;
}

export interface HostPackCheckedCreationConformanceInput {
  readonly hostApp: ScaffoldApplication;
  readonly coreApp: ScaffoldApplication;
  readonly expected: HostExtensionPackExpectation;
}

export interface HostPackAuthoringLifecycleConformanceInput {
  readonly packs: readonly ScaffoldExtensionPack[];
  readonly expected: HostExtensionPackExpectation;
  readonly coverSurfaceId?: string;
  readonly coreText?: string;
  readonly coreMissingPackEdit?: string;
}

export interface HostPackAuthoringLifecycleConformanceResult {
  readonly hostApp: ScaffoldApplication;
  readonly coreApp: ScaffoldApplication;
  readonly savedCanonical: JSONContent;
  readonly learnerContent: JSONContent;
  readonly corePreservedCanonical: JSONContent;
  readonly savedBlockIds: ReadonlyMap<string, string>;
  readonly savedLayoutIds: ReadonlyMap<string, string>;
  readonly savedSurfaceIds: ReadonlyMap<string, string>;
}

export interface HostPackRejectionInput {
  readonly createPacks: () => readonly ScaffoldExtensionPack[];
  readonly expectedError: string | RegExp;
  readonly verifyCleanIsolation?: {
    readonly absentBlockNodeTypes?: readonly string[];
    readonly absentBlockInsertIds?: readonly string[];
    readonly absentLayoutIds?: readonly string[];
    readonly absentSurfaceVariantIds?: readonly string[];
  };
}

/**
 * Reusable E1 composition and isolation conformance check for host extension packs.
 * Verifies neutral registries, authoring catalogues, authoring/runtime views,
 * document-tree registration, immutability, and zero leakage into isolated apps.
 */
export function assertHostExtensionPackCompositionConformance(
  input: HostPackCompositionConformanceInput,
): HostPackCompositionConformanceResult {
  const hostApp = createScaffoldApplication({ packs: input.packs });
  const coreApp = createScaffoldApplication();
  const isolatedApps = [coreApp, ...(input.isolatedApps ?? [])];

  expect(Object.isFrozen(hostApp)).toBe(true);
  expect(Object.isFrozen(coreApp)).toBe(true);

  const blocks = input.expected.blocks ?? [];
  const layouts = input.expected.layouts ?? [];
  const surfaces = input.expected.surfaces ?? [];

  for (const block of blocks) {
    expect(hostApp.capabilities.blocks.registry.getByNodeType(block.nodeType)).toBeDefined();
    expect(hostApp.authoring.catalogues.inDocument.getById(block.insertId)).toBeDefined();
    if (block.expectsDocumentTree !== false) {
      expect(hostApp.capabilities.documentTree.blocks.get(block.nodeType)).toBeDefined();
    }

    for (const isolatedApp of isolatedApps) {
      expect(
        isolatedApp.capabilities.blocks.registry.getByNodeType(block.nodeType),
      ).toBeUndefined();
      expect(isolatedApp.authoring.catalogues.inDocument.getById(block.insertId)).toBeUndefined();
    }
  }

  for (const layout of layouts) {
    expect(hostApp.capabilities.layouts.registry.getById(layout.id)).toBeDefined();
    expect(hostApp.authoring.catalogues.inDocument.getById(layout.id)).toBeDefined();
    expect(hostApp.authoring.layouts.views.getById(layout.id)).toBeDefined();
    expect(hostApp.runtime.layouts.views.getById(layout.id)).toBeDefined();
    if (layout.expectsDocumentTree !== false) {
      expect(hostApp.capabilities.documentTree.layouts.get(layout.id)).toBeDefined();
    }

    for (const isolatedApp of isolatedApps) {
      expect(isolatedApp.capabilities.layouts.registry.getById(layout.id)).toBeUndefined();
      expect(isolatedApp.authoring.catalogues.inDocument.getById(layout.id)).toBeUndefined();
      expect(isolatedApp.authoring.layouts.views.getById(layout.id)).toBeUndefined();
      expect(isolatedApp.runtime.layouts.views.getById(layout.id)).toBeUndefined();
    }
  }

  for (const surface of surfaces) {
    const mode = surface.mode ?? "slideshow";
    expect(hostApp.capabilities.surfaces.registry.get(surface.variantId)).toBeDefined();
    expect(hostApp.authoring.surfaces.views.get(surface.variantId)).toBeDefined();
    expect(hostApp.runtime.surfaces.views.get(surface.variantId)).toBeDefined();
    expect(hostApp.authoring.catalogues.inDocument.getById(surface.variantId)).toBeUndefined();

    if (surface.expectsCatalogue !== false) {
      expect(
        hostApp.authoring.catalogues.surfaceCreation
          .forMode(mode)
          .map(({ variantId }) => variantId),
      ).toContain(surface.variantId);
    }
    if (surface.expectsDocumentTree !== false) {
      expect(hostApp.capabilities.documentTree.surfaces.get(surface.variantId)).toBeDefined();
    }

    for (const isolatedApp of isolatedApps) {
      expect(isolatedApp.capabilities.surfaces.registry.get(surface.variantId)).toBeUndefined();
      expect(
        isolatedApp.authoring.catalogues.surfaceCreation
          .forMode(mode)
          .map(({ variantId }) => variantId),
      ).not.toContain(surface.variantId);
      expect(isolatedApp.authoring.surfaces.views.get(surface.variantId)).toBeUndefined();
      expect(isolatedApp.runtime.surfaces.views.get(surface.variantId)).toBeUndefined();
    }
  }

  return { hostApp, coreApp };
}

/**
 * Reusable E1 checked-creation conformance check for dormant Block and Layout factories.
 * Proves checked catalogue creation succeeds with valid stable IDs and attr schemas in hostApp
 * and is refused with `unknown_catalog_item` in coreApp.
 */
export function assertHostExtensionPackCheckedCreationConformance(
  input: HostPackCheckedCreationConformanceInput,
): void {
  const { hostApp, coreApp, expected } = input;
  const hostEnv = createCourseDocumentAuthoringEnvironment({ composition: hostApp.authoring });
  const hostState = getCourseDocumentAuthoringEnvironmentState(hostEnv);
  const coreEnv = createCourseDocumentAuthoringEnvironment({ composition: coreApp.authoring });
  const coreState = getCourseDocumentAuthoringEnvironmentState(coreEnv);

  for (const block of expected.blocks ?? []) {
    const hostChecked = createCatalogNodeChecked({
      catalog: hostApp.authoring.catalogues.inDocument,
      schema: hostState.schema,
      actionId: block.insertId,
    });
    expect(hostChecked.ok).toBe(true);
    if (!hostChecked.ok) {
      throw new Error(
        `Expected host Block "${block.insertId}" checked creation to succeed: ${hostChecked.issue.message}`,
      );
    }
    expect(hostChecked.node.type.name).toBe(block.nodeType);
    expect(EmbeddedNodeIdSchema.safeParse(hostChecked.node.attrs["id"]).success).toBe(true);

    const definition = hostApp.capabilities.blocks.registry.getByNodeType(block.nodeType);
    if (definition?.configuration) {
      const parsedAttr = definition.configuration.schema.safeParse(
        hostChecked.node.attrs[definition.configuration.attr],
      );
      expect(parsedAttr.success).toBe(true);
    }

    const coreChecked = createCatalogNodeChecked({
      catalog: coreApp.authoring.catalogues.inDocument,
      schema: coreState.schema,
      actionId: block.insertId,
    });
    expect(coreChecked).toEqual({
      ok: false,
      issue: {
        code: "unknown_catalog_item",
        message: `Insert action "${block.insertId}" is not in the supplied catalog.`,
      },
    });
  }

  for (const layout of expected.layouts ?? []) {
    const hostChecked = createCatalogNodeChecked({
      catalog: hostApp.authoring.catalogues.inDocument,
      schema: hostState.schema,
      actionId: layout.id,
    });
    expect(hostChecked.ok).toBe(true);
    if (!hostChecked.ok) {
      throw new Error(
        `Expected host Layout "${layout.id}" checked creation to succeed: ${hostChecked.issue.message}`,
      );
    }
    expect(hostChecked.node.type.name).toBe("layout");
    expect(hostChecked.node.attrs["variant"]).toBe(layout.id);
    expect(EmbeddedNodeIdSchema.safeParse(hostChecked.node.attrs["id"]).success).toBe(true);
    expect(hostChecked.node.childCount).toBeGreaterThan(0);
    for (let index = 0; index < hostChecked.node.childCount; index += 1) {
      const section = hostChecked.node.child(index);
      expect(section.type.name).toBe("section");
      expect(EmbeddedNodeIdSchema.safeParse(section.attrs["id"]).success).toBe(true);
    }

    const coreChecked = createCatalogNodeChecked({
      catalog: coreApp.authoring.catalogues.inDocument,
      schema: coreState.schema,
      actionId: layout.id,
    });
    expect(coreChecked).toEqual({
      ok: false,
      issue: {
        code: "unknown_catalog_item",
        message: `Insert action "${layout.id}" is not in the supplied catalog.`,
      },
    });
  }
}

/**
 * Reusable E1 authoring, preservation, and publication conformance suite.
 * Covers composition isolation, checked creation, editor insertion, canonical save,
 * re-establish, learner preparation, missing-pack lossless preservation,
 * structured publication refusal, and full restoration back into the host app.
 */
export function assertHostExtensionPackAuthoringLifecycleConformance(
  input: HostPackAuthoringLifecycleConformanceInput,
): HostPackAuthoringLifecycleConformanceResult {
  const { hostApp, coreApp } = assertHostExtensionPackCompositionConformance({
    packs: input.packs,
    expected: input.expected,
  });
  assertHostExtensionPackCheckedCreationConformance({
    hostApp,
    coreApp,
    expected: input.expected,
  });

  const blocks = input.expected.blocks ?? [];
  const layouts = input.expected.layouts ?? [];
  const surfaces = input.expected.surfaces ?? [];

  const hostEnv = createCourseDocumentAuthoringEnvironment({ composition: hostApp.authoring });
  const hostState = getCourseDocumentAuthoringEnvironmentState(hostEnv);
  const coreEnv = createCourseDocumentAuthoringEnvironment({ composition: coreApp.authoring });
  const coreState = getCourseDocumentAuthoringEnvironmentState(coreEnv);

  const editors: Editor[] = [];
  try {
    const coverSurfaceId = EmbeddedNodeIdSchema.parse(input.coverSurfaceId ?? "hostcovr0001");
    const initialContent = createScaffoldDocumentContent({
      mode: "slideshow",
      surfaceId: coverSurfaceId,
      initialCourseSectionTitle: "Introduction",
    });
    const initialEstablished = establishAuthoringDocument({
      canonicalDocument: initialContent,
      capabilities: hostState.capabilities,
      authoringSchema: hostState.schema,
    });
    if (initialEstablished.status !== "supported") {
      throw new Error(`Expected initial slideshow to establish: ${initialEstablished.status}`);
    }

    const hostEditor = new Editor({
      editable: true,
      extensions: hostState.extensions,
      content: initialEstablished.workingDocument,
    });
    editors.push(hostEditor);

    // Insert a Core slide-content slide after cover for in-document host Blocks and Layouts.
    expect(
      insertSurfaceTemplateAfterSurface(hostEditor, hostApp.capabilities.surfaces.registry, {
        afterSurfaceId: coverSurfaceId,
        variantId: "slide-content",
      }),
    ).toBe(true);

    const contentSlide = findJsonNodeInTree(
      hostEditor.getJSON(),
      (node) => node.type === "surface" && node.attrs?.["variant"] === "slide-content",
    );
    const contentSlideId = EmbeddedNodeIdSchema.parse(contentSlide?.attrs?.["id"]);

    const regionParagraphPos = findFirstParagraphInRegion(hostEditor, contentSlideId);
    hostEditor.commands.setTextSelection(regionParagraphPos);
    hostEditor.commands.insertContent(input.coreText ?? "Core authored text");

    for (const block of blocks) {
      hostEditor.commands.setTextSelection(
        findFirstParagraphEndInRegion(hostEditor, contentSlideId),
      );
      const action = hostApp.authoring.catalogues.inDocument.getById(block.insertId);
      if (!action) {
        throw new Error(`Expected host Block action "${block.insertId}" in inDocument catalogue.`);
      }
      expect(
        insertCatalogItemChecked(
          hostEditor,
          action,
          hostApp.capabilities.blocks.registry,
          hostApp.capabilities.layouts.registry,
          hostApp.capabilities.surfaces.registry,
        ),
      ).toBe(true);
    }

    for (const layout of layouts) {
      hostEditor.commands.setTextSelection(
        findFirstParagraphEndInRegion(hostEditor, contentSlideId),
      );
      const action = hostApp.authoring.catalogues.inDocument.getById(layout.id);
      if (!action) {
        throw new Error(`Expected host Layout action "${layout.id}" in inDocument catalogue.`);
      }
      expect(
        insertCatalogItemChecked(
          hostEditor,
          action,
          hostApp.capabilities.blocks.registry,
          hostApp.capabilities.layouts.registry,
          hostApp.capabilities.surfaces.registry,
        ),
      ).toBe(true);
    }

    let previousSurfaceId: string = contentSlideId;
    for (const surface of surfaces) {
      expect(
        insertSurfaceTemplateAfterSurface(hostEditor, hostApp.capabilities.surfaces.registry, {
          afterSurfaceId: previousSurfaceId,
          variantId: surface.variantId,
        }),
      ).toBe(true);
      expect(
        insertSurfaceTemplateAfterSurface(hostEditor, coreApp.capabilities.surfaces.registry, {
          afterSurfaceId: previousSurfaceId,
          variantId: surface.variantId,
        }),
      ).toBe(false);

      const insertedSurface = findJsonNodeInTree(
        hostEditor.getJSON(),
        (node) => node.type === "surface" && node.attrs?.["variant"] === surface.variantId,
      );
      previousSurfaceId = EmbeddedNodeIdSchema.parse(insertedSurface?.attrs?.["id"]);
    }

    // Canonicalize (save) in hostApp and capture every persisted node + stable ID.
    const savedHostResult = canonicalizeAuthoringDocument({
      workingDocument: hostEditor.getJSON(),
      capabilities: hostState.capabilities,
      authoringSchema: hostState.schema,
    });
    expect(savedHostResult.status).toBe("ready");
    if (savedHostResult.status !== "ready") {
      throw new Error(`Expected host canonicalization to succeed: ${savedHostResult.status}`);
    }
    expect(savedHostResult.unavailableContent).toEqual([]);

    const savedCanonical = savedHostResult.canonicalDocument;
    const savedBlocks = new Map<string, JSONContent>();
    const savedBlockIds = new Map<string, string>();
    const savedLayouts = new Map<string, JSONContent>();
    const savedLayoutIds = new Map<string, string>();
    const savedSurfaces = new Map<string, JSONContent>();
    const savedSurfaceIds = new Map<string, string>();

    for (const block of blocks) {
      const node = findJsonNodeInTree(
        savedCanonical,
        (candidate) => candidate.type === block.nodeType,
      );
      expect(node).toBeDefined();
      if (!node) throw new Error(`Expected saved Block node "${block.nodeType}".`);
      savedBlocks.set(block.nodeType, node);
      savedBlockIds.set(block.nodeType, EmbeddedNodeIdSchema.parse(node.attrs?.["id"]));
    }

    for (const layout of layouts) {
      const node = findJsonNodeInTree(
        savedCanonical,
        (candidate) => candidate.type === "layout" && candidate.attrs?.["variant"] === layout.id,
      );
      expect(node).toBeDefined();
      if (!node) throw new Error(`Expected saved Layout node "${layout.id}".`);
      savedLayouts.set(layout.id, node);
      savedLayoutIds.set(layout.id, EmbeddedNodeIdSchema.parse(node.attrs?.["id"]));
    }

    for (const surface of surfaces) {
      const node = findJsonNodeInTree(
        savedCanonical,
        (candidate) =>
          candidate.type === "surface" && candidate.attrs?.["variant"] === surface.variantId,
      );
      expect(node).toBeDefined();
      if (!node) throw new Error(`Expected saved Surface node "${surface.variantId}".`);
      savedSurfaces.set(surface.variantId, node);
      savedSurfaceIds.set(surface.variantId, EmbeddedNodeIdSchema.parse(node.attrs?.["id"]));
    }

    // Re-establish and prepare learner content in hostApp -> supported with identical stable IDs.
    const reestablishedInHost = establishAuthoringDocument({
      canonicalDocument: savedCanonical,
      capabilities: hostState.capabilities,
      authoringSchema: hostState.schema,
    });
    expect(reestablishedInHost.status).toBe("supported");

    const hostPreparedLearner = prepareLearnerContent(
      ScaffoldDocumentContentSchema.parse(savedCanonical),
      {
        capabilities: hostState.capabilities,
        authoringSchema: hostState.schema,
      },
    );
    expect(hostPreparedLearner.isOk()).toBe(true);
    if (hostPreparedLearner.isErr()) {
      throw new Error(
        `Expected hostApp learner preparation to succeed: ${hostPreparedLearner.error.reason}`,
      );
    }
    const learnerContent = hostPreparedLearner.value.learnerContent as JSONContent;

    for (const [nodeType, stableId] of savedBlockIds) {
      expect(
        findJsonNodeInTree(learnerContent, (node) => node.type === nodeType)?.attrs?.["id"],
      ).toBe(stableId);
    }
    for (const [layoutId, stableId] of savedLayoutIds) {
      expect(
        findJsonNodeInTree(
          learnerContent,
          (node) => node.type === "layout" && node.attrs?.["variant"] === layoutId,
        )?.attrs?.["id"],
      ).toBe(stableId);
    }
    for (const [variantId, stableId] of savedSurfaceIds) {
      expect(
        findJsonNodeInTree(
          learnerContent,
          (node) => node.type === "surface" && node.attrs?.["variant"] === variantId,
        )?.attrs?.["id"],
      ).toBe(stableId);
    }

    const expectedUnavailableRefs = [
      ...[...savedBlockIds.entries()].map(([capabilityId, stableId]) =>
        expect.objectContaining({ kind: "block", capabilityId, stableId }),
      ),
      ...[...savedLayoutIds.entries()].map(([capabilityId, stableId]) =>
        expect.objectContaining({ kind: "layout", capabilityId, stableId }),
      ),
      ...[...savedSurfaceIds.entries()].map(([capabilityId, stableId]) =>
        expect.objectContaining({ kind: "surface", capabilityId, stableId }),
      ),
    ];
    const expectedUnavailableCount = expectedUnavailableRefs.length;

    // Missing-pack app (coreApp): safe establishment, lossless save after edit, and publication refusal.
    const establishedInCore = establishAuthoringDocument({
      canonicalDocument: savedCanonical,
      capabilities: coreState.capabilities,
      authoringSchema: coreState.schema,
    });
    expect(establishedInCore.status).toBe("unavailable");
    if (establishedInCore.status !== "unavailable") {
      throw new Error(`Expected unavailable establishment in coreApp: ${establishedInCore.status}`);
    }
    expect(establishedInCore.unavailableContent).toEqual(
      expect.arrayContaining(expectedUnavailableRefs),
    );
    expect(establishedInCore.unavailableContent).toHaveLength(expectedUnavailableCount);

    const coreEditor = new Editor({
      editable: true,
      extensions: coreState.extensions,
      content: establishedInCore.workingDocument,
    });
    editors.push(coreEditor);

    const coreEditText = input.coreMissingPackEdit ?? " + core edit";
    coreEditor.commands.setTextSelection(findFirstParagraphEndInRegion(coreEditor, contentSlideId));
    coreEditor.commands.insertContent(coreEditText);

    const coreSaved = canonicalizeAuthoringDocument({
      workingDocument: coreEditor.getJSON(),
      capabilities: coreState.capabilities,
      authoringSchema: coreState.schema,
    });
    expect(coreSaved.status).toBe("ready");
    if (coreSaved.status !== "ready") {
      throw new Error(`Expected lossless save in coreApp: ${coreSaved.status}`);
    }
    expect(coreSaved.unavailableContent).toHaveLength(expectedUnavailableCount);
    expect(
      collectJsonNodesInTree(
        coreSaved.canonicalDocument,
        (node) => node.type?.startsWith("unavailable_") === true,
      ),
    ).toEqual([]);

    for (const [nodeType, expectedNode] of savedBlocks) {
      expect(
        findJsonNodeInTree(coreSaved.canonicalDocument, (node) => node.type === nodeType),
      ).toEqual(expectedNode);
    }
    for (const [layoutId, expectedNode] of savedLayouts) {
      expect(
        findJsonNodeInTree(
          coreSaved.canonicalDocument,
          (node) => node.type === "layout" && node.attrs?.["variant"] === layoutId,
        ),
      ).toEqual(expectedNode);
    }
    for (const [variantId, expectedNode] of savedSurfaces) {
      expect(
        findJsonNodeInTree(
          coreSaved.canonicalDocument,
          (node) => node.type === "surface" && node.attrs?.["variant"] === variantId,
        ),
      ).toEqual(expectedNode);
    }

    const corePreparedLearner = prepareLearnerContent(
      ScaffoldDocumentContentSchema.parse(coreSaved.canonicalDocument),
      {
        capabilities: coreState.capabilities,
        authoringSchema: coreState.schema,
      },
    );
    expect(corePreparedLearner.isErr()).toBe(true);
    if (corePreparedLearner.isOk()) {
      throw new Error("Expected coreApp publication preparation to refuse unavailable content.");
    }
    expect(corePreparedLearner.error.reason).toBe("unavailable-content");
    if (corePreparedLearner.error.reason === "unavailable-content") {
      expect(corePreparedLearner.error.unavailableContent).toEqual(
        expect.arrayContaining(expectedUnavailableRefs),
      );
      expect(corePreparedLearner.error.unavailableContent).toHaveLength(expectedUnavailableCount);
    }

    // Re-establishing the coreApp-saved document back in hostApp restores all live items + core edit.
    const restoredInHost = establishAuthoringDocument({
      canonicalDocument: coreSaved.canonicalDocument,
      capabilities: hostState.capabilities,
      authoringSchema: hostState.schema,
    });
    expect(restoredInHost.status).toBe("supported");
    expect(
      findJsonNodeInTree(
        coreSaved.canonicalDocument,
        (node) =>
          node.type === "text" &&
          typeof node.text === "string" &&
          node.text.includes(coreEditText.trim()),
      ),
    ).toBeDefined();

    return {
      hostApp,
      coreApp,
      savedCanonical,
      learnerContent,
      corePreservedCanonical: coreSaved.canonicalDocument,
      savedBlockIds,
      savedLayoutIds,
      savedSurfaceIds,
    };
  } finally {
    for (const editor of editors) editor.destroy();
  }
}

/**
 * Reusable broken-pack rejection check.
 * Verifies invalid host packs fail fast during pack/application construction
 * without mutating or leaking capabilities into a fresh Core application.
 */
export function assertHostExtensionPackRejection(input: HostPackRejectionInput): void {
  expect(() => {
    const packs = input.createPacks();
    createScaffoldApplication({ packs });
  }).toThrow(input.expectedError);

  if (!input.verifyCleanIsolation) return;

  const cleanCoreApp = createScaffoldApplication();
  for (const nodeType of input.verifyCleanIsolation.absentBlockNodeTypes ?? []) {
    expect(cleanCoreApp.capabilities.blocks.registry.getByNodeType(nodeType)).toBeUndefined();
  }
  for (const insertId of input.verifyCleanIsolation.absentBlockInsertIds ?? []) {
    expect(cleanCoreApp.authoring.catalogues.inDocument.getById(insertId)).toBeUndefined();
  }
  for (const layoutId of input.verifyCleanIsolation.absentLayoutIds ?? []) {
    expect(cleanCoreApp.capabilities.layouts.registry.getById(layoutId)).toBeUndefined();
    expect(cleanCoreApp.authoring.layouts.views.getById(layoutId)).toBeUndefined();
    expect(cleanCoreApp.runtime.layouts.views.getById(layoutId)).toBeUndefined();
  }
  for (const variantId of input.verifyCleanIsolation.absentSurfaceVariantIds ?? []) {
    expect(cleanCoreApp.capabilities.surfaces.registry.get(variantId)).toBeUndefined();
    expect(cleanCoreApp.authoring.surfaces.views.get(variantId)).toBeUndefined();
    expect(cleanCoreApp.runtime.surfaces.views.get(variantId)).toBeUndefined();
  }
}

function findJsonNodeInTree(
  root: JSONContent | undefined,
  predicate: (node: JSONContent) => boolean,
): JSONContent | undefined {
  if (!root) return undefined;
  const stack: JSONContent[] = [root];
  while (stack.length > 0) {
    const current = requirePresent(stack.pop());
    if (predicate(current)) return current;
    const children = current.content ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(requirePresent(children[index]));
    }
  }
  return undefined;
}

function collectJsonNodesInTree(
  root: JSONContent | undefined,
  predicate: (node: JSONContent) => boolean,
): JSONContent[] {
  if (!root) return [];
  const matches: JSONContent[] = [];
  const stack: JSONContent[] = [root];
  while (stack.length > 0) {
    const current = requirePresent(stack.pop());
    if (predicate(current)) matches.push(current);
    const children = current.content ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(requirePresent(children[index]));
    }
  }
  return matches;
}

function findFirstParagraphInRegion(editor: Editor, surfaceId: string): number {
  let found: number | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (node.type.name === "surface" && node.attrs["id"] === surfaceId) {
      node.descendants((child, childOffset) => {
        if (found !== null) return false;
        if (child.type.name === "region") {
          child.descendants((descendant, descendantOffset) => {
            if (found !== null) return false;
            if (descendant.type.name === "paragraph") {
              found = pos + 1 + childOffset + 1 + descendantOffset + 1;
              return false;
            }
            return true;
          });
          return false;
        }
        return true;
      });
      return false;
    }
    return true;
  });
  if (found === null) throw new Error(`Expected paragraph inside region of surface ${surfaceId}.`);
  return found;
}

function findFirstParagraphEndInRegion(editor: Editor, surfaceId: string): number {
  const start = findFirstParagraphInRegion(editor, surfaceId);
  const $pos = editor.state.doc.resolve(start);
  return $pos.end();
}

function requirePresent<T>(value: T): NonNullable<T> {
  if (value == null) throw new Error("Expected a fixture value.");
  return value;
}
