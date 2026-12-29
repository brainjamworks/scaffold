import {
  PresentationConfigurationV1Schema,
  type EmbeddedNodeId,
  type SurfacePresentationTimelineV1,
} from "@scaffold/contracts";
import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";

import type { LayerNodeViewProjection } from "@/editor/layers/layer-node-view";
import { createEmptyPresentationTimeline } from "@/presentation/model/presentation-configuration";
import { blocksPresentationSurface } from "@/presentation/model/presentation-compilation-diagnostic";
import { compilePresentationLayerTracks } from "@/presentation/model/presentation-layer-track";
import {
  createControlBindingRegistry,
  createControlBindingRegistryStorageExtension,
  createControlCapabilityCatalogue,
  createControlCapabilityCatalogueStorageExtension,
  type ControlBindingRegistry,
  type ControlBindingRegistryPort,
  type ControlCapabilityCatalogue,
} from "@/document/control-binding";
import {
  projectCourseStructure,
  type ProjectedCourseStructure,
} from "@/document/model/course-structure";
import {
  buildDocumentTree,
  type DocumentTreeDefinitionLookup,
  type DocumentTreeSnapshot,
} from "@/document/model/document-tree";
import {
  createSemanticTargetInteractionEnvironment,
  createSemanticTargetInteractionEnvironmentStorageExtension,
  type SemanticTargetInteractionEnvironment,
  type SemanticTargetInteractionEnvironmentOwner,
} from "@/document/semantic-target-interaction";
import { setRuntimeVisibleSurfaceId } from "@/runtime/renderer/runtime-surface-visibility";
import {
  createPresentationLayerRuntime,
  type PresentationLayerRuntime,
} from "@/runtime/presentation/presentation-layer-runtime";

const runtimeSemanticDocumentPluginKey = new PluginKey<RuntimeSemanticDocumentController>(
  "runtimeSemanticDocument",
);

/** Ordinary runtime projection: initial choice only, with no clock or scheduled switching. */
export const runtimeInitialLayerNodeViewProjection: LayerNodeViewProjection = Object.freeze({
  ownerId(editor: Editor, layerId: EmbeddedNodeId): EmbeddedNodeId {
    const ownerId =
      getRuntimeSemanticDocumentSourceForEditor(editor).semantics.parentById.get(layerId);
    if (!ownerId) throw new Error(`Runtime Layer "${layerId}" has no logical owner.`);
    return ownerId;
  },
  isActive(editor: Editor, layerId: EmbeddedNodeId): boolean {
    const controller = requireRuntimeSemanticDocumentController(editor);
    const { semantics } = controller.getSnapshotSource();
    const ownerId = semantics.parentById.get(layerId);
    if (!ownerId) throw new Error(`Runtime Layer "${layerId}" has no logical owner.`);
    const ownerLocation = semantics.locationById.get(ownerId);
    if (!ownerLocation?.surfaceId) {
      throw new Error(`Runtime Layer owner "${ownerId}" has no Surface ownership.`);
    }

    return resolveRuntimeSelectedLayerId(editor, ownerLocation.surfaceId, ownerId) === layerId;
  },
  subscribe(editor: Editor, listener: () => void): () => void {
    editor.on("transaction", listener);
    const unsubscribePresentation =
      requireRuntimeSemanticDocumentController(editor).presentationLayers.subscribe(listener);
    return () => {
      editor.off("transaction", listener);
      unsubscribePresentation();
    };
  },
});

function resolveRuntimeSelectedLayerId(
  editor: Editor,
  surfaceId: EmbeddedNodeId,
  ownerId: EmbeddedNodeId,
): EmbeddedNodeId | undefined {
  const controller = requireRuntimeSemanticDocumentController(editor);
  const projectedLayerId = controller.presentationLayers.getSelectedLayerId(surfaceId, ownerId);
  return projectedLayerId ?? controller.getInitialLayerId(surfaceId, ownerId);
}

type CachedPresentationConfiguration =
  | { readonly kind: "empty" }
  | {
      readonly kind: "parsed";
      readonly timelineBySurfaceId: ReadonlyMap<
        EmbeddedNodeId,
        SurfacePresentationTimelineV1 | null
      >;
    };

export interface RuntimeSemanticDocumentSource {
  readonly semantics: DocumentTreeSnapshot;
  readonly courseStructure: ProjectedCourseStructure;
}

class RuntimeSemanticDocumentController {
  readonly controlBindings: ControlBindingRegistryPort;
  readonly environment: SemanticTargetInteractionEnvironment;
  readonly presentationLayers: PresentationLayerRuntime;
  readonly #controlBindingRegistry: ControlBindingRegistry;
  #controlCapabilityCatalogue: ControlCapabilityCatalogue | null = null;
  #controlCapabilityCatalogueSnapshot: DocumentTreeSnapshot | null = null;
  readonly #environmentOwner: SemanticTargetInteractionEnvironmentOwner;
  readonly #definitions: DocumentTreeDefinitionLookup;
  #revision = 0;
  #snapshot: RuntimeSemanticDocumentSource | null = null;
  #cachedPresentationConfiguration: CachedPresentationConfiguration | undefined = undefined;
  readonly #initialLayerIdsBySurfaceId = new Map<
    EmbeddedNodeId,
    ReadonlyMap<EmbeddedNodeId, EmbeddedNodeId> | null
  >();
  #state: EditorState;

  constructor({
    definitions,
    editor,
    state,
  }: {
    readonly definitions: DocumentTreeDefinitionLookup;
    readonly editor: Editor;
    readonly state: EditorState;
  }) {
    this.#definitions = definitions;
    this.#state = state;
    this.#controlBindingRegistry = createControlBindingRegistry({
      requireOwnerControlDefinition: (ownerId) =>
        this.getControlCapabilityCatalogue().requireOwnerControlDefinition(ownerId),
      requireOwnedTargetCapabilities: (ownerId, targetId) =>
        this.getControlCapabilityCatalogue().requireOwnedTargetCapabilities(ownerId, targetId),
    });
    this.controlBindings = Object.freeze({
      register: (binding) => this.#controlBindingRegistry.register(binding),
      get: (ownerId) => this.#controlBindingRegistry.get(ownerId),
      notifyWhenOwnersMounted: (ownerIds, listener) =>
        this.#controlBindingRegistry.notifyWhenOwnersMounted(ownerIds, listener),
    });
    this.#environmentOwner = createSemanticTargetInteractionEnvironment({
      getSemantics: () => this.#getSnapshot().semantics,
      getCourseStructure: () => this.#getSnapshot().courseStructure,
      surfacePresentation: {
        presentSurface: async (surfaceId, signal) => {
          if (signal.aborted) return;
          setRuntimeVisibleSurfaceId(editor, surfaceId);
        },
      },
    });
    this.environment = this.#environmentOwner.environment;
    this.presentationLayers = createPresentationLayerRuntime({
      activationRegistry: this.environment.registry,
      getSemantics: () => this.#getSnapshot().semantics,
      getInitialLayerId: (surfaceId, ownerId) => this.getInitialLayerId(surfaceId, ownerId),
    });
  }

  readonly getControlCapabilityCatalogue = (): ControlCapabilityCatalogue => {
    const snapshot = this.#getSnapshot().semantics;
    if (this.#controlCapabilityCatalogueSnapshot !== snapshot) {
      this.#controlCapabilityCatalogue = createControlCapabilityCatalogue({
        snapshot,
        definitions: this.#definitions,
      });
      this.#controlCapabilityCatalogueSnapshot = snapshot;
    }
    if (!this.#controlCapabilityCatalogue) {
      throw new Error("Runtime Control Capability Catalogue was not created");
    }
    return this.#controlCapabilityCatalogue;
  };

  readonly getSnapshotSource = (): RuntimeSemanticDocumentSource => this.#getSnapshot();

  readonly getInitialLayerId = (
    surfaceId: EmbeddedNodeId,
    ownerId: EmbeddedNodeId,
  ): EmbeddedNodeId | undefined => {
    let initialLayerByOwnerId = this.#initialLayerIdsBySurfaceId.get(surfaceId);
    if (initialLayerByOwnerId === undefined) {
      const timeline = this.#readInitialProjectionTimeline(surfaceId);
      if (!timeline) {
        initialLayerByOwnerId = null;
      } else {
        const compiled = compilePresentationLayerTracks(timeline, this.#getSnapshot().semantics);
        initialLayerByOwnerId = compiled.diagnostics.some(blocksPresentationSurface)
          ? null
          : new Map(compiled.tracks.map((track) => [track.ownerId, track.initialLayerId] as const));
      }
      this.#initialLayerIdsBySurfaceId.set(surfaceId, initialLayerByOwnerId);
    }
    return initialLayerByOwnerId?.get(ownerId);
  };

  applyTransaction(transaction: Transaction, state: EditorState): void {
    if (!transaction.docChanged) return;
    this.#state = state;
    this.#revision += 1;
    this.#snapshot = null;
    this.#cachedPresentationConfiguration = undefined;
    this.#initialLayerIdsBySurfaceId.clear();
    this.presentationLayers.reconcileSemanticOwners();
  }

  destroy(): void {
    this.#controlBindingRegistry.dispose();
    this.presentationLayers.dispose();
    this.#environmentOwner.dispose();
    this.#cachedPresentationConfiguration = undefined;
    this.#initialLayerIdsBySurfaceId.clear();
  }

  #getSnapshot(): RuntimeSemanticDocumentSource {
    this.#snapshot ??= projectRuntimeSemanticSnapshot(
      this.#state,
      this.#definitions,
      this.#revision,
    );
    return this.#snapshot;
  }

  #readInitialProjectionTimeline(surfaceId: EmbeddedNodeId): SurfacePresentationTimelineV1 | null {
    if (this.#cachedPresentationConfiguration === undefined) {
      const courseDocument = this.#state.doc.firstChild;
      if (courseDocument?.type.name !== "courseDocument") {
        throw new Error("Runtime initial Layer projection requires a Course Document root.");
      }
      const source = courseDocument.attrs["presentation"];
      if (source === null || source === undefined) {
        this.#cachedPresentationConfiguration = { kind: "empty" };
      } else {
        const parsed = PresentationConfigurationV1Schema.safeParse(source);
        if (!parsed.success) {
          throw new Error(
            "Runtime initial Layer projection received invalid Presentation configuration.",
          );
        }
        const timelineBySurfaceId = new Map<EmbeddedNodeId, SurfacePresentationTimelineV1 | null>();
        for (const surface of parsed.data.surfaces) {
          timelineBySurfaceId.set(
            surface.surfaceId,
            timelineBySurfaceId.has(surface.surfaceId) ? null : surface,
          );
        }
        this.#cachedPresentationConfiguration = { kind: "parsed", timelineBySurfaceId };
      }
    }

    if (this.#cachedPresentationConfiguration.kind === "empty") {
      return createEmptyPresentationTimeline(surfaceId);
    }
    return this.#cachedPresentationConfiguration.timelineBySurfaceId.get(surfaceId) ?? null;
  }
}

export function createRuntimeSemanticDocumentExtension(definitions: DocumentTreeDefinitionLookup) {
  return Extension.create({
    name: "runtimeSemanticDocument",

    addExtensions() {
      return [
        createControlCapabilityCatalogueStorageExtension({
          getCatalogue: (editor) =>
            requireRuntimeSemanticDocumentController(editor).getControlCapabilityCatalogue(),
        }),
        createControlBindingRegistryStorageExtension({
          getRegistry: (editor) => requireRuntimeSemanticDocumentController(editor).controlBindings,
        }),
        createSemanticTargetInteractionEnvironmentStorageExtension({
          getEnvironment: (editor) => requireRuntimeSemanticDocumentController(editor).environment,
        }),
      ];
    },

    onDestroy() {
      runtimeSemanticDocumentPluginKey.getState(this.editor.state)?.destroy();
    },

    addProseMirrorPlugins() {
      const editor = this.editor;
      return [
        new Plugin<RuntimeSemanticDocumentController>({
          key: runtimeSemanticDocumentPluginKey,
          state: {
            init: (_configuration, state) =>
              new RuntimeSemanticDocumentController({ definitions, editor, state }),
            apply: (transaction, controller, _oldState, newState) => {
              controller.applyTransaction(transaction, newState);
              return controller;
            },
          },
        }),
      ];
    },
  });
}

function requireRuntimeSemanticDocumentController(
  editor: Editor,
): RuntimeSemanticDocumentController {
  const controller = runtimeSemanticDocumentPluginKey.getState(editor.state);
  if (!controller) {
    throw new Error("Runtime Semantic Document extension is not installed for this editor");
  }
  return controller;
}

export function getRuntimeSemanticDocumentSourceForEditor(
  editor: Editor,
): RuntimeSemanticDocumentSource {
  return requireRuntimeSemanticDocumentController(editor).getSnapshotSource();
}

export function tryGetRuntimeSemanticDocumentSourceForState(
  state: EditorState,
): RuntimeSemanticDocumentSource | null {
  return runtimeSemanticDocumentPluginKey.getState(state)?.getSnapshotSource() ?? null;
}

export function tryGetRuntimeSemanticDocumentSourceForEditor(
  editor: Editor,
): RuntimeSemanticDocumentSource | null {
  if (editor.isDestroyed) return null;
  return tryGetRuntimeSemanticDocumentSourceForState(editor.state);
}

export function getPresentationLayerRuntimeForEditor(editor: Editor): PresentationLayerRuntime {
  return requireRuntimeSemanticDocumentController(editor).presentationLayers;
}

function projectRuntimeSemanticSnapshot(
  state: EditorState,
  definitions: DocumentTreeDefinitionLookup,
  revision: number,
): RuntimeSemanticDocumentSource {
  const courseStructure = projectCourseStructure(state.doc.toJSON());
  if (!courseStructure) {
    throw new Error("Cannot project runtime semantics from invalid Course Structure");
  }
  return Object.freeze({
    semantics: buildDocumentTree({
      doc: state.doc,
      courseStructure,
      definitions,
      revision,
    }),
    courseStructure,
  });
}
