import { Extension, type Editor, type JSONContent } from "@tiptap/core";
import { EmbeddedNodeIdSchema } from "@scaffold/contracts";
import type { Fragment, Node as ProseMirrorNode, ResolvedPos, Slice } from "@tiptap/pm/model";
import { Plugin, type EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

import type { MediaPort } from "@/host/ports/media";
import {
  resolveAvailableMediaIds,
  stalePasteDestination,
  unavailableDestinationEditor,
} from "./activity-copy-commands";
import {
  STRUCTURAL_CLIPBOARD_REVISION_KEY,
  beginEditorPasteAttempt,
  capturePasteDestinationAnchor,
  checkEditorMutationAvailability,
  isCurrentEditorPasteAttempt,
  isPasteDestinationAnchorStillValid,
  type StructuralClipboardRevisionState,
} from "./structural-clipboard/paste-attempt-coordination";
import type { BlockRegistry } from "@/editor/blocks/block-registry";
import type { LayoutRegistry } from "@/editor/arrangements/layout/model/layout-registry";
import type { SurfaceVariantRegistry } from "@/editor/surfaces/model/surface-variant-registry";
import { PAGE_ACTIVITY_SURFACE_VARIANT } from "@/editor/surfaces/model/templates/page-activity";
import { resolveSelectionOwnerBlock } from "@/editor/selection/block-context";
import { isNodeSelection, isTextSelection } from "@/editor/selection/selection-facts";
import {
  replaceRangeWithNodeChecked,
  type CheckedMutationIssue,
} from "@/document/model/commands/checked-transactions";
import {
  commitPreflightedCopyActivity,
  preflightCopyActivityIntoSlot,
  validateCopyActivityAssets,
  type CopyActivityAssetAvailability,
  type CopyActivityDiagnostic,
} from "@/document/model/commands/copy-activity";
import { requireLayerMutationAccessForState } from "@/document/authoring/layers/layer-editing-boundaries";
import {
  cloneJsonWithNewStableIds,
  type ContentIdentityRewriteLookup,
} from "@/document/model/identity/clone-with-new-ids";
import { isUnavailableContentCompatibilityRootType } from "@/document/model/establishment/unavailable-content-compatibility-root";
import {
  decodeStructuralFragment,
  isStructuralFragmentContent,
  serializeStructuralFragment,
  type StructuralFragmentContent,
  type StructuralFragmentRootKind,
} from "./structural-clipboard/structural-fragment-codec";
import {
  readStructuralFragmentClipboard,
  writeStructuralFragmentClipboard,
  type StructuralFragmentCarrierLimits,
} from "./structural-clipboard/structural-fragment-carrier";
import {
  resolveStructuralFragmentPlacement,
  type StructuralFragmentPlacementResult,
} from "./structural-clipboard/structural-fragment-placement";
import {
  validateStructuralFragment,
  type StructuralFragmentCapabilityRegistries,
  type StructuralFragmentValidationResult,
} from "./structural-clipboard/structural-fragment-validation";

export type StructuralClipboardDiagnosticListener = (diagnostic: CopyActivityDiagnostic) => void;

export interface StructuralClipboardMediaBinding {
  readonly port: Pick<MediaPort, "resolve"> | null;
  readonly documentKey: string | null;
}

export interface StructuralClipboardPolicyStorage {
  destinationMedia?: StructuralClipboardMediaBinding;
  documentGeneration: number;
  lastBoundDocumentKey?: string | null;
  lastDiagnostic: CopyActivityDiagnostic | null;
  readonly listeners: Set<StructuralClipboardDiagnosticListener>;
}

export interface StructuralClipboardPolicyOptions {
  readonly blockDefinitions: BlockRegistry;
  readonly identityRewrites: ContentIdentityRewriteLookup;
  readonly carrierLimits: StructuralFragmentCarrierLimits;
  readonly layoutDefinitions: LayoutRegistry;
  readonly surfaceVariants: SurfaceVariantRegistry;
  readonly assets?: CopyActivityAssetAvailability;
  readonly onDiagnostic?: StructuralClipboardDiagnosticListener;
}

export interface StructuralClipboardCopyRequest {
  readonly node: ProseMirrorNode;
  readonly readableText: string;
  readonly rootKind: StructuralFragmentRootKind;
}

declare module "@tiptap/core" {
  interface Storage {
    scaffoldStructuralClipboardPolicy?: StructuralClipboardPolicyStorage;
  }

  interface Commands<ReturnType> {
    scaffoldStructuralClipboard: {
      copyStructuralRoot: (request: StructuralClipboardCopyRequest) => ReturnType;
    };
  }
}

export function getLastStructuralClipboardDiagnostic(
  editor: Editor,
): CopyActivityDiagnostic | null {
  const storage = readStructuralClipboardStorage(editor);
  return storage?.lastDiagnostic ?? null;
}

export function bindClipboardMedia(
  editor: Editor,
  port: Pick<MediaPort, "resolve"> | null,
  options: { readonly documentKey?: string | null } = {},
) {
  const storage = readStructuralClipboardStorage(editor);
  if (!storage) return () => {};
  const documentKey = options.documentKey ?? null;
  if (storage.lastBoundDocumentKey !== undefined && storage.lastBoundDocumentKey !== documentKey) {
    storage.documentGeneration += 1;
    beginEditorPasteAttempt(editor);
  }
  storage.lastBoundDocumentKey = documentKey;
  const binding: StructuralClipboardMediaBinding = { port, documentKey };
  storage.destinationMedia = binding;
  return () => {
    if (storage.destinationMedia === binding) delete storage.destinationMedia;
  };
}

export function subscribeStructuralClipboardDiagnostics(
  editor: Editor,
  listener: StructuralClipboardDiagnosticListener,
): () => void {
  const storage = readStructuralClipboardStorage(editor);
  if (!storage) return () => {};
  storage.listeners.add(listener);
  return () => {
    storage.listeners.delete(listener);
  };
}

function readStructuralClipboardStorage(editor: Editor): StructuralClipboardPolicyStorage | null {
  const storage = editor.storage.scaffoldStructuralClipboardPolicy;
  return storage && typeof storage === "object" ? storage : null;
}

export function createStructuralClipboardPolicy({
  assets,
  blockDefinitions,
  identityRewrites,
  carrierLimits,
  layoutDefinitions,
  onDiagnostic,
  surfaceVariants,
}: StructuralClipboardPolicyOptions) {
  const capabilities: StructuralFragmentCapabilityRegistries = Object.freeze({
    blocks: blockDefinitions,
    layouts: layoutDefinitions,
    surfaces: surfaceVariants,
  });
  const isOwnedStructuralRoot = (node: ProseMirrorNode): boolean => {
    if (isUnavailableContentCompatibilityRootType(node.type.name)) return true;
    if (blockDefinitions.getByNodeType(node.type.name)) return true;

    const variant = node.attrs["variant"];
    if (typeof variant !== "string") return false;
    if (node.type.name === "layout") return layoutDefinitions.getById(variant) !== undefined;
    if (node.type.name === "surface") return surfaceVariants.get(variant) !== undefined;
    return false;
  };

  return Extension.create<Record<string, never>, StructuralClipboardPolicyStorage>({
    name: "scaffoldStructuralClipboardPolicy",
    priority: 10_001,

    addStorage() {
      return {
        documentGeneration: 0,
        lastDiagnostic: null,
        listeners: new Set<StructuralClipboardDiagnosticListener>(),
      };
    },

    addCommands() {
      return {
        copyStructuralRoot:
          (request: StructuralClipboardCopyRequest) =>
          ({ editor, tr }) => {
            tr.setMeta("preventDispatch", true);
            if (editor.isDestroyed || editor.view.isDestroyed) return false;
            const prepared = prepareStructuralClipboardCopy(
              request,
              editor.state.schema,
              capabilities,
              carrierLimits,
            );
            return prepared
              ? copyPreparedStructuralRootDuringUserGesture(editor, prepared, carrierLimits)
              : false;
          },
      };
    },

    addProseMirrorPlugins() {
      const editor = this.editor;
      const storage = this.storage;
      const capturedClipboardEvents = new WeakSet<Event>();
      const handledClipboardEvents = new WeakSet<Event>();

      const reportDiagnostic = (diagnostic: CopyActivityDiagnostic): void => {
        storage.lastDiagnostic = diagnostic;
        onDiagnostic?.(diagnostic);
        for (const listener of [...storage.listeners]) listener(diagnostic);
      };
      const clearDiagnostic = (): void => {
        storage.lastDiagnostic = null;
      };

      const handleCopy = (view: EditorView, event: ClipboardEvent): boolean => {
        if (view.isDestroyed || editor.isDestroyed) return false;
        const root = resolveClipboardCopySource(view.state, blockDefinitions, layoutDefinitions);
        if (root.status === "absent") return false;

        event.preventDefault();
        if (root.status === "blocked") return true;
        const clipboardData = event.clipboardData;
        if (!clipboardData) return true;

        const prepared = prepareStructuralClipboardCopy(
          root,
          view.state.schema,
          capabilities,
          carrierLimits,
        );
        if (prepared) writePreparedStructuralClipboardEvent(event, prepared, carrierLimits);
        return true;
      };

      const handleCut = (view: EditorView, event: ClipboardEvent): boolean => {
        if (view.isDestroyed || editor.isDestroyed) return false;
        const activeRoot = resolveClipboardCopySource(
          view.state,
          blockDefinitions,
          layoutDefinitions,
        );
        if (
          activeRoot.status === "absent" &&
          !containsCompleteStructuralRoot(view.state.selection.content(), isOwnedStructuralRoot)
        ) {
          return false;
        }

        event.preventDefault();
        return true;
      };

      // Capture the browser event synchronously, but hold the checked transaction
      // until the destination host confirms every managed file is available.
      const commitPaste = (
        view: EditorView,
        attemptId: number,
        mediaScopeNodes: readonly JSONContent[],
        mediaIds: readonly string[],
        commitSync: () => void,
        commitAsync: (availableMediaIds: ReadonlySet<string>) => void,
      ) => {
        const binding = storage.destinationMedia;
        if (!binding || assets || mediaIds.length === 0) {
          clearDiagnostic();
          commitSync();
          return;
        }
        const anchor = capturePasteDestinationAnchor(view.state);
        const initialDocGeneration = storage.documentGeneration;
        const verify = async () => {
          const availableMediaIds = binding.port
            ? await resolveAvailableMediaIds(mediaIds, binding.port)
            : new Set<string>();
          if (view.isDestroyed || editor.isDestroyed) return;
          if (!isCurrentEditorPasteAttempt(editor, attemptId)) return;
          if (!storage.destinationMedia || storage.documentGeneration !== initialDocGeneration) {
            return;
          }
          const availability = checkEditorMutationAvailability(editor, view);
          if (availability === "editor-destroyed") return;
          if (availability === "editor-readonly") {
            reportDiagnostic(unavailableDestinationEditor("editor-readonly"));
            return;
          }
          if (!isPasteDestinationAnchorStillValid(view.state, anchor)) {
            reportDiagnostic(stalePasteDestination());
            return;
          }
          const verified = validateCopyActivityAssets(mediaScopeNodes, { availableMediaIds });
          if (verified.isErr()) {
            reportDiagnostic(verified.error);
            return;
          }
          clearDiagnostic();
          commitAsync(availableMediaIds);
        };
        void verify();
      };

      const handlePaste = (view: EditorView, event: ClipboardEvent): boolean => {
        if (view.isDestroyed || editor.isDestroyed) return false;
        const clipboardData = event.clipboardData;
        if (!clipboardData) return false;

        const carrier = readStructuralFragmentClipboard(clipboardData, carrierLimits);
        if (carrier.status === "absent") return false;

        event.preventDefault();
        const attemptId = beginEditorPasteAttempt(editor);
        const availability = checkEditorMutationAvailability(editor, view);
        if (availability === "editor-destroyed") return true;
        if (availability === "editor-readonly") {
          reportDiagnostic(unavailableDestinationEditor("editor-readonly"));
          return true;
        }

        if (carrier.status === "invalid") {
          reportDiagnostic(
            Object.freeze({
              reason: "invalid-source" as const,
              issues: Object.freeze([
                Object.freeze({
                  code: carrier.reason,
                  message: `Clipboard payload is invalid (${carrier.reason}).`,
                  path: Object.freeze([]),
                }),
              ]),
              message: `Clipboard payload is invalid (${carrier.reason}).`,
            }),
          );
          return true;
        }

        if (
          carrier.fragment.rootKind === "surface" &&
          isPageActivitySurfaceContent(carrier.fragment.content)
        ) {
          const slotDestination = resolveStructuralPasteDestination(
            view.state,
            blockDefinitions,
            layoutDefinitions,
          );
          if (!slotDestination) {
            reportDiagnostic(
              Object.freeze({
                reason: "dangling-target" as const,
                targetKind: "destination-selection" as const,
                detail: "invalid-selection" as const,
                message: "Select a compatible Flow or Slide slot before pasting an activity.",
              }),
            );
            return true;
          }

          const surfaceJson = carrier.fragment.content as JSONContent;
          const preflight = preflightCopyActivityIntoSlot({
            doc: view.state.doc,
            source: {
              kind: "activity-surface",
              surface: surfaceJson,
            },
            destination: {
              kind: "selection",
              selection: view.state.selection,
            },
            capabilities,
            layerAccess: requireLayerMutationAccessForState(view.state),
            ...(assets ? { assets } : {}),
          });
          if (preflight.isErr()) {
            reportDiagnostic(preflight.error);
            return true;
          }

          const commitActivityPaste = () => {
            const committed = commitPreflightedCopyActivity({
              tr: view.state.tr,
              preflight: preflight.value,
              capabilities,
              identityRewrites,
              layerAccess: requireLayerMutationAccessForState(view.state),
            });
            if (committed.isErr()) {
              reportDiagnostic(committed.error);
              return;
            }
            view.dispatch(
              committed.value.tr
                .setMeta("paste", true)
                .setMeta("uiEvent", "paste")
                .scrollIntoView(),
            );
          };

          commitPaste(
            view,
            attemptId,
            preflight.value.sourceJsonNodes,
            preflight.value.managedMediaIds,
            commitActivityPaste,
            commitActivityPaste,
          );
          return true;
        }

        const validated = validateStructuralFragment({
          fragment: carrier.fragment,
          schema: view.state.schema,
          capabilities,
        });
        if (validated.status === "refused") {
          reportDiagnostic(translateValidationRefusal(validated));
          return true;
        }

        const assetCheck = validateCopyActivityAssets(
          [validated.value.source as JSONContent],
          assets,
        );
        if (assetCheck.isErr()) {
          reportDiagnostic(assetCheck.error);
          return true;
        }

        const destination =
          carrier.fragment.rootKind === "surface"
            ? resolveSurfacePasteDestination(view.state.selection.$from, view.state.selection.$to)
            : resolveStructuralPasteDestination(view.state, blockDefinitions, layoutDefinitions);
        if (!destination) {
          reportDiagnostic(
            Object.freeze({
              reason: "dangling-target" as const,
              targetKind: "destination-selection" as const,
              detail: "invalid-selection" as const,
              message: "Current selection is not a valid destination for this paste.",
            }),
          );
          return true;
        }

        const layerAccess = requireLayerMutationAccessForState(view.state);
        const layerEditingContext =
          layerAccess.kind === "implicit-authoring" ? layerAccess.context : null;
        const placement = resolveStructuralFragmentPlacement({
          fragment: validated.value,
          doc: view.state.doc,
          destination,
          capabilities,
          ...(layerEditingContext ? { layerEditingContext } : {}),
        });
        if (placement.status === "refused") {
          reportDiagnostic(translatePlacementRefusal(placement, validated.value.node.type.name));
          return true;
        }

        const materializeRepairedNode = (): ProseMirrorNode | null => {
          const repairedJson = cloneJsonWithNewStableIds(validated.value.source, {
            identityRewrites,
          });
          if (!isStructuralFragmentContent(repairedJson)) {
            reportDiagnostic(
              translateValidationRefusal({
                status: "refused",
                reason: "malformed_node",
                path: [],
              }),
            );
            return null;
          }
          const repaired = validateStructuralFragment({
            fragment: {
              ...carrier.fragment,
              content: repairedJson,
            },
            schema: view.state.schema,
            capabilities,
          });
          if (repaired.status === "refused") {
            reportDiagnostic(translateValidationRefusal(repaired));
            return null;
          }
          return repaired.value.node;
        };

        if (placement.placement.kind === "surface") {
          const surfaceDestination = placement.placement.destination;
          const insertSurface = () => {
            const repairedNode = materializeRepairedNode();
            if (!repairedNode) return;
            editor.commands.applyCourseStructureCommand({
              type: "surface.insert",
              surface: repairedNode,
              destination: surfaceDestination,
            });
          };
          commitPaste(
            view,
            attemptId,
            [validated.value.source as JSONContent],
            assetCheck.value,
            insertSurface,
            insertSurface,
          );
          return true;
        }

        const placementRange = placement.placement.range;
        const commitPlacedNode = () => {
          const repairedNode = materializeRepairedNode();
          if (!repairedNode) return;
          const mutation = replaceRangeWithNodeChecked({
            tr: view.state.tr,
            from: placementRange.from,
            to: placementRange.to,
            node: repairedNode,
            layerAccess: requireLayerMutationAccessForState(view.state),
          });
          if (!mutation.ok) {
            reportDiagnostic(translateMutationRefusal(mutation.issue, repairedNode.type.name));
            return;
          }
          view.dispatch(
            mutation.tr.setMeta("paste", true).setMeta("uiEvent", "paste").scrollIntoView(),
          );
        };

        commitPaste(
          view,
          attemptId,
          [validated.value.source as JSONContent],
          assetCheck.value,
          commitPlacedNode,
          commitPlacedNode,
        );
        return true;
      };

      const handleCapturedEvent = (
        view: EditorView,
        event: ClipboardEvent,
        handler: (view: EditorView, event: ClipboardEvent) => boolean,
      ): void => {
        if (view.isDestroyed || editor.isDestroyed) return;
        capturedClipboardEvents.add(event);
        if (!isClipboardEventOwnedByEditor(view, event)) return;
        if (!handler(view, event)) return;

        handledClipboardEvents.add(event);
        // A recognized structural event is complete at this boundary. Prevent
        // ProseMirror's later DOM handler from serializing or inserting a
        // second ordinary clipboard representation after the checked mutation.
        event.stopImmediatePropagation();
      };

      const handleProseMirrorEvent = (
        view: EditorView,
        event: ClipboardEvent,
        handler: (view: EditorView, event: ClipboardEvent) => boolean,
      ): boolean =>
        capturedClipboardEvents.has(event)
          ? handledClipboardEvents.has(event)
          : handler(view, event);

      return [
        new Plugin<StructuralClipboardRevisionState>({
          key: STRUCTURAL_CLIPBOARD_REVISION_KEY,
          state: {
            init: (): StructuralClipboardRevisionState =>
              Object.freeze({ docRevision: 0, selectionRevision: 0 }),
            apply: (tr, value): StructuralClipboardRevisionState => {
              if (!tr.docChanged && !tr.selectionSet) return value;
              return Object.freeze({
                docRevision: value.docRevision + (tr.docChanged ? 1 : 0),
                selectionRevision: value.selectionRevision + (tr.selectionSet ? 1 : 0),
              });
            },
          },
          view(view) {
            const copy = (event: ClipboardEvent) => handleCapturedEvent(view, event, handleCopy);
            const cut = (event: ClipboardEvent) => handleCapturedEvent(view, event, handleCut);
            const paste = (event: ClipboardEvent) => handleCapturedEvent(view, event, handlePaste);

            view.dom.addEventListener("copy", copy, true);
            view.dom.addEventListener("cut", cut, true);
            view.dom.addEventListener("paste", paste, true);

            return {
              destroy() {
                beginEditorPasteAttempt(editor);
                view.dom.removeEventListener("copy", copy, true);
                view.dom.removeEventListener("cut", cut, true);
                view.dom.removeEventListener("paste", paste, true);
              },
            };
          },
          props: {
            handleDOMEvents: {
              copy: (view, event) => handleProseMirrorEvent(view, event, handleCopy),
              cut: (view, event) => handleProseMirrorEvent(view, event, handleCut),
              paste: (view, event) => handleProseMirrorEvent(view, event, handlePaste),
            },
            handlePaste: (_view, _event, slice) =>
              containsCompleteStructuralRoot(slice, isOwnedStructuralRoot),
          },
        }),
      ];
    },
  });
}

function isClipboardEventOwnedByEditor(view: EditorView, event: ClipboardEvent): boolean {
  const target = event.target;
  const element =
    target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  if (!element || !view.dom.contains(element)) return false;
  if (element.closest("input, textarea, select")) return false;

  const editableHost = element.closest('[contenteditable]:not([contenteditable="false"])');
  if (editableHost === view.dom) return true;
  return !view.editable && editableHost === null;
}

type ActiveStructuralClipboardRoot =
  | {
      readonly node: ProseMirrorNode;
      readonly status: "resolved";
    }
  | { readonly status: "blocked" }
  | { readonly status: "absent" };

type ClipboardCopySource =
  | {
      readonly node: ProseMirrorNode;
      readonly readableText: string;
      readonly rootKind: StructuralFragmentRootKind;
      readonly status: "copy";
    }
  | { readonly status: "blocked" }
  | { readonly status: "absent" };

function resolveClipboardCopySource(
  state: EditorState,
  blockDefinitions: BlockRegistry,
  layoutDefinitions: LayoutRegistry,
): ClipboardCopySource {
  if (isNodeSelection(state.selection)) {
    const root = resolveCopyRoot(state.selection.node, blockDefinitions, layoutDefinitions);
    return root.status === "copy" ? { ...root, node: state.selection.node } : root;
  }

  if (!isTextSelection(state.selection) || !state.selection.empty) {
    return { status: "absent" };
  }

  const selectionOwner = resolveSelectionOwnerBlock(state.selection, blockDefinitions);
  if (selectionOwner) {
    const root = resolveCopyRoot(selectionOwner.node, blockDefinitions, layoutDefinitions);
    return root.status === "copy" ? { ...root, node: selectionOwner.node } : { status: "blocked" };
  }

  const activeRoot = resolveMountedStructuralClipboardRoot(
    state.selection.$from,
    blockDefinitions,
    layoutDefinitions,
  );
  if (activeRoot.status !== "resolved") return activeRoot;

  const root = resolveCopyRoot(activeRoot.node, blockDefinitions, layoutDefinitions);
  // A visible Block/Layout owner that no longer resolves to its exact mounted
  // capability is recognized but blocked, so ordinary clipboard serialization
  // cannot leak a stale complete component.
  return root.status === "copy" ? { ...root, node: activeRoot.node } : { status: "blocked" };
}

function resolveStructuralPasteDestination(
  state: EditorState,
  blockDefinitions: BlockRegistry,
  layoutDefinitions: LayoutRegistry,
) {
  if (isNodeSelection(state.selection)) {
    return { kind: "selection" as const, selection: state.selection };
  }

  if (!isTextSelection(state.selection) || !state.selection.empty) return null;

  const activeRoot = resolveMountedStructuralClipboardRoot(
    state.selection.$from,
    blockDefinitions,
    layoutDefinitions,
  );
  if (activeRoot.status === "blocked") return null;
  return { kind: "text-caret" as const, selection: state.selection };
}

function resolveMountedStructuralClipboardRoot(
  $pos: ResolvedPos,
  blockDefinitions: BlockRegistry,
  layoutDefinitions: LayoutRegistry,
): ActiveStructuralClipboardRoot {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth);
    if (isUnavailableContentCompatibilityRootType(node.type.name)) return { status: "blocked" };
    if (blockDefinitions.getByNodeType(node.type.name)) {
      return { node, status: "resolved" };
    }
    if (node.type.name === "layout") {
      return layoutDefinitions.getForNode(node)
        ? { node, status: "resolved" }
        : { status: "blocked" };
    }
    if (node.type.name === "surface") break;
  }

  return { status: "absent" };
}

function resolveSurfacePasteDestination($from: ResolvedPos, $to: ResolvedPos) {
  const fromSurfaceId = findAncestorSurfaceId($from);
  const toSurfaceId = findAncestorSurfaceId($to);
  return fromSurfaceId && fromSurfaceId === toSurfaceId
    ? { kind: "surface" as const, afterSurfaceId: fromSurfaceId }
    : null;
}

function findAncestorSurfaceId($pos: ResolvedPos): string | null {
  for (let depth = $pos.depth; depth >= 0; depth -= 1) {
    const node = $pos.node(depth);
    if (node.type.name !== "surface") continue;
    const id = node.attrs["id"];
    return typeof id === "string" ? id : null;
  }
  return null;
}

function resolveCopyRoot(
  node: ProseMirrorNode,
  blockDefinitions: BlockRegistry,
  layoutDefinitions: LayoutRegistry,
):
  | {
      readonly status: "copy";
      readonly rootKind: StructuralFragmentRootKind;
      readonly readableText: string;
    }
  | { readonly status: "blocked" }
  | { readonly status: "absent" } {
  if (isUnavailableContentCompatibilityRootType(node.type.name) || node.type.name === "surface") {
    return { status: "blocked" };
  }

  const block = blockDefinitions.getByNodeType(node.type.name);
  if (block) {
    return { status: "copy", rootKind: "block", readableText: `Block: ${block.title}` };
  }

  const layout = layoutDefinitions.getForNode(node);
  if (!layout) return { status: "absent" };
  return { status: "copy", rootKind: "layout", readableText: `Layout: ${layout.title}` };
}

interface PreparedStructuralClipboardCopy {
  readonly encodedFragment: string;
  readonly readableText: string;
}

function prepareStructuralClipboardCopy(
  request: StructuralClipboardCopyRequest,
  schema: EditorState["schema"],
  capabilities: StructuralFragmentCapabilityRegistries,
  carrierLimits: StructuralFragmentCarrierLimits,
): PreparedStructuralClipboardCopy | null {
  try {
    const nodeJson: unknown = request.node.toJSON();
    const encodedFragment = serializeStructuralFragment(request.rootKind, nodeJson);
    const decoded = decodeStructuralFragment(encodedFragment, carrierLimits.fragmentDecodeLimits);
    if (decoded.status !== "ok") return null;

    const validation = validateStructuralFragment({
      fragment: decoded.fragment,
      schema,
      capabilities,
    });
    return validation.status === "ok"
      ? Object.freeze({ encodedFragment, readableText: request.readableText })
      : null;
  } catch {
    return null;
  }
}

function writePreparedStructuralClipboardEvent(
  event: ClipboardEvent,
  prepared: PreparedStructuralClipboardCopy,
  carrierLimits: StructuralFragmentCarrierLimits,
): boolean {
  event.preventDefault();
  const clipboardData = event.clipboardData;
  if (!clipboardData) return false;

  try {
    return writeStructuralFragmentClipboard(clipboardData, prepared, carrierLimits).status === "ok";
  } catch {
    // The event remains consumed so a complete structural root cannot leak
    // into ordinary clipboard serialization after a mandatory carrier fails.
    return false;
  }
}

function copyPreparedStructuralRootDuringUserGesture(
  editor: Editor,
  prepared: PreparedStructuralClipboardCopy,
  carrierLimits: StructuralFragmentCarrierLimits,
): boolean {
  const ownerDocument = editor.view.dom.ownerDocument;
  let copied = false;
  const handleCopy = (event: ClipboardEvent) => {
    copied = writePreparedStructuralClipboardEvent(event, prepared, carrierLimits);
    event.stopImmediatePropagation();
  };

  ownerDocument.addEventListener("copy", handleCopy, { capture: true, once: true });
  try {
    editor.view.focus();
    ownerDocument.execCommand("copy");
  } catch {
    return false;
  } finally {
    ownerDocument.removeEventListener("copy", handleCopy, true);
  }
  return copied;
}

function containsCompleteStructuralRoot(
  slice: Slice,
  isOwnedStructuralRoot: (node: ProseMirrorNode) => boolean,
): boolean {
  return fragmentContainsCompleteStructuralRoot(
    slice.content,
    slice.openStart,
    slice.openEnd,
    isOwnedStructuralRoot,
  );
}

function fragmentContainsCompleteStructuralRoot(
  fragment: Fragment,
  openStart: number,
  openEnd: number,
  isOwnedStructuralRoot: (node: ProseMirrorNode) => boolean,
): boolean {
  let found = false;
  const lastIndex = fragment.childCount - 1;

  fragment.forEach((node, _offset, index) => {
    if (found) return;

    const nodeOpenStart = index === 0 ? openStart : 0;
    const nodeOpenEnd = index === lastIndex ? openEnd : 0;
    if (nodeOpenStart === 0 && nodeOpenEnd === 0 && isOwnedStructuralRoot(node)) {
      found = true;
      return;
    }

    if (node.childCount === 0) return;
    found = fragmentContainsCompleteStructuralRoot(
      node.content,
      Math.max(0, nodeOpenStart - 1),
      Math.max(0, nodeOpenEnd - 1),
      isOwnedStructuralRoot,
    );
  });

  return found;
}

function isPageActivitySurfaceContent(content: StructuralFragmentContent): boolean {
  if (content.type !== "surface") return false;
  const attrs = content["attrs"];
  return (
    attrs !== null &&
    typeof attrs === "object" &&
    !Array.isArray(attrs) &&
    "variant" in attrs &&
    attrs.variant === PAGE_ACTIVITY_SURFACE_VARIANT
  );
}

function translateValidationRefusal(
  refusal: Extract<StructuralFragmentValidationResult, { readonly status: "refused" }>,
): CopyActivityDiagnostic {
  if (refusal.reason === "dangling_assessment_reference") {
    return Object.freeze({
      reason: "dangling-target" as const,
      targetKind: "internal-reference" as const,
      nodeType: refusal.nodeType,
      nodeId: refusal.nodeId,
      referencePath: Object.freeze([...refusal.referencePath]),
      message: refusal.message,
    });
  }
  if (
    refusal.reason === "unavailable_block" ||
    refusal.reason === "unavailable_layout" ||
    refusal.reason === "unavailable_surface"
  ) {
    const kind =
      refusal.reason === "unavailable_block"
        ? "block"
        : refusal.reason === "unavailable_layout"
          ? "layout"
          : "surface";
    return Object.freeze({
      reason: "unavailable-content" as const,
      unavailableContent: Object.freeze([
        Object.freeze({
          kind,
          capabilityId: refusal.reason,
          stableId: "",
          path: Object.freeze([...refusal.path]),
        }),
      ]),
      message: `Pasted fragment uses an unavailable ${kind} capability.`,
    });
  }
  return Object.freeze({
    reason: "invalid-source" as const,
    issues: Object.freeze([
      Object.freeze({
        code: refusal.reason,
        message: `Pasted fragment failed validation (${refusal.reason}).`,
        path: Object.freeze([...refusal.path]),
      }),
    ]),
    message: `Pasted fragment failed validation (${refusal.reason}).`,
  });
}

function translatePlacementRefusal(
  refusal: Extract<StructuralFragmentPlacementResult, { readonly status: "refused" }>,
  contentType: string,
): CopyActivityDiagnostic {
  if (refusal.reason === "layer_editing_refused") {
    if (refusal.error.reason === "content-incompatible") {
      return Object.freeze({
        reason: "incompatible-fill" as const,
        rule: refusal.error.rule,
        ownerId: refusal.error.ownerId,
        layerId: refusal.error.layerId,
        contentType: refusal.error.contentType,
        message: `Cannot place "${refusal.error.contentType}" in slot "${refusal.error.ownerId}" (${refusal.error.rule}).`,
      });
    }
    if (refusal.error.reason === "owner-missing") {
      return Object.freeze({
        reason: "dangling-target" as const,
        targetKind: "destination-slot" as const,
        ownerId: refusal.error.requestedOwnerId,
        actualNodeType: null,
        message: `Destination slot "${refusal.error.requestedOwnerId}" does not exist.`,
      });
    }
    if (refusal.error.reason === "layer-missing") {
      return Object.freeze({
        reason: "dangling-target" as const,
        targetKind: "destination-layer" as const,
        ownerId: "",
        layerId: refusal.error.requestedLayerId,
        detail: "layer-missing" as const,
        message: `Destination Layer "${refusal.error.requestedLayerId}" does not exist.`,
      });
    }
    if (refusal.error.reason === "inactive-layer-target") {
      return Object.freeze({
        reason: "incompatible-slot" as const,
        detail: "inactive-layer-target" as const,
        message: `Layer "${refusal.error.targetLayerId}" is inactive.`,
      });
    }
    return Object.freeze({
      reason: "incompatible-slot" as const,
      detail: "protected-layer-structure" as const,
      message: `Layer editing refused (${refusal.error.reason}).`,
    });
  }

  switch (refusal.reason) {
    case "bounded_container_insertion_refused":
      return Object.freeze({
        reason: "incompatible-fill" as const,
        rule: "bounded-container-occupied" as const,
        ownerId: null,
        layerId: null,
        contentType,
        message: "Destination slot already contains an exclusive fill occupant.",
      });
    case "stale_destination_selection":
      return Object.freeze({
        reason: "dangling-target" as const,
        targetKind: "destination-selection" as const,
        detail: "stale-selection" as const,
        message: "Destination selection belongs to a stale document snapshot.",
      });
    case "invalid_destination_selection":
    case "invalid_destination_identity":
    case "invalid_surface_destination":
      return Object.freeze({
        reason: "dangling-target" as const,
        targetKind: "destination-selection" as const,
        detail: "invalid-selection" as const,
        message: `Destination selection is invalid (${refusal.reason}).`,
      });
    case "unavailable_destination":
      return Object.freeze({
        reason: "dangling-target" as const,
        targetKind: "destination-selection" as const,
        detail: "unavailable-destination" as const,
        message: "Destination target is unavailable in this editor.",
      });
    case "surface_root_insertion_refused":
      return Object.freeze({
        reason: "incompatible-slot" as const,
        detail: "surface-root-insertion-refused" as const,
        message: "Destination Surface does not allow direct root insertion.",
      });
    case "destination_kind_mismatch":
    case "source_schema_mismatch":
    case "schema_insertion_refused":
    case "incompatible_surface_mode":
    case "incompatible_surface_variant":
      return Object.freeze({
        reason: "incompatible-slot" as const,
        detail: "schema-insertion-refused" as const,
        message: `Destination slot refused paste (${refusal.reason}).`,
      });
  }
}

function translateMutationRefusal(
  issue: CheckedMutationIssue,
  contentType: string,
): CopyActivityDiagnostic {
  if (issue.kind === "layer") {
    if (issue.code === "layer_editing_refused" && issue.error.reason === "content-incompatible") {
      return Object.freeze({
        reason: "incompatible-fill" as const,
        rule: issue.error.rule,
        ownerId: issue.error.ownerId,
        layerId: issue.error.layerId,
        contentType: issue.error.contentType,
        message: issue.message,
      });
    }
    if (
      issue.code === "layer_context_refused" &&
      issue.diagnostic.reason === "layer-content-incompatible" &&
      (issue.diagnostic.rule === "fill-occupant-must-be-exclusive" ||
        issue.diagnostic.rule === "grid-not-allowed-in-cell")
    ) {
      return Object.freeze({
        reason: "incompatible-fill" as const,
        rule: issue.diagnostic.rule,
        ownerId:
          issue.diagnostic.ownerId &&
          EmbeddedNodeIdSchema.safeParse(issue.diagnostic.ownerId).success
            ? EmbeddedNodeIdSchema.parse(issue.diagnostic.ownerId)
            : null,
        layerId:
          issue.diagnostic.layerId &&
          EmbeddedNodeIdSchema.safeParse(issue.diagnostic.layerId).success
            ? EmbeddedNodeIdSchema.parse(issue.diagnostic.layerId)
            : null,
        contentType: issue.diagnostic.contentType,
        message: issue.message,
      });
    }
    return Object.freeze({
      reason: "incompatible-slot" as const,
      detail: "protected-layer-structure" as const,
      message: issue.message,
    });
  }
  return Object.freeze({
    reason: "incompatible-slot" as const,
    detail: "schema-insertion-refused" as const,
    message: `Cannot paste "${contentType}": ${issue.message}`,
  });
}
