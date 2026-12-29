import type { Editor, JSONContent } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { Result, type Result as ResultType } from "better-result";

import { getScaffoldCapabilitiesForEditor } from "@/composition/extensions/scaffold-capabilities-storage";
import { requireLayerMutationAccessForState } from "@/document/authoring/layers/layer-editing-boundaries";
import {
  beginEditorPasteAttempt,
  capturePasteDestinationAnchor,
  checkEditorMutationAvailability,
  isCurrentEditorPasteAttempt,
  isPasteDestinationAnchorStillValid,
} from "@/document/authoring/structural-clipboard/paste-attempt-coordination";
import {
  readStructuralFragmentClipboard,
  type StructuralFragmentCarrierLimits,
  type StructuralFragmentClipboardDataTransfer,
} from "@/document/authoring/structural-clipboard/structural-fragment-carrier";
import {
  collectManagedMediaReferences,
  copyActivityIntoSlotChecked,
  type CopyActivityAssetAvailability,
  type CopyActivityDestination,
  type CopyActivityDiagnostic,
  type CopyActivitySource,
  type CopyActivitySuccess,
  type ManagedMediaReference,
} from "@/document/model/commands/copy-activity";
import { SURFACE_NODE_TYPE } from "@/document/model/nodes/structural-node-types";
import { PAGE_ACTIVITY_SURFACE_VARIANT } from "@/editor/surfaces/model/templates/page-activity";
import type { MediaPort } from "@/host/ports/media";

export interface CopyLocalActivityIntoEditorSyncInput {
  readonly editor: Editor;
  readonly source: CopyActivitySource;
  readonly destination?: CopyActivityDestination;
  readonly assets?: CopyActivityAssetAvailability;
  readonly uiEvent?: "paste" | "copy-activity";
}

export interface CopyLocalActivityIntoEditorInput extends CopyLocalActivityIntoEditorSyncInput {
  readonly mediaPort?: MediaPort | null;
}

export interface PasteActivityFromClipboardIntoEditorInput {
  readonly editor: Editor;
  readonly dataTransfer: StructuralFragmentClipboardDataTransfer;
  readonly carrierLimits: StructuralFragmentCarrierLimits;
  readonly destination?: CopyActivityDestination;
  readonly assets?: CopyActivityAssetAvailability;
}

export interface CopyActivityDiagnosticCopy {
  readonly title: string;
  readonly description: string;
}

/**
 * Synchronously copies a local activity into the destination editor in one
 * checked transaction. Leaves the editor state untouched on any diagnostic.
 */
export function copyLocalActivityIntoEditorSync(
  input: CopyLocalActivityIntoEditorSyncInput,
): ResultType<CopyActivitySuccess<Transaction>, CopyActivityDiagnostic> {
  const { editor, source } = input;
  const availability = checkEditorMutationAvailability(editor);
  if (availability !== "ready") {
    return Result.err(unavailableDestinationEditor(availability));
  }

  // Any synchronous copy/paste supersedes earlier pending async paste attempts.
  beginEditorPasteAttempt(editor);

  const capabilities = getScaffoldCapabilitiesForEditor(editor);
  const destination: CopyActivityDestination = input.destination ?? {
    kind: "selection",
    selection: editor.state.selection,
  };

  const result = copyActivityIntoSlotChecked({
    tr: editor.state.tr,
    source,
    destination,
    capabilities: {
      blocks: capabilities.blocks.registry,
      layouts: capabilities.layouts.registry,
      surfaces: capabilities.surfaces.registry,
    },
    identityRewrites: capabilities.contentIdentity.rewrites,
    layerAccess: requireLayerMutationAccessForState(editor.state),
    ...(input.assets ? { assets: input.assets } : {}),
  });

  if (result.isErr()) return result;

  const tr = result.value.tr
    .setMeta("paste", true)
    .setMeta("uiEvent", input.uiEvent ?? "copy-activity")
    .scrollIntoView();
  editor.view.dispatch(tr);
  return Result.ok(Object.freeze({ ...result.value, tr }));
}

/**
 * Copies a local activity into the destination editor, verifying managed media
 * assets against `mediaPort` when provided before mutating the document.
 */
export async function copyLocalActivityIntoEditor(
  input: CopyLocalActivityIntoEditorInput,
): Promise<ResultType<CopyActivitySuccess<Transaction>, CopyActivityDiagnostic>> {
  const initialAvailability = checkEditorMutationAvailability(input.editor);
  if (initialAvailability !== "ready") {
    return Result.err(unavailableDestinationEditor(initialAvailability));
  }

  const attemptId = beginEditorPasteAttempt(input.editor);
  const anchor = capturePasteDestinationAnchor(input.editor.state);

  let assets = input.assets;
  if (!assets && input.mediaPort) {
    const mediaReferences = extractSourceMediaReferences(input.source);
    if (mediaReferences.length > 0) {
      const availableMediaIds = await resolveAvailableMediaIds(
        mediaReferences.map((ref) => ref.mediaId),
        input.mediaPort,
      );
      const postAvailability = checkEditorMutationAvailability(input.editor);
      if (postAvailability !== "ready") {
        return Result.err(unavailableDestinationEditor(postAvailability));
      }
      if (
        !isCurrentEditorPasteAttempt(input.editor, attemptId) ||
        !isPasteDestinationAnchorStillValid(input.editor.state, anchor)
      ) {
        return Result.err(stalePasteDestination());
      }
      assets = { availableMediaIds };
    }
  }

  return copyLocalActivityIntoEditorSync({
    editor: input.editor,
    source: input.source,
    ...(input.destination ? { destination: input.destination } : {}),
    ...(assets ? { assets } : {}),
    ...(input.uiEvent ? { uiEvent: input.uiEvent } : {}),
  });
}

/**
 * Reads a structural clipboard fragment representing either a `page-activity`
 * Surface or a selected activity block/layout and copies it into the target
 * Flow or Slide slot in one transaction.
 */
export function pasteActivityFromClipboardIntoEditor(
  input: PasteActivityFromClipboardIntoEditorInput,
): ResultType<CopyActivitySuccess<Transaction>, CopyActivityDiagnostic> {
  const availability = checkEditorMutationAvailability(input.editor);
  if (availability !== "ready") {
    return Result.err(unavailableDestinationEditor(availability));
  }

  const carrier = readStructuralFragmentClipboard(input.dataTransfer, input.carrierLimits);
  if (carrier.status === "absent") {
    return Result.err(
      Object.freeze({
        reason: "empty-activity" as const,
        message: "Clipboard does not contain a Scaffold activity.",
      }),
    );
  }
  if (carrier.status === "invalid") {
    return Result.err(
      Object.freeze({
        reason: "invalid-source" as const,
        issues: Object.freeze([
          Object.freeze({
            code: carrier.reason,
            message: `Clipboard activity payload is invalid (${carrier.reason}).`,
            path: Object.freeze([]),
          }),
        ]),
        message: `Clipboard activity payload is invalid (${carrier.reason}).`,
      }),
    );
  }

  const fragment = carrier.fragment;
  let source: CopyActivitySource;
  if (fragment.rootKind === "surface") {
    const attrs = fragment.content["attrs"];
    const variant =
      attrs && typeof attrs === "object" && !Array.isArray(attrs) && "variant" in attrs
        ? attrs.variant
        : undefined;
    if (variant !== PAGE_ACTIVITY_SURFACE_VARIANT) {
      return Result.err(
        Object.freeze({
          reason: "incompatible-slot" as const,
          detail: "schema-insertion-refused" as const,
          message: `Only "${PAGE_ACTIVITY_SURFACE_VARIANT}" Surfaces can be copied into a Flow or Slide slot.`,
        }),
      );
    }
    source = {
      kind: "activity-surface",
      surface: fragment.content as JSONContent,
    };
  } else {
    source = {
      kind: "selected-activity",
      node: fragment.content as JSONContent,
    };
  }

  return copyLocalActivityIntoEditorSync({
    editor: input.editor,
    source,
    ...(input.destination ? { destination: input.destination } : {}),
    ...(input.assets ? { assets: input.assets } : {}),
    uiEvent: "paste",
  });
}

/**
 * Presentation-owner formatter translating typed copy diagnostics into concise
 * author-facing messages without discarding the underlying typed error.
 */
export function presentCopyActivityDiagnostic(
  diagnostic: CopyActivityDiagnostic,
): CopyActivityDiagnosticCopy {
  switch (diagnostic.reason) {
    case "incompatible-fill":
      return Object.freeze({
        title: "Slot cannot hold this activity",
        description:
          diagnostic.rule === "grid-not-allowed-in-cell"
            ? "Grids cannot be pasted directly inside a grid cell. Choose a Flow area or Slide region instead."
            : "This slot can only hold one full-slot activity at a time. Choose an empty slot or paste into a Flow section.",
      });
    case "missing-asset":
      return Object.freeze({
        title: "Missing media asset",
        description:
          diagnostic.missingMediaIds.filter((id) => id.length > 0).length > 0
            ? "One or more managed media files referenced by this activity are unavailable in this destination."
            : "This activity references an incomplete managed media asset.",
      });
    case "dangling-target":
      return Object.freeze({
        title:
          diagnostic.targetKind === "internal-reference"
            ? "Activity has broken references"
            : "Destination slot is unavailable",
        description:
          diagnostic.targetKind === "internal-reference"
            ? "This activity references an answer or feedback option that no longer exists."
            : "The selected destination slot or target could not be found. Select a compatible Flow or Slide slot and try again.",
      });
    case "incompatible-slot":
      return Object.freeze({
        title: "Cannot paste here",
        description:
          "Select a compatible Flow area or Slide region slot before pasting this activity.",
      });
    case "unavailable-content":
      return Object.freeze({
        title: "Activity uses unavailable blocks",
        description:
          "This activity contains block or layout types that are not available in this editor.",
      });
    case "unsupported-core-format":
      return Object.freeze({
        title: "Unsupported activity format",
        description: "This activity uses a document format version that is not supported here.",
      });
    case "invalid-source":
      return Object.freeze({
        title: "Activity could not be copied",
        description: "The selected activity content failed validation.",
      });
    case "empty-activity":
      return Object.freeze({
        title: "Nothing to copy",
        description: "The selected activity does not contain any blocks.",
      });
    case "destination-unavailable":
      return Object.freeze({
        title:
          diagnostic.detail === "editor-readonly"
            ? "Editor is read-only"
            : "Destination editor is unavailable",
        description:
          diagnostic.detail === "editor-readonly"
            ? "Switch to an editable document before pasting an activity here."
            : "The destination editor closed before the activity could be pasted.",
      });
  }
}

function extractSourceMediaReferences(
  source: CopyActivitySource,
): readonly ManagedMediaReference[] {
  if (source.kind === "selected-activity") {
    return collectManagedMediaReferences([source.node]);
  }
  if (source.kind === "selected-nodes") {
    return collectManagedMediaReferences(source.nodes);
  }
  if (source.kind === "activity-surface") {
    return collectManagedMediaReferences(source.surface.content ?? []);
  }
  if (source.document && typeof source.document === "object" && !Array.isArray(source.document)) {
    const doc = source.document as JSONContent;
    const courseDoc = Array.isArray(doc.content) ? doc.content[0] : undefined;
    const surface =
      courseDoc?.type === "courseDocument" && Array.isArray(courseDoc.content)
        ? courseDoc.content[0]
        : undefined;
    if (
      surface?.type === SURFACE_NODE_TYPE &&
      surface.attrs?.["variant"] === PAGE_ACTIVITY_SURFACE_VARIANT &&
      Array.isArray(surface.content)
    ) {
      return collectManagedMediaReferences(surface.content);
    }
    return collectManagedMediaReferences([doc]);
  }
  return [];
}

export function stalePasteDestination() {
  return Object.freeze({
    reason: "dangling-target" as const,
    targetKind: "destination-selection" as const,
    detail: "stale-selection" as const,
    message: "The destination changed while checking media. Paste again.",
  });
}

export function unavailableDestinationEditor(detail: "editor-readonly" | "editor-destroyed") {
  return Object.freeze({
    reason: "destination-unavailable" as const,
    detail,
    message:
      detail === "editor-readonly"
        ? "Cannot copy or paste into a read-only editor."
        : "Cannot copy or paste into a destroyed editor.",
  });
}

export async function resolveAvailableMediaIds(
  mediaIds: readonly string[],
  mediaPort: Pick<MediaPort, "resolve">,
): Promise<ReadonlySet<string>> {
  const uniqueIds = [...new Set(mediaIds.filter((id) => id.trim().length > 0))];
  const available = new Set<string>();
  await Promise.all(
    uniqueIds.map(async (mediaId) => {
      // The host port signals unavailable media by rejecting its promise.
      // A synchronous throw or a malformed success remains a programming error.
      const url = await mediaPort.resolve(mediaId).catch(() => null);
      if (url !== null && url.trim()) available.add(mediaId);
    }),
  );
  return available;
}
