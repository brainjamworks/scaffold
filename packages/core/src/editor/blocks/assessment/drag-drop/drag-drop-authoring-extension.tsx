import { ArrowsClockwiseIcon as ArrowsClockwise, PlusIcon as Plus } from "@phosphor-icons/react";
import { Extension } from "@tiptap/core";
import { z } from "zod";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditorState,
  type NodeViewProps,
} from "@tiptap/react";
import {
  Component,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { getScaffoldCapabilitiesForEditor } from "@/composition/extensions/scaffold-capabilities-storage";
import { resolveActiveBoundedPlacement } from "@/editor/bounded-containers/model/bounded-container-placement";
import { iconMd } from "@/ui/tokens/icon-sizes";
import type { FilePickerResult } from "@/editor/media/authoring/picker/LazyFilePickerModal";
import { FilePickerModal } from "@/editor/media/authoring/picker/LazyFilePickerModal";
import { createEmbeddedDataId } from "@/document/model/identity/stable-ids";
import { AssessmentProblemContent } from "@/editor/blocks/assessment/shared/chrome/AssessmentProblemContent";
import { createBlockAuthoringNodeView } from "@/editor/frame/authoring/create-block-authoring-node-view";
import { useAuthoringNodeTarget } from "@/editor/prosemirror/authoring-target";
import { safeGetPos } from "@/editor/prosemirror/position/node-view-position";
import { useMediaPort } from "@/host/providers/ScaffoldServicesProvider";
import {
  DragDropCanvasDataSchema,
  DragDropPrivateAssessmentSchema,
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  type DragDropCanvasData,
  type ImageBlockAttrs,
  type MarkerVisual,
} from "@scaffold/contracts";
import type { MediaPort } from "@/host/ports/media";
import { setTextSelectionNearInTransaction } from "@/editor/selection/selection-transactions";
import type { CheckedMutationIssue } from "@/document/model/commands/checked-transactions";

import {
  createDragDropMarkerChecked,
  deleteDragDropMarkerChecked,
  reorderDragDropMarkersChecked,
  setDragDropBackgroundChecked,
  setDragDropCorrectPlacementChecked,
  setDragDropDefaultMarkerVisualChecked,
  updateDragDropMarkerChecked,
  type DragDropAuthoringIssue,
} from "./drag-drop-authoring-commands";
import { DragDropAuthoringCanvas } from "./drag-drop-canvas-authoring";
import {
  createDragDropCanvasNode,
  defaultDragDropCanvasData,
} from "@/editor/assessment/drag-drop/drag-drop-canvas-shared";
import { dragDropBlockDefinition, dragDropConfiguration } from "./drag-drop-definition";
import { DragDropAuthoringWorkspace } from "./DragDropAuthoringWorkspace";
import { createDragDropNode } from "./node";
import { isDragDropOwnerNodeType } from "@/editor/assessment/drag-drop/node-codecs";

export { dragDropConfiguration };

function DragDropAuthoringView(props: NodeViewProps) {
  return (
    <AssessmentProblemContent editable blockClass="sc-course-drag-drop" nodeViewProps={props} />
  );
}

export class DragDropCanvasErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error | null } {
    return { error };
  }

  private readonly handleRetry = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    if (this.state.error !== null) {
      return (
        <p role="alert" contentEditable={false} data-drag-drop-canvas-error="">
          This block hit an error.{" "}
          <button type="button" onClick={this.handleRetry}>
            Retry
          </button>
        </p>
      );
    }
    return this.props.children;
  }
}

function DragDropCanvasAuthoringViewWithBoundary(props: NodeViewProps): ReactNode {
  return (
    <DragDropCanvasErrorBoundary>
      <DragDropCanvasAuthoringView {...props} />
    </DragDropCanvasErrorBoundary>
  );
}

function DragDropCanvasAuthoringView(props: NodeViewProps) {
  const mediaPort = useMediaPort();
  const canvasPos = safeGetPos(props.getPos);
  const owner =
    typeof canvasPos === "number" ? findOwner(props.editor.state.doc.resolve(canvasPos)) : null;
  const ownerId = typeof owner?.node.attrs["id"] === "string" ? owner.node.attrs["id"] : null;
  const target = useAuthoringNodeTarget(
    props.editor,
    ownerId && owner ? { id: ownerId, nodeType: owner.node.type.name } : null,
  );
  const rawData = props.node.attrs["data"];
  const rawAssessment = owner?.node.attrs["assessment"];
  // Node views can render transiently before positions/attrs settle (fresh insert, node
  // replacement): fall back to pristine defaults instead of white-screening. Genuinely
  // malformed attrs still throw via schema parse below.
  const data = useMemo(
    () => DragDropCanvasDataSchema.parse(rawData ?? defaultDragDropCanvasData()),
    [rawData],
  );
  const assessment = useMemo(
    () => DragDropPrivateAssessmentSchema.parse(rawAssessment ?? {}),
    [rawAssessment],
  );

  const [pickerKind, setPickerKind] = useState<"background" | "custom" | null>(null);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [reload, setReload] = useState(0);
  const customApply = useRef<((visual: Extract<MarkerVisual, { kind: "custom" }>) => void) | null>(
    null,
  );

  const backgroundRequest = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    return () => {
      backgroundRequest.current = null;
      customApply.current = null;
    };
  }, [target, mediaPort]);

  const [authoringIssue, setAuthoringIssue] = useState<DragDropAuthoringFeedback | null>(null);
  const customMediaKey = useMemo(() => JSON.stringify(managedCustomIconIds(data).sort()), [data]);
  const imageMode = data.image?.mode ?? null;
  const imageReference =
    data.image?.mode === "external"
      ? data.image.src
      : data.image?.mode === "managed"
        ? data.image.mediaId
        : null;

  const managedReference = imageMode === "managed" ? imageReference : null;
  const managedRequest = useMemo(
    () => ({ reference: managedReference, mediaPort, reload }),
    [managedReference, mediaPort, reload],
  );
  const [resolvedImage, setResolvedImage] = useState<{
    request: typeof managedRequest;
    result: DragDropBackgroundSource;
  } | null>(null);
  const currentImage = resolvedImage?.request === managedRequest ? resolvedImage.result : null;
  const imageSrc =
    imageMode === "external"
      ? imageReference
      : currentImage?.kind === "resolved"
        ? currentImage.src
        : null;
  const mediaError = currentImage?.kind === "resolve-failed";
  useEffect(() => {
    const { reference, mediaPort } = managedRequest;
    if (!reference || !mediaPort) return;
    let current = true;
    void resolveDragDropBackgroundSource(reference, mediaPort).then((result) => {
      if (current) setResolvedImage({ request: managedRequest, result });
    });
    return () => {
      current = false;
    };
  }, [managedRequest]);

  const iconRequest = useMemo(
    () => ({ customMediaIds: z.array(z.string()).parse(JSON.parse(customMediaKey)), mediaPort }),
    [customMediaKey, mediaPort],
  );
  const [resolvedIcons, setResolvedIcons] = useState<{
    request: typeof iconRequest;
    result: DragDropIconResolution;
  } | null>(null);
  const [pickedIcons, setPickedIcons] = useState<{
    port: typeof mediaPort;
    sources: Record<string, string>;
  } | null>(null);
  const customSources =
    resolvedIcons?.request === iconRequest ? resolvedIcons.result.sources : null;
  useEffect(() => {
    if (iconRequest.customMediaIds.length === 0) return;
    let current = true;
    void resolveDragDropCustomIconSources(iconRequest.customMediaIds, iconRequest.mediaPort).then(
      (result) => {
        if (current) setResolvedIcons({ request: iconRequest, result });
      },
    );
    return () => {
      current = false;
    };
  }, [iconRequest]);

  const transact = (mutation: Parameters<NonNullable<typeof target>["transact"]>[0]) => {
    if (!target) {
      setAuthoringIssue({
        issue: { code: "drag_drop_authoring_unavailable", ownerId },
        message: "This Drag and Drop question is no longer available for editing.",
      });
      return null;
    }
    const result = target.transact((tr, resolved) => {
      const outcome = mutation(tr, resolved);
      if (outcome.ok) {
        // Keep the editor selection parked at this block. Post-transaction
        // focus otherwise scrolls the editor to a stale selection (often
        // the document tail), yanking the author away from the canvas.
        if (!setTextSelectionNearInTransaction(outcome.tr, resolved.pos)) {
          throw new Error("Failed to preserve the Drag and Drop authoring selection.");
        }
      }
      return outcome;
    });
    if (!result.ok) {
      setAuthoringIssue(expectedAuthoringIssue(result.issue));
      return null;
    }
    setAuthoringIssue(null);
    return result;
  };

  const applyBackground = async (result: FilePickerResult) => {
    const picked = managedPick(result);
    if (!picked) return;
    const request = Symbol();
    backgroundRequest.current = request;
    let dimensions: { width: number; height: number };
    try {
      dimensions = await decodeImage(picked.url);
    } catch (cause) {
      if (backgroundRequest.current !== request) return;
      backgroundRequest.current = null;
      setAuthoringIssue({
        issue: { code: "drag_drop_background_decode_failed", cause },
        message: "The selected background image could not be read. Choose another image.",
      });
      return;
    }
    if (backgroundRequest.current !== request) return;
    backgroundRequest.current = null;
    transact((tr, resolved) =>
      setDragDropBackgroundChecked({
        tr,
        target: resolved,
        resolution: {
          kind: "resolved",
          image: picked.image,
          width: dimensions.width,
          height: dimensions.height,
        },
      }),
    );
  };

  const boundedFillActive = useEditorState({
    editor: props.editor,
    selector: ({ editor }) => isDragDropBoundedFillActive(editor, canvasPos),
  });
  const isFullSlide = owner?.node.type.name === "surface_drag_drop_question";
  const presentation = isFullSlide ? "full-slide" : boundedFillActive ? "bounded" : "compact";

  const canvasCallbacks = {
    onRequestBackground: () => setPickerKind("background"),
    onRetryBackground: () => setReload((value) => value + 1),
    onCreateMarker: (
      draft: Readonly<{ label: string; visualOverride: MarkerVisual | null }>,
      geometry: Parameters<typeof createDragDropMarkerChecked>[0]["geometry"],
    ) => {
      const result = transact((tr, resolved) =>
        createDragDropMarkerChecked({
          tr,
          target: resolved,
          draft,
          geometry,
          createMarkerId: createEmbeddedDataId,
        }),
      );
      return result && "markerId" in result ? EmbeddedDataIdSchema.parse(result.markerId) : null;
    },
    onUpdateMarker: (
      markerId: string,
      patch: Parameters<typeof updateDragDropMarkerChecked>[0]["patch"],
    ) => {
      transact((tr, resolved) =>
        updateDragDropMarkerChecked({ tr, target: resolved, markerId, patch }),
      );
    },
    onReorderMarkers: (markerIds: readonly string[]) => {
      transact((tr, resolved) =>
        reorderDragDropMarkersChecked({ tr, target: resolved, markerIds }),
      );
    },
    onSetCorrectPlacement: (
      markerId: string,
      geometry: Parameters<typeof setDragDropCorrectPlacementChecked>[0]["geometry"],
    ) => {
      transact((tr, resolved) =>
        setDragDropCorrectPlacementChecked({ tr, target: resolved, markerId, geometry }),
      );
    },
    onDeleteMarker: (markerId: string) => {
      transact((tr, resolved) => deleteDragDropMarkerChecked({ tr, target: resolved, markerId }));
    },
    onSetDefaultMarkerVisual: (visual: MarkerVisual) => {
      transact((tr, resolved) =>
        setDragDropDefaultMarkerVisualChecked({ tr, target: resolved, visual }),
      );
    },
    onRequestCustomIcon: (apply: (visual: Extract<MarkerVisual, { kind: "custom" }>) => void) => {
      customApply.current = apply;
      setPickerKind("custom");
    },
    customIconSrc: (mediaId: string) =>
      customSources?.[mediaId] ??
      (pickedIcons?.port === mediaPort ? pickedIcons.sources[mediaId] : null) ??
      null,
  } as const;

  const addMarkerFromToolbar = () => {
    canvasCallbacks.onCreateMarker(
      { label: `Marker ${data.markers.length + 1}`, visualOverride: null },
      { kind: "circle", centerX: 50, centerY: 50, radius: 8 },
    );
  };

  return (
    <NodeViewWrapper data-node="drag-drop-canvas" contentEditable={false}>
      {authoringIssue ? (
        <p role="alert" data-drag-drop-authoring-issue={authoringIssue.issue.code}>
          {authoringIssue.message}
        </p>
      ) : null}
      <DragDropAuthoringWorkspace.Root open={workspaceOpen} onOpenChange={setWorkspaceOpen}>
        <DragDropAuthoringCanvas
          {...canvasCallbacks}
          data={data}
          assessment={assessment}
          imageSrc={imageSrc}
          mediaError={mediaError}
          presentation={presentation}
          renderLiveRegion={!workspaceOpen}
          onRequestWorkspace={() => setWorkspaceOpen(true)}
        />
        <DragDropAuthoringWorkspace.Content
          title="Edit Drag and Drop markers"
          description={`${data.markers.length} marker${data.markers.length === 1 ? "" : "s"}. Drag on the image to draw marker zones; drag markers to move.`}
          toolbar={
            <DragDropAuthoringWorkspace.ToolbarGroup aria-label="Image actions">
              <DragDropAuthoringWorkspace.ToolbarAction
                label="Replace background image"
                intent="replace"
                onClick={() => setPickerKind("background")}
              >
                <ArrowsClockwise size={iconMd} aria-hidden />
              </DragDropAuthoringWorkspace.ToolbarAction>
              <DragDropAuthoringWorkspace.ToolbarAction
                data-drag-drop-add-marker=""
                label="Add marker"
                intent="add"
                onClick={addMarkerFromToolbar}
              >
                <Plus size={iconMd} aria-hidden />
              </DragDropAuthoringWorkspace.ToolbarAction>
            </DragDropAuthoringWorkspace.ToolbarGroup>
          }
        >
          <DragDropAuthoringCanvas
            {...canvasCallbacks}
            data={data}
            assessment={assessment}
            imageSrc={imageSrc}
            mediaError={mediaError}
            presentation="expanded"
          />
        </DragDropAuthoringWorkspace.Content>
      </DragDropAuthoringWorkspace.Root>
      <FilePickerModal
        nested={workspaceOpen}
        open={pickerKind !== null}
        onOpenChange={(open) => {
          if (!open) setPickerKind(null);
        }}
        kind="media"
        allowedMediaTypes={["image"]}
        defaultMediaType="image"
        allowExternalUrl={false}
        title={pickerKind === "custom" ? "Choose marker icon" : "Choose background image"}
        onResolved={(result) => {
          if (pickerKind === "background") {
            void applyBackground(result);
            return;
          }
          const picked = managedPick(result);
          if (!picked) return false;
          setPickedIcons((current) => ({
            port: mediaPort,
            sources: {
              ...(current?.port === mediaPort ? current.sources : {}),
              [picked.image.mediaId]: picked.url,
            },
          }));
          customApply.current?.({
            kind: "custom",
            source: { mode: "managed", mediaId: picked.image.mediaId },
          });
        }}
      />
    </NodeViewWrapper>
  );
}

const DragDropAuthoringNode = createDragDropNode({
  addNodeView: () =>
    createBlockAuthoringNodeView({
      className: "sc-assessment-node-view",
      definition: dragDropBlockDefinition,
      view: { component: DragDropAuthoringView },
    }),
});

const DragDropCanvasAuthoringNode = createDragDropCanvasNode({
  addNodeView: () =>
    ReactNodeViewRenderer(DragDropCanvasAuthoringViewWithBoundary, {
      // ProseMirror's native mousedown listener runs before React's
      // delegated handlers, so it would move the selection (and scroll to
      // it) on every canvas click. The canvas owns its pointer events.
      stopEvent: ({ event }) =>
        event.type.startsWith("pointer") ||
        event.type.startsWith("mouse") ||
        event.type === "click" ||
        event.type === "dblclick",
    }),
});

export const DragDropAuthoringExtension = Extension.create({
  name: "drag_drop_authoring_bundle",
  addExtensions() {
    return [DragDropCanvasAuthoringNode, DragDropAuthoringNode];
  },
});

function isDragDropBoundedFillActive(
  editor: NodeViewProps["editor"],
  canvasPos: number | undefined,
): boolean {
  if (typeof canvasPos !== "number") return false;
  const owner = findOwner(editor.state.doc.resolve(canvasPos));
  if (!owner || owner.node.type.name !== "drag_drop") return false;
  let capabilities: ReturnType<typeof getScaffoldCapabilitiesForEditor>;
  try {
    capabilities = getScaffoldCapabilitiesForEditor(editor);
  } catch {
    // Minimal editors (tests, embedded hosts) may not install capabilities.
    return false;
  }
  return (
    resolveActiveBoundedPlacement({
      blockDefinitions: capabilities.blocks.registry,
      capability: "fill",
      doc: editor.state.doc,
      layoutDefinitions: capabilities.layouts.registry,
      pos: owner.pos,
    }) === "fill"
  );
}

function findOwner($pos: ReturnType<NodeViewProps["editor"]["state"]["doc"]["resolve"]>) {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth);
    if (isDragDropOwnerNodeType(node.type.name)) return { node, pos: $pos.before(depth) };
  }
  return null;
}

function managedPick(
  result: FilePickerResult,
): { image: Extract<ImageBlockAttrs, { mode: "managed" }>; url: string } | null {
  const selected =
    result.source === "upload" ? result.upload : result.source === "browse" ? result.browse : null;
  if (!selected || selected.mediaType !== "image") return null;
  return {
    image: {
      mode: "managed",
      mediaId: selected.id,
      alt: result.alt?.trim() || result.title?.trim() || selected.fileName,
    },
    url: selected.url,
  };
}

export function decodeImage(src: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      if (image.naturalWidth > 0 && image.naturalHeight > 0) {
        resolve({ width: image.naturalWidth, height: image.naturalHeight });
      } else reject(new Error("The selected background has no intrinsic image dimensions."));
    };
    image.onerror = (cause) =>
      reject(new Error("The selected background image could not be decoded.", { cause }));
    image.src = src;
  });
}

type DragDropAuthoringTargetIssue = Readonly<{
  code:
    | "missing_authoring_target"
    | "invalid_authoring_target"
    | "destroyed_authoring_editor"
    | "authoring_transaction_refused";
  message: string;
}>;

type DragDropCheckedIssue = DragDropAuthoringIssue | DragDropAuthoringTargetIssue;

interface DragDropAuthoringFeedback {
  readonly message: string;
  readonly issue:
    | DragDropCheckedIssue
    | Readonly<{ code: "drag_drop_authoring_unavailable"; ownerId: string | null }>
    | Readonly<{ code: "drag_drop_background_decode_failed"; cause: unknown }>;
}

type DragDropBackgroundSource =
  | Readonly<{ kind: "resolved"; src: string }>
  | Readonly<{ kind: "resolve-failed"; mediaId: string; cause: unknown }>;

async function resolveDragDropBackgroundSource(
  mediaId: string,
  mediaPort: MediaPort,
): Promise<DragDropBackgroundSource> {
  try {
    return { kind: "resolved", src: await mediaPort.resolve(mediaId) };
  } catch (cause) {
    return { kind: "resolve-failed", mediaId, cause };
  }
}

type DragDropIconResolutionIssue =
  | Readonly<{ code: "drag_drop_icon_resolve_failed"; mediaId: string; cause: unknown }>
  | Readonly<{ code: "drag_drop_icon_port_unavailable"; mediaId: string }>;

interface DragDropIconResolution {
  readonly sources: Readonly<Record<string, string>>;
  readonly issues: readonly DragDropIconResolutionIssue[];
}

export function managedCustomIconIds(data: DragDropCanvasData): string[] {
  const visuals = [
    data.defaultMarkerVisual,
    ...data.markers.map(({ visualOverride }) => visualOverride),
  ];
  return Array.from(
    new Set(
      visuals.flatMap((visual) => (visual?.kind === "custom" ? [visual.source.mediaId] : [])),
    ),
  );
}

export async function resolveDragDropCustomIconSources(
  mediaIds: readonly string[],
  mediaPort: MediaPort | null,
): Promise<DragDropIconResolution> {
  const outcomes = await Promise.all(
    mediaIds.map(
      async (mediaId): Promise<{ mediaId: string; src: string } | DragDropIconResolutionIssue> => {
        if (!mediaPort) return { code: "drag_drop_icon_port_unavailable", mediaId };
        try {
          return { mediaId, src: await mediaPort.resolve(mediaId) };
        } catch (cause) {
          return { code: "drag_drop_icon_resolve_failed", mediaId, cause };
        }
      },
    ),
  );
  const entries: [string, string][] = [];
  const issues: DragDropIconResolutionIssue[] = [];
  for (const outcome of outcomes) {
    if ("code" in outcome) issues.push(outcome);
    else entries.push([outcome.mediaId, outcome.src]);
  }
  return { sources: Object.fromEntries(entries), issues };
}

const checkedIssueCopy = {
  stale_drag_drop_owner: "This Drag and Drop question is no longer available for editing.",
  missing_drag_drop_marker: "This marker is no longer available. Choose another marker.",
  drag_drop_background_cancelled: "Background selection was cancelled.",
  missing_authoring_target: "This Drag and Drop question is no longer available for editing.",
  invalid_authoring_target: "This Drag and Drop question is no longer available for editing.",
  destroyed_authoring_editor: "The editor has closed. Reopen the question to continue editing.",
  authoring_transaction_refused: "The editor could not apply this change. Try again.",
} satisfies Record<DragDropCheckedIssue["code"], string>;

export function expectedAuthoringIssue(issue: CheckedMutationIssue): DragDropAuthoringFeedback {
  if (isExpectedAuthoringIssue(issue)) return { issue, message: checkedIssueCopy[issue.code] };
  throw new Error(`Unexpected Drag and Drop authoring issue "${issue.code}".`, { cause: issue });
}

function isExpectedAuthoringIssue(
  issue: CheckedMutationIssue,
): issue is CheckedMutationIssue & DragDropCheckedIssue {
  switch (issue.code) {
    case "stale_drag_drop_owner":
      return (
        "ownerId" in issue &&
        typeof issue.ownerId === "string" &&
        "ownerPos" in issue &&
        typeof issue.ownerPos === "number"
      );
    case "missing_drag_drop_marker":
      return (
        "ownerId" in issue &&
        EmbeddedNodeIdSchema.safeParse(issue.ownerId).success &&
        "markerId" in issue &&
        typeof issue.markerId === "string"
      );
    case "drag_drop_background_cancelled":
      return "ownerId" in issue && EmbeddedNodeIdSchema.safeParse(issue.ownerId).success;
    case "missing_authoring_target":
    case "invalid_authoring_target":
    case "destroyed_authoring_editor":
    case "authoring_transaction_refused":
      return true;
    default:
      return false;
  }
}
