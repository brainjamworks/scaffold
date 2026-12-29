import { ImageIcon as ImagePlaceholder, TrashIcon as Trash } from "@phosphor-icons/react";
import {
  type EmbeddedDataId,
  type EmbeddedNodeId,
  type PortableSceneContentObjectV1,
  type PortableSceneHotspotObjectV1,
  type PortableSceneImageMediaObjectV1,
  type PortableSceneMediaSourceV1,
  type PortableScenePathCommandV1,
  type PortableSceneRichBlockNodeV1,
  type PortableSceneRichDocumentV1,
  type PortableSceneRichInlineNodeV1,
  type PortableSceneRichMarkV1,
  type PortableSceneV1,
  type PortableSceneValidationResult,
} from "@scaffold/contracts";
import type { NodeViewProps } from "@tiptap/react";
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";

import { resolveStableNode } from "@/document/model/identity/resolve-stable-node";
import { createScaledCanvasCoordinateSpace } from "@/editor/interactions/drag/dom/dom-coordinate-space";
import { mediaUnavailableMessage } from "@/editor/media/accessibility/media-accessibility";
import {
  FilePickerModal,
  type FilePickerResult,
} from "@/editor/media/authoring/picker/LazyFilePickerModal";
import { isSafeExternalMediaUrl } from "@/host/media-policy";
import { useMediaPort } from "@/host/providers/ScaffoldServicesProvider";
import { compilePortableScene } from "@/scene/model";
import { iconSm } from "@/ui/tokens/icon-sizes";

import {
  CREATIVE_SCENE_NODE,
  findCreativeSceneStageImage,
  inspectCreativeSceneContentDocument,
  removeCreativeSceneStageImage,
  setCreativeSceneStageImage,
  updateCreativeSceneContentText,
  updateCreativeSceneMetadata,
  updateCreativeSceneObjectLabel,
  type CreativeSceneRichContentFeature,
} from "./content";
import {
  CREATIVE_SCENE_KEYBOARD_NUDGE_FINE_STEP,
  CREATIVE_SCENE_KEYBOARD_NUDGE_LARGE_STEP,
  CREATIVE_SCENE_KEYBOARD_NUDGE_STEP,
  commitCreativeSceneAuthoringEdit,
  createCreativeSceneRevealTrigger,
  getSceneObjectBounds,
  getSceneObjectDisplayLabel,
  getSceneObjectKindLabel,
  isSceneObjectMovable,
  isSceneObjectResizable,
  moveCreativeSceneObjectBy,
  reorderCreativeSceneObjectLayer,
  reorderCreativeSceneReadingOrder,
  resizeCreativeSceneObjectBy,
  setCreativeSceneObjectBounds,
  updateCreativeSceneHotspotDetails,
  updateCreativeSceneImageFit,
  updateCreativeSceneObjectInitialVisibility,
  updateCreativeSceneTrigger,
  type CreativeSceneCommitResult,
  type CreativeSceneStageBounds,
} from "./creative-scene-authoring-commands";
import {
  computeAdaptiveResizeHandleLayout,
  useCreativeSceneGeometryInteraction,
  type AdaptiveResizeHandleLayout,
  type CreativeSceneDragMode,
  type StageHandleMetrics,
} from "./creative-scene-authoring-drag";
import { useCreativeSceneDeferredFocus } from "./use-creative-scene-deferred-focus";
import { CreativeSceneAuthoringInspector } from "./CreativeSceneAuthoringInspector";

import "./CreativeScene.css";
import "./CreativeSceneAuthoring.css";

interface AuthoringSessionSelection {
  readonly objectId: EmbeddedDataId;
  readonly triggerId: EmbeddedDataId | null;
}

const MAX_SESSION_SELECTION_ENTRIES = 64;
const authoringSelectionCache = new Map<string, AuthoringSessionSelection>();

function readCachedSelection(
  sessionKey: string | null,
  scene: PortableSceneV1 | null,
): { readonly objectId: EmbeddedDataId | null; readonly triggerId: EmbeddedDataId | null } {
  if (!sessionKey || !scene) return { objectId: null, triggerId: null };
  const cached = authoringSelectionCache.get(sessionKey);
  if (!cached) return { objectId: null, triggerId: null };
  const objectExists = scene.objects.some((obj) => obj.id === cached.objectId);
  if (!objectExists) return { objectId: null, triggerId: null };
  const triggerExists =
    cached.triggerId !== null && scene.triggers.some((trigger) => trigger.id === cached.triggerId);
  return {
    objectId: cached.objectId,
    triggerId: triggerExists ? cached.triggerId : null,
  };
}

function writeCachedSelection(
  sessionKey: string | null,
  objectId: EmbeddedDataId | null,
  triggerId: EmbeddedDataId | null,
): void {
  if (!sessionKey) return;
  if (!objectId) {
    authoringSelectionCache.delete(sessionKey);
    return;
  }
  if (
    !authoringSelectionCache.has(sessionKey) &&
    authoringSelectionCache.size >= MAX_SESSION_SELECTION_ENTRIES
  ) {
    const oldestKey = authoringSelectionCache.keys().next().value;
    if (oldestKey !== undefined) authoringSelectionCache.delete(oldestKey);
  }
  authoringSelectionCache.set(sessionKey, { objectId, triggerId });
}

function isSafeAuthoringImageUrl(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed.length === 0) return false;
  if (isSafeExternalMediaUrl(trimmed)) return true;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
  if (trimmed.startsWith("blob:")) return true;
  if (/^data:image\/(?:avif|gif|jpeg|png|svg\+xml|webp)[;,]/i.test(trimmed)) return true;
  return false;
}

function buildAuthoringPathData(commands: readonly PortableScenePathCommandV1[]): string {
  return commands
    .map((command) => {
      switch (command.kind) {
        case "move-to":
          return `M ${command.x} ${command.y}`;
        case "line-to":
          return `L ${command.x} ${command.y}`;
        case "quadratic-to":
          return `Q ${command.cx} ${command.cy} ${command.x} ${command.y}`;
        case "cubic-to":
          return `C ${command.cx1} ${command.cy1} ${command.cx2} ${command.cy2} ${command.x} ${command.y}`;
        case "close":
          return "Z";
      }
    })
    .join(" ");
}

function wrapPreviewMarks(
  content: ReactNode,
  marks: readonly PortableSceneRichMarkV1[] | undefined,
  keyPrefix: string,
): ReactNode {
  if (!marks || marks.length === 0) return content;

  let node: ReactNode = content;
  for (let index = marks.length - 1; index >= 0; index -= 1) {
    const mark = marks[index];
    if (!mark) continue;
    const key = `${keyPrefix}-m${index}`;
    switch (mark.type) {
      case "bold":
        node = <strong key={key}>{node}</strong>;
        break;
      case "italic":
        node = <em key={key}>{node}</em>;
        break;
      case "underline":
        node = <u key={key}>{node}</u>;
        break;
      case "code":
        node = <code key={key}>{node}</code>;
        break;
      case "link":
        node = isSafeExternalMediaUrl(mark.attrs.href) ? (
          <span
            key={key}
            className="sc-app-creative-scene__rich-link"
            data-scene-preview-link={mark.attrs.href}
            title={mark.attrs.href}
          >
            {node}
          </span>
        ) : (
          <Fragment key={key}>{node}</Fragment>
        );
        break;
    }
  }
  return node;
}

function renderPreviewInlines(
  nodes: readonly PortableSceneRichInlineNodeV1[] | undefined,
  keyPrefix: string,
): ReactNode {
  if (!nodes || nodes.length === 0) return null;
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-i${index}`;
    if (node.type === "hardBreak") {
      return <br key={key} />;
    }
    return <Fragment key={key}>{wrapPreviewMarks(node.text, node.marks, key)}</Fragment>;
  });
}

function renderPreviewBlock(block: PortableSceneRichBlockNodeV1, key: string): ReactNode {
  switch (block.type) {
    case "paragraph":
      return <p key={key}>{renderPreviewInlines(block.content, key)}</p>;
    case "heading": {
      const children = renderPreviewInlines(block.content, key);
      switch (block.attrs.level) {
        case 1:
          return <h1 key={key}>{children}</h1>;
        case 2:
          return <h2 key={key}>{children}</h2>;
        case 3:
          return <h3 key={key}>{children}</h3>;
        case 4:
          return <h4 key={key}>{children}</h4>;
        case 5:
          return <h5 key={key}>{children}</h5>;
        case 6:
          return <h6 key={key}>{children}</h6>;
      }
      break;
    }
    case "bulletList":
      return (
        <ul key={key}>
          {block.content.map((item, itemIndex) => (
            <li key={`${key}-li${itemIndex}`}>
              {item.content.map((child, childIndex) =>
                renderPreviewBlock(child, `${key}-li${itemIndex}-b${childIndex}`),
              )}
            </li>
          ))}
        </ul>
      );
    case "orderedList":
      return (
        <ol key={key} start={block.attrs?.start}>
          {block.content.map((item, itemIndex) => (
            <li key={`${key}-li${itemIndex}`}>
              {item.content.map((child, childIndex) =>
                renderPreviewBlock(child, `${key}-li${itemIndex}-b${childIndex}`),
              )}
            </li>
          ))}
        </ol>
      );
    case "blockquote":
      return (
        <blockquote key={key}>
          {block.content.map((child, childIndex) =>
            renderPreviewBlock(child, `${key}-q${childIndex}`),
          )}
        </blockquote>
      );
  }
}

function AuthoringRichBlocksPreview({
  blocks,
  className,
}: Readonly<{
  blocks: readonly PortableSceneRichBlockNodeV1[];
  className?: string;
}>) {
  return (
    <div
      className={
        className
          ? `sc-app-creative-scene__rich-preview ${className}`
          : "sc-app-creative-scene__rich-preview"
      }
    >
      {blocks.map((block, index) => renderPreviewBlock(block, `b${index}`))}
    </div>
  );
}

const RICH_FEATURE_LABELS: Record<CreativeSceneRichContentFeature, string> = {
  "inline-formatting": "inline formatting",
  links: "links",
  "line-breaks": "line breaks",
  lists: "lists",
  blockquotes: "blockquotes",
  "multiple-blocks": "multiple paragraphs/blocks",
  "additional-headings": "nested headings",
};

function describeRichFeatures(features: readonly CreativeSceneRichContentFeature[]): string {
  if (features.length === 0) return "rich formatting";
  return features.map((feature) => RICH_FEATURE_LABELS[feature]).join(", ");
}

function useAuthoringResolvedImageUrl(
  image: PortableSceneImageMediaObjectV1 | null,
  sessionKey: string | null,
): {
  readonly url: string | null;
  readonly error: string | null;
} {
  const mediaPort = useMediaPort();
  const managedMediaId = image?.source.mode === "managed" ? image.source.mediaId : null;
  const externalSrc = image?.source.mode === "external" ? image.source.src : null;

  const request = useMemo(
    () => ({ managedMediaId, mediaPort, sessionKey }),
    [managedMediaId, mediaPort, sessionKey],
  );
  const [resolved, setResolved] = useState<{
    readonly request: typeof request;
    readonly url: string | null;
    readonly error: string | null;
  } | null>(null);

  useLayoutEffect(() => {
    const { managedMediaId, mediaPort } = request;
    if (managedMediaId === null) return undefined;
    if (!mediaPort) return undefined;

    let cancelled = false;
    void (async () => {
      try {
        const nextUrl = await mediaPort.resolve(managedMediaId);
        if (cancelled) return;
        if (!isSafeAuthoringImageUrl(nextUrl)) {
          setResolved({
            request,
            url: null,
            error: mediaUnavailableMessage("image"),
          });
          return;
        }
        setResolved({ request, url: nextUrl.trim(), error: null });
      } catch (err) {
        if (cancelled) return;
        setResolved({
          request,
          url: null,
          error:
            err instanceof Error && err.message.trim().length > 0
              ? err.message
              : mediaUnavailableMessage("image"),
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [request]);

  if (!image) return { url: null, error: null };
  if (externalSrc !== null) {
    return isSafeAuthoringImageUrl(externalSrc)
      ? { url: externalSrc, error: null }
      : { url: null, error: mediaUnavailableMessage("image") };
  }
  if (!mediaPort) {
    return { url: null, error: mediaUnavailableMessage("image") };
  }
  if (resolved?.request === request) {
    return { url: resolved.url, error: resolved.error };
  }
  return { url: null, error: null };
}

function sceneImageSourceKey(source: PortableSceneMediaSourceV1): string {
  return source.mode === "managed" ? `managed:${source.mediaId}` : `external:${source.src}`;
}

interface AuthoringImageError {
  readonly message: string;
  readonly sourceKey: string;
  readonly sessionKey: string | null;
  readonly mediaPort: ReturnType<typeof useMediaPort> | null;
}

function AuthoringStageImage({
  image,
  imageLabel,
  sessionKey,
  preResolved,
  onErrorChange,
}: Readonly<{
  image: PortableSceneImageMediaObjectV1;
  imageLabel: string;
  sessionKey: string | null;
  preResolved: { readonly url: string | null; readonly error: string | null } | null;
  onErrorChange: (imageId: EmbeddedDataId, sourceKey: string, error: string | null) => void;
}>) {
  const ownResolved = useAuthoringResolvedImageUrl(preResolved !== null ? null : image, sessionKey);
  const resolvedUrl = preResolved !== null ? preResolved.url : ownResolved.url;
  const resolvedError = preResolved !== null ? preResolved.error : ownResolved.error;
  const sourceKey = sceneImageSourceKey(image.source);
  const load = useMemo(
    () => ({ url: resolvedUrl, sourceKey, sessionKey }),
    [resolvedUrl, sourceKey, sessionKey],
  );
  const [failedLoad, setFailedLoad] = useState<typeof load | null>(null);
  const currentLoad = useRef<typeof load | null>(null);
  useLayoutEffect(() => {
    currentLoad.current = load;
    return () => {
      currentLoad.current = null;
    };
  }, [load]);

  const imgLoadFailed = failedLoad === load;
  const effectiveError = resolvedError ?? (imgLoadFailed ? mediaUnavailableMessage("image") : null);

  useEffect(() => {
    onErrorChange(image.id, sourceKey, effectiveError);
    return () => {
      onErrorChange(image.id, sourceKey, null);
    };
  }, [effectiveError, image.id, onErrorChange, sourceKey]);

  if (effectiveError) {
    return (
      <div
        className="sc-app-creative-scene__stage-image-fallback"
        data-scene-image-error={image.id}
      >
        <ImagePlaceholder size={iconSm} weight="bold" aria-hidden />
        <span>{`Image unavailable: ${imageLabel}`}</span>
      </div>
    );
  }

  if (!resolvedUrl) return null;
  return (
    <img
      key={JSON.stringify([sessionKey, sourceKey, resolvedUrl])}
      src={resolvedUrl}
      alt={image.alt ?? ""}
      className="sc-app-creative-scene__stage-image"
      style={{ objectFit: image.fit }}
      draggable={false}
      onError={() => {
        if (currentLoad.current === load) setFailedLoad(load);
      }}
    />
  );
}

function buildHotspotPolygonSvgPoints(
  points: ReadonlyArray<{ readonly x: number; readonly y: number }>,
  baseBounds: CreativeSceneStageBounds,
): string {
  const width = baseBounds.width > 0 ? baseBounds.width : 1;
  const height = baseBounds.height > 0 ? baseBounds.height : 1;
  return points
    .map((point) => {
      const px = ((point.x - baseBounds.x) / width) * 100;
      const py = ((point.y - baseBounds.y) / height) * 100;
      return `${Number(px.toFixed(2))},${Number(py.toFixed(2))}`;
    })
    .join(" ");
}

function pickerResultToSceneMediaSource(
  result: FilePickerResult,
): PortableSceneMediaSourceV1 | null {
  if (result.source === "upload" && result.upload) {
    return { mode: "managed", mediaId: result.upload.id };
  }
  if (result.source === "browse" && result.browse) {
    return { mode: "managed", mediaId: result.browse.id };
  }
  if (result.source === "url" && result.url) {
    return { mode: "external", src: result.url };
  }
  return null;
}

function arrowKeyToDelta(
  event: ReactKeyboardEvent<HTMLElement>,
): { readonly x: number; readonly y: number } | null {
  const step = event.shiftKey
    ? CREATIVE_SCENE_KEYBOARD_NUDGE_LARGE_STEP
    : event.altKey
      ? CREATIVE_SCENE_KEYBOARD_NUDGE_FINE_STEP
      : CREATIVE_SCENE_KEYBOARD_NUDGE_STEP;
  switch (event.key) {
    case "ArrowLeft":
      return { x: -step, y: 0 };
    case "ArrowRight":
      return { x: step, y: 0 };
    case "ArrowUp":
      return { x: 0, y: -step };
    case "ArrowDown":
      return { x: 0, y: step };
    default:
      return null;
  }
}

function buildResizeHandleProps(
  layout: AdaptiveResizeHandleLayout,
  zIndex: number,
): { readonly className: string; readonly style: CSSProperties } {
  const className =
    layout.placement === "outset"
      ? "sc-app-creative-scene__resize-handle sc-app-creative-scene__resize-handle--positioned sc-app-creative-scene__resize-handle--outset"
      : "sc-app-creative-scene__resize-handle sc-app-creative-scene__resize-handle--positioned";
  const style: CSSProperties & { "--sc-resize-handle-knob"?: string } = {
    left: layout.left ?? "auto",
    right: layout.right ?? "auto",
    top: layout.top ?? "auto",
    bottom: layout.bottom ?? "auto",
    width: `${layout.widthPx}px`,
    height: `${layout.heightPx}px`,
    zIndex,
    "--sc-resize-handle-knob": `${layout.knobSizePx}px`,
  };
  return { className, style };
}

interface ActiveImagePickerSession {
  readonly token: number;
  readonly sessionKey: string | null;
  readonly rawData: unknown;
  readonly targetImageId: EmbeddedDataId | null;
}

/**
 * Authoring-only editor view for `creative_scene`.
 * Consumes only C1 contracts and C2 neutral model (zero runtime imports).
 * Supports direct manipulation move/resize using `editor/interactions/drag`
 * coordinate helpers, contextual text/media/ordering/geometry/trigger editing,
 * keyboard equivalents, Escape cancellation, single-step undo, and structure-
 * preserving rich content handling.
 */
export function CreativeSceneAuthoringView(props: NodeViewProps) {
  const rawData = props.node.attrs["data"];
  const nodeId = typeof props.node.attrs["id"] === "string" ? props.node.attrs["id"] : null;
  const compiled = useMemo(() => compilePortableScene(rawData), [rawData]);
  const scene = compiled.isOk() ? compiled.value.program.sourceScene : null;
  const stageImage = useMemo(() => (scene ? findCreativeSceneStageImage(scene) : null), [scene]);
  const sessionKey = nodeId && scene ? `${nodeId}:${scene.id}` : null;
  const resolvedStageImage = useAuthoringResolvedImageUrl(stageImage, sessionKey);
  const mediaPort = useMediaPort();
  const focusScope = useMemo(() => ({ sessionKey, mediaPort }), [sessionKey, mediaPort]);
  const { cancel: cancelDeferredFocus, schedule: scheduleFocus } =
    useCreativeSceneDeferredFocus(focusScope);

  // Editor transactions update these synchronously. Committed prop changes reconcile below.
  const latestSceneRef = useRef<PortableSceneV1 | null>(scene);
  const latestRawDataRef = useRef<unknown>(rawData);
  const latestSessionKeyRef = useRef<string | null>(sessionKey);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageElement, setStageElement] = useState<HTMLDivElement | null>(null);
  const setStageNode = useCallback((element: HTMLDivElement | null) => {
    stageRef.current = element;
    setStageElement((previous) => (previous === element ? previous : element));
  }, []);
  const replaceImageBtnRef = useRef<HTMLButtonElement | null>(null);
  const pickerReturnFocusRef = useRef<HTMLElement | null>(null);
  const pickerSessionRef = useRef<ActiveImagePickerSession | null>(null);
  const pickerTokenCounterRef = useRef(0);
  const stageObjectRefs = useRef(new Map<EmbeddedDataId, HTMLElement>());
  const objectChipRefs = useRef(new Map<EmbeddedDataId, HTMLButtonElement>());

  const [activePickerSession, setActivePickerSession] = useState<ActiveImagePickerSession | null>(
    null,
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const [imageErrorsById, setImageErrorsById] = useState<
    Readonly<Record<string, AuthoringImageError>>
  >({});
  const [statusAnnouncement, setStatusAnnouncement] = useState("");
  const [sceneResetVersion, setSceneResetVersion] = useState(0);
  const sceneResetVersionRef = useRef(0);
  const getSceneResetVersion = useCallback(() => sceneResetVersionRef.current, []);
  const isLocalCommitRef = useRef(false);
  const idPrefix = useId();

  const [initialSelection] = useState(() => readCachedSelection(sessionKey, scene));
  const [selectedObjectId, setSelectedObjectIdState] = useState(initialSelection.objectId);
  const [selectedTriggerId, setSelectedTriggerIdState] = useState(initialSelection.triggerId);
  const selectedObjectIdRef = useRef<EmbeddedDataId | null>(selectedObjectId);

  const restoreSelection = useCallback(
    (nextObjectId: EmbeddedDataId | null, nextTriggerId: EmbeddedDataId | null = null) => {
      selectedObjectIdRef.current = nextObjectId;
      setSelectedObjectIdState(nextObjectId);
      setSelectedTriggerIdState(nextTriggerId);
      setValidationError(null);
    },
    [],
  );

  const setSelection = useCallback(
    (nextObjectId: EmbeddedDataId | null, nextTriggerId: EmbeddedDataId | null = null) => {
      cancelDeferredFocus();
      restoreSelection(nextObjectId, nextTriggerId);
      writeCachedSelection(latestSessionKeyRef.current, nextObjectId, nextTriggerId);
    },
    [cancelDeferredFocus, restoreSelection],
  );

  const setSelectedTriggerId = useCallback((nextTriggerId: EmbeddedDataId | null) => {
    setSelectedTriggerIdState(nextTriggerId);
    writeCachedSelection(latestSessionKeyRef.current, selectedObjectIdRef.current, nextTriggerId);
  }, []);

  const handleImageErrorChange = useCallback(
    (imageId: EmbeddedDataId, sourceKey: string, error: string | null) => {
      const sourceMediaPort = sourceKey.startsWith("managed:") ? mediaPort : null;
      setImageErrorsById((previous) => {
        const existing = previous[imageId];
        if (error === null) {
          if (existing === undefined) return previous;
          const next = { ...previous };
          delete next[imageId];
          return next;
        }
        return {
          ...previous,
          [imageId]: { message: error, sourceKey, sessionKey, mediaPort: sourceMediaPort },
        };
      });
    },
    [mediaPort, sessionKey],
  );

  const commitSceneResult = useCallback(
    (
      result: PortableSceneValidationResult<PortableSceneV1>,
      options?: { readonly inlineError?: boolean | undefined },
    ): CreativeSceneCommitResult => {
      isLocalCommitRef.current = true;
      let committed: CreativeSceneCommitResult;
      try {
        committed = commitCreativeSceneAuthoringEdit({
          editor: props.editor,
          nodeId,
          result,
          stage: latestSceneRef.current?.stage,
        });
      } finally {
        isLocalCommitRef.current = false;
      }
      if (!committed.ok) {
        if (!options?.inlineError) {
          setValidationError(committed.message);
        }
        return committed;
      }
      latestSceneRef.current = committed.scene;
      latestSessionKeyRef.current = nodeId ? `${nodeId}:${committed.scene.id}` : null;
      setValidationError(null);
      return committed;
    },
    [nodeId, props.editor],
  );

  const handleGeometryCommit = useCallback(
    (mode: CreativeSceneDragMode, objectId: EmbeddedDataId, bounds: CreativeSceneStageBounds) => {
      const currentScene = latestSceneRef.current;
      if (!currentScene) return;
      const patch =
        mode === "move"
          ? { x: bounds.x, y: bounds.y }
          : { width: bounds.width, height: bounds.height };
      const committed = commitSceneResult(
        setCreativeSceneObjectBounds(currentScene, objectId, patch),
      );
      if (committed.ok && committed.changed !== false) {
        setStatusAnnouncement(
          mode === "move"
            ? `Moved item to X ${bounds.x}, Y ${bounds.y}.`
            : `Resized item to ${bounds.width} by ${bounds.height}.`,
        );
      }
    },
    [commitSceneResult],
  );

  const handleGeometryCancel = useCallback((mode: CreativeSceneDragMode) => {
    setStatusAnnouncement(mode === "move" ? "Move cancelled." : "Resize cancelled.");
  }, []);

  const geometryInteraction = useCreativeSceneGeometryInteraction({
    stageRef,
    stage: scene?.stage ?? { width: 960, height: 540 },
    onCommit: handleGeometryCommit,
    onCancel: handleGeometryCancel,
  });

  const { cancelActiveDraft, clearClickSuppression } = geometryInteraction;
  const invalidateStaleTransientState = useCallback(() => {
    cancelDeferredFocus();
    if (!isLocalCommitRef.current) clearClickSuppression();
    cancelActiveDraft({ restoreFocus: false, suppressClick: false });
    if (pickerSessionRef.current !== null) {
      pickerSessionRef.current = null;
      setActivePickerSession(null);
    }
  }, [cancelActiveDraft, cancelDeferredFocus, clearClickSuppression]);

  useLayoutEffect(() => {
    invalidateStaleTransientState();
  }, [invalidateStaleTransientState, mediaPort]);

  const prevPropSourceRef = useRef({
    nodeId,
    rawData,
    sessionKey,
  });

  // Synchronously observe editor transactions so undo/redo, invalidation, or external edits
  // immediately cancel active drafts, stale FilePickerModal sessions, and stale field drafts/errors
  // before any subsequent blur or click event.
  useLayoutEffect(() => {
    const handleTransaction = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (!transaction.docChanged) return;
      const resolved = nodeId
        ? resolveStableNode(props.editor.state.doc, { id: nodeId, nodeType: CREATIVE_SCENE_NODE })
        : ({ status: "missing" } as const);
      const nextRawData = resolved.status === "ready" ? resolved.node.attrs["data"] : undefined;
      if (nextRawData === latestRawDataRef.current) return;

      latestRawDataRef.current = nextRawData;
      const nextCompiled = compilePortableScene(nextRawData);
      const nextScene = nextCompiled.isOk() ? nextCompiled.value.program.sourceScene : null;
      latestSceneRef.current = nextScene;
      latestSessionKeyRef.current = nodeId && nextScene ? `${nodeId}:${nextScene.id}` : null;
      invalidateStaleTransientState();

      if (!isLocalCommitRef.current) {
        sceneResetVersionRef.current += 1;
        setSceneResetVersion(sceneResetVersionRef.current);
        setValidationError(null);
      }
    };

    props.editor.on("transaction", handleTransaction);
    return () => {
      props.editor.off("transaction", handleTransaction);
    };
  }, [invalidateStaleTransientState, nodeId, props.editor]);

  // Reconcile stale selection or stale active draft if the underlying scene/source changed.
  const selectedObjectIndex = useMemo(() => {
    if (!scene || !selectedObjectId) return -1;
    return scene.objects.findIndex((obj) => obj.id === selectedObjectId);
  }, [scene, selectedObjectId]);

  const selectedObject =
    scene && selectedObjectIndex !== -1 ? (scene.objects[selectedObjectIndex] ?? null) : null;

  useLayoutEffect(() => {
    const prev = prevPropSourceRef.current;
    const propChanged = prev.nodeId !== nodeId || prev.rawData !== rawData;
    prevPropSourceRef.current = { nodeId, rawData, sessionKey };

    const unhandledSourceChange =
      propChanged && (prev.nodeId !== nodeId || rawData !== latestRawDataRef.current);

    if (unhandledSourceChange) {
      latestRawDataRef.current = rawData;
      latestSceneRef.current = scene;
      latestSessionKeyRef.current = sessionKey;
      sceneResetVersionRef.current += 1;
      setSceneResetVersion(sceneResetVersionRef.current);
      setValidationError(null);
      invalidateStaleTransientState();
    } else if (!scene) {
      invalidateStaleTransientState();
    }

    if (prev.sessionKey !== sessionKey) {
      const next = readCachedSelection(sessionKey, latestSceneRef.current);
      restoreSelection(next.objectId, next.triggerId);
      setImageErrorsById({});
      return;
    }

    if (!scene) {
      if (selectedObjectId !== null || selectedTriggerId !== null) {
        setSelection(null, null);
      }
      return;
    }
    if (selectedObjectId && !scene.objects.some((obj) => obj.id === selectedObjectId)) {
      setSelection(null, null);
    }
    if (selectedTriggerId && !scene.triggers.some((t) => t.id === selectedTriggerId)) {
      setSelectedTriggerId(null);
    }
  }, [
    invalidateStaleTransientState,
    nodeId,
    rawData,
    restoreSelection,
    scene,
    selectedObjectId,
    selectedTriggerId,
    sessionKey,
    setSelectedTriggerId,
    setSelection,
  ]);

  // Track rendered stage layout dimensions and effective CSS transform scale so resize handles
  // adapt across narrow viewports, scaled slides (e.g. 0.5x), and desktop without swallowing
  // small object move targets or overflowing.
  const stageWidth = scene?.stage.width ?? null;
  const stageHeight = scene?.stage.height ?? null;
  const [stageHandleMetrics, setStageHandleMetrics] = useState<StageHandleMetrics>(() => ({
    layoutWidth: stageWidth ?? 960,
    layoutHeight: stageHeight ?? 540,
    transformScaleX: 1,
    transformScaleY: 1,
  }));

  const measureStageHandleMetrics = useCallback(() => {
    const stageEl = stageRef.current;
    if (!stageEl || !stageEl.isConnected) return;
    const clientW = stageEl.clientWidth;
    const clientH = stageEl.clientHeight;
    if (clientW <= 0 || clientH <= 0) return;
    const rect = stageEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const boxW = stageEl.offsetWidth > 0 ? stageEl.offsetWidth : clientW;
    const boxH = stageEl.offsetHeight > 0 ? stageEl.offsetHeight : clientH;
    const next: StageHandleMetrics = {
      layoutWidth: clientW,
      layoutHeight: clientH,
      transformScaleX: rect.width / boxW,
      transformScaleY: rect.height / boxH,
    };
    setStageHandleMetrics((previous) => {
      if (
        Math.abs(previous.layoutWidth - next.layoutWidth) < 0.5 &&
        Math.abs(previous.layoutHeight - next.layoutHeight) < 0.5 &&
        Math.abs(previous.transformScaleX - next.transformScaleX) < 0.005 &&
        Math.abs(previous.transformScaleY - next.transformScaleY) < 0.005
      ) {
        return previous;
      }
      return next;
    });
  }, []);

  useLayoutEffect(() => {
    if (!stageElement || stageWidth === null || stageHeight === null) return;
    measureStageHandleMetrics();
  }, [measureStageHandleMetrics, selectedObjectId, stageElement, stageWidth, stageHeight]);

  useEffect(() => {
    if (!stageElement || !stageElement.isConnected || stageWidth === null || stageHeight === null) {
      return undefined;
    }
    const ownerWindow = stageElement.ownerDocument.defaultView;
    const coordinateSpace = createScaledCanvasCoordinateSpace({
      getRoot: () => stageRef.current,
      ownerDocument: stageElement.ownerDocument,
      localSize: { width: stageWidth, height: stageHeight },
    });
    const unsubscribe = coordinateSpace.subscribe(() => {
      measureStageHandleMetrics();
    });
    let resizeObserver: ResizeObserver | null = null;
    if (ownerWindow && "ResizeObserver" in ownerWindow) {
      resizeObserver = new ownerWindow.ResizeObserver(() => {
        measureStageHandleMetrics();
      });
      resizeObserver.observe(stageElement);
    }
    measureStageHandleMetrics();
    return () => {
      resizeObserver?.disconnect();
      unsubscribe();
    };
  }, [measureStageHandleMetrics, stageElement, stageWidth, stageHeight]);

  const openImagePicker = useCallback(
    (targetImageId?: EmbeddedDataId) => {
      cancelDeferredFocus();
      const active = document.activeElement;
      pickerReturnFocusRef.current =
        active instanceof HTMLElement ? active : replaceImageBtnRef.current;
      const nextToken = pickerTokenCounterRef.current + 1;
      pickerTokenCounterRef.current = nextToken;
      const nextSession: ActiveImagePickerSession = {
        token: nextToken,
        sessionKey: latestSessionKeyRef.current,
        rawData: latestRawDataRef.current,
        targetImageId: targetImageId ?? null,
      };
      pickerSessionRef.current = nextSession;
      setActivePickerSession(nextSession);
    },
    [cancelDeferredFocus],
  );

  const handlePickerOpenChange = useCallback(
    (open: boolean) => {
      if (!open) {
        pickerSessionRef.current = null;
        setActivePickerSession(null);
        const target = pickerReturnFocusRef.current;
        pickerReturnFocusRef.current = null;
        if (target && target.isConnected) {
          scheduleFocus(() => target);
        }
      }
    },
    [scheduleFocus],
  );

  const handleMediaSelect = useCallback(
    (selected: FilePickerResult, expectedToken: number | null) => {
      const currentScene = latestSceneRef.current;
      const session = pickerSessionRef.current;
      if (!currentScene || !session || expectedToken === null || session.token !== expectedToken) {
        return false;
      }
      if (
        session.sessionKey !== latestSessionKeyRef.current ||
        session.rawData !== latestRawDataRef.current
      ) {
        pickerSessionRef.current = null;
        setActivePickerSession(null);
        return false;
      }
      const source = pickerResultToSceneMediaSource(selected);
      if (!source) {
        setValidationError("Selected media item could not be resolved.");
        return false;
      }
      const targetImageId = session.targetImageId ?? undefined;
      const currentStageImage = findCreativeSceneStageImage(currentScene);
      const existingTarget = targetImageId
        ? (currentScene.objects.find(
            (obj): obj is PortableSceneImageMediaObjectV1 =>
              obj.id === targetImageId && obj.kind === "media" && obj.mediaType === "image",
          ) ?? null)
        : currentStageImage;
      if (targetImageId && !existingTarget) {
        pickerSessionRef.current = null;
        setActivePickerSession(null);
        return false;
      }
      const candidateAlt =
        selected.alt?.trim() ||
        existingTarget?.alt?.trim() ||
        selected.title?.trim() ||
        "Scene illustration";
      pickerSessionRef.current = null;
      setActivePickerSession(null);
      return commitSceneResult(
        setCreativeSceneStageImage(currentScene, {
          source,
          alt: candidateAlt,
          accessibleName: existingTarget?.accessibleName ?? candidateAlt,
          targetImageId,
        }),
      ).ok;
    },
    [commitSceneResult],
  );

  const handleRemoveImage = useCallback(
    (targetImageId?: EmbeddedDataId): CreativeSceneCommitResult => {
      const currentScene = latestSceneRef.current;
      if (!currentScene) {
        return { ok: false, message: "Scene is not available." };
      }
      const currentStageImage = findCreativeSceneStageImage(currentScene);
      const idToRemove = targetImageId ?? currentStageImage?.id;
      if (!idToRemove) {
        return { ok: false, message: "No stage image to remove." };
      }
      const result = commitSceneResult(removeCreativeSceneStageImage(currentScene, idToRemove));
      if (result.ok && selectedObjectIdRef.current === idToRemove) {
        setSelection(null, null);
        scheduleFocus(() => replaceImageBtnRef.current);
      }
      return result;
    },
    [commitSceneResult, scheduleFocus, setSelection],
  );

  const registerStageObjectEl = useCallback(
    (objectId: EmbeddedDataId) => (element: HTMLElement | null) => {
      if (element) {
        stageObjectRefs.current.set(objectId, element);
      } else {
        stageObjectRefs.current.delete(objectId);
      }
    },
    [],
  );

  const registerObjectChipEl = useCallback(
    (objectId: EmbeddedDataId) => (element: HTMLButtonElement | null) => {
      if (element) {
        objectChipRefs.current.set(objectId, element);
      } else {
        objectChipRefs.current.delete(objectId);
      }
    },
    [],
  );

  const handleCloseInspector = useCallback(() => {
    const previousId = selectedObjectIdRef.current;
    geometryInteraction.cancelActiveDraft({ restoreFocus: false, suppressClick: false });
    setSelection(null, null);
    if (previousId) {
      scheduleFocus(() => {
        const stageEl = stageObjectRefs.current.get(previousId);
        return stageEl?.isConnected ? stageEl : objectChipRefs.current.get(previousId);
      });
    }
  }, [geometryInteraction, scheduleFocus, setSelection]);

  const handleEditorUndoRedoShortcut = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>): boolean => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const isTextControl =
        target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
      if (isTextControl) return false;

      if ((event.metaKey || event.ctrlKey) && !event.altKey) {
        const key = event.key.toLowerCase();
        if (key === "z" && !event.shiftKey) {
          event.preventDefault();
          event.stopPropagation();
          geometryInteraction.cancelActiveDraft({ restoreFocus: false, suppressClick: false });
          props.editor.commands.undo();
          return true;
        }
        if ((key === "z" && event.shiftKey) || key === "y") {
          event.preventDefault();
          event.stopPropagation();
          geometryInteraction.cancelActiveDraft({ restoreFocus: false, suppressClick: false });
          props.editor.commands.redo();
          return true;
        }
      }
      return false;
    },
    [geometryInteraction, props.editor],
  );

  const getFreshObjectBounds = useCallback(
    (objectId: EmbeddedDataId, fallback: CreativeSceneStageBounds): CreativeSceneStageBounds => {
      const currentScene = latestSceneRef.current;
      const matched = currentScene?.objects.find((obj) => obj.id === objectId);
      return (matched ? getSceneObjectBounds(matched) : null) ?? fallback;
    },
    [],
  );

  const handleStageObjectKeyDown = useCallback(
    (
      objectId: EmbeddedDataId,
      displayLabel: string,
      fallbackBounds: CreativeSceneStageBounds,
      event: ReactKeyboardEvent<HTMLElement>,
    ) => {
      event.stopPropagation();
      if (handleEditorUndoRedoShortcut(event)) return;

      const activeDraft = geometryInteraction.getActiveDraft();
      const isGrabbingThis =
        activeDraft?.origin === "keyboard" &&
        activeDraft.mode === "move" &&
        activeDraft.objectId === objectId;

      if (isGrabbingThis) {
        const delta = arrowKeyToDelta(event);
        if (delta) {
          event.preventDefault();
          geometryInteraction.updateKeyboardDraft(delta);
          return;
        }
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          geometryInteraction.commitKeyboardDraft();
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          geometryInteraction.cancelActiveDraft();
          return;
        }
        return;
      }

      const delta = arrowKeyToDelta(event);
      if (delta) {
        event.preventDefault();
        if (selectedObjectIdRef.current !== objectId) {
          setSelection(objectId, null);
        }
        const currentScene = latestSceneRef.current;
        if (!currentScene) return;
        const committed = commitSceneResult(
          moveCreativeSceneObjectBy(currentScene, objectId, delta),
        );
        if (committed.ok && committed.changed !== false) {
          const updatedObj = committed.scene.objects.find((obj) => obj.id === objectId);
          const updatedBounds = updatedObj ? getSceneObjectBounds(updatedObj) : null;
          if (updatedBounds) {
            setStatusAnnouncement(
              `Moved ${displayLabel} to X ${updatedBounds.x}, Y ${updatedBounds.y}.`,
            );
          }
        }
        return;
      }

      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        if (selectedObjectIdRef.current !== objectId) {
          setSelection(objectId, null);
          setStatusAnnouncement(`Selected ${displayLabel}.`);
        } else {
          const freshBounds = getFreshObjectBounds(objectId, fallbackBounds);
          geometryInteraction.startKeyboardDraft({
            mode: "move",
            objectId,
            initialBounds: freshBounds,
          });
          setStatusAnnouncement(
            `Grabbed ${displayLabel}. Use arrow keys to move, Enter to place, or Escape to cancel.`,
          );
        }
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        if (geometryInteraction.getActiveDraft()) {
          geometryInteraction.cancelActiveDraft();
        } else if (selectedObjectIdRef.current === objectId) {
          setSelection(null, null);
          setStatusAnnouncement(`Deselected ${displayLabel}.`);
        }
      }
    },
    [
      commitSceneResult,
      geometryInteraction,
      getFreshObjectBounds,
      handleEditorUndoRedoShortcut,
      setSelection,
    ],
  );

  const handleResizeHandleKeyDown = useCallback(
    (
      objectId: EmbeddedDataId,
      displayLabel: string,
      fallbackBounds: CreativeSceneStageBounds,
      event: ReactKeyboardEvent<HTMLButtonElement>,
    ) => {
      event.stopPropagation();
      if (handleEditorUndoRedoShortcut(event)) return;

      const activeDraft = geometryInteraction.getActiveDraft();
      const isKeyboardResizing =
        activeDraft?.origin === "keyboard" &&
        activeDraft.mode === "resize" &&
        activeDraft.objectId === objectId;

      if (isKeyboardResizing) {
        const delta = arrowKeyToDelta(event);
        if (delta) {
          event.preventDefault();
          geometryInteraction.updateKeyboardDraft(delta);
          return;
        }
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          geometryInteraction.commitKeyboardDraft();
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          geometryInteraction.cancelActiveDraft();
          return;
        }
        return;
      }

      const delta = arrowKeyToDelta(event);
      if (delta) {
        event.preventDefault();
        const currentScene = latestSceneRef.current;
        if (!currentScene) return;
        const committed = commitSceneResult(
          resizeCreativeSceneObjectBy(currentScene, objectId, {
            width: delta.x,
            height: delta.y,
          }),
        );
        if (committed.ok && committed.changed !== false) {
          const updatedObj = committed.scene.objects.find((obj) => obj.id === objectId);
          const updatedBounds = updatedObj ? getSceneObjectBounds(updatedObj) : null;
          if (updatedBounds) {
            setStatusAnnouncement(
              `Resized ${displayLabel} to ${updatedBounds.width} by ${updatedBounds.height}.`,
            );
          }
        }
        return;
      }

      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        const freshBounds = getFreshObjectBounds(objectId, fallbackBounds);
        geometryInteraction.startKeyboardDraft({
          mode: "resize",
          objectId,
          initialBounds: freshBounds,
        });
        setStatusAnnouncement(
          `Resizing ${displayLabel}. Use arrow keys to resize, Enter to apply, or Escape to cancel.`,
        );
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        if (geometryInteraction.getActiveDraft()) {
          geometryInteraction.cancelActiveDraft();
        } else {
          stageObjectRefs.current.get(objectId)?.focus({ preventScroll: true });
        }
      }
    },
    [commitSceneResult, geometryInteraction, getFreshObjectBounds, handleEditorUndoRedoShortcut],
  );

  if (!scene) {
    return (
      <div
        className="sc-course-creative-scene__invalid sc-app-creative-scene__invalid"
        data-creative-scene-authoring="invalid"
        data-node-id={nodeId ?? undefined}
        role="alert"
      >
        Scene data is invalid and cannot be edited.
      </div>
    );
  }

  const hotspots = scene.objects.filter(
    (object): object is PortableSceneHotspotObjectV1 => object.kind === "hotspot",
  );
  const contentObjects = scene.objects.filter(
    (object): object is PortableSceneContentObjectV1 => object.kind === "content",
  );
  const imageObjects = scene.objects.filter(
    (object): object is PortableSceneImageMediaObjectV1 =>
      object.kind === "media" && object.mediaType === "image",
  );
  const contentNodeMap = new Map(scene.contentNodes.map((entry) => [entry.id, entry]));

  const activeImageAlerts = imageObjects
    .map((img, idx) => {
      const reported = imageErrorsById[img.id];
      const currentError =
        reported?.sourceKey === sceneImageSourceKey(img.source) &&
        reported.sessionKey === sessionKey &&
        reported.mediaPort === (img.source.mode === "managed" ? mediaPort : null)
          ? reported.message
          : null;
      const error = currentError ?? (stageImage?.id === img.id ? resolvedStageImage.error : null);
      if (!error) return null;
      const label = getSceneObjectDisplayLabel(img, idx);
      return {
        id: img.id,
        message: imageObjects.length > 1 ? `${label}: ${error}` : error,
      };
    })
    .filter(
      (entry): entry is { readonly id: EmbeddedDataId; readonly message: string } => entry !== null,
    );

  const activeDraft = geometryInteraction.draft;
  const activeDraftForSelected =
    activeDraft && selectedObject && activeDraft.objectId === selectedObject.id
      ? activeDraft.bounds
      : null;

  const fieldSessionKey = sessionKey ?? "none";

  const runWithLatestScene = (
    buildResult: (currentScene: PortableSceneV1) => PortableSceneValidationResult<PortableSceneV1>,
    options?: { readonly inlineError?: boolean | undefined },
  ): CreativeSceneCommitResult => {
    const currentScene = latestSceneRef.current;
    if (!currentScene) {
      return { ok: false, message: "Scene is not available." };
    }
    return commitSceneResult(buildResult(currentScene), options);
  };

  return (
    <div
      className="sc-course-creative-scene__authoring sc-app-creative-scene"
      data-creative-scene-authoring="ready"
      data-node-id={nodeId ?? undefined}
      data-scene-id={scene.id}
      data-creative-scene-dragging={activeDraft?.mode === "move" ? "true" : undefined}
      data-creative-scene-resizing={activeDraft?.mode === "resize" ? "true" : undefined}
    >
      <div className="sc-app-creative-scene__header">
        <div className="sc-app-creative-scene__header-meta">
          <span className="sc-app-creative-scene__badge">Creative scene</span>
          <span className="sc-app-creative-scene__stage-size">
            {scene.stage.width} × {scene.stage.height}
          </span>
        </div>
        <div
          className="sc-app-creative-scene__toolbar"
          role="toolbar"
          aria-label="Scene media"
          onKeyDown={(event) => {
            event.stopPropagation();
            handleEditorUndoRedoShortcut(event);
          }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <button
            ref={replaceImageBtnRef}
            type="button"
            className="sc-app-creative-scene__action"
            onClick={() => openImagePicker()}
          >
            <ImagePlaceholder size={iconSm} weight="bold" aria-hidden />
            {stageImage ? "Replace stage image" : "Add stage image"}
          </button>
          {stageImage ? (
            <button
              type="button"
              className="sc-app-creative-scene__action sc-app-creative-scene__action--danger"
              onClick={() => {
                handleRemoveImage(stageImage.id);
              }}
            >
              <Trash size={iconSm} weight="bold" aria-hidden />
              Remove image
            </button>
          ) : null}
        </div>
      </div>

      <div
        ref={setStageNode}
        className="sc-app-creative-scene__stage"
        data-creative-scene-authoring-stage=""
        style={{ aspectRatio: `${scene.stage.width} / ${scene.stage.height}` }}
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          event.stopPropagation();
          handleEditorUndoRedoShortcut(event);
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget && selectedObjectId !== null) {
            setSelection(null, null);
          }
        }}
      >
        {scene.objects.map((object, objectIndex) => {
          const zIndex = objectIndex + 1;
          const resizeHandleZIndex = scene.objects.length + 10;
          const isSelected = selectedObjectId === object.id;
          const objectLabel = getSceneObjectDisplayLabel(object, objectIndex);
          const baseBounds = getSceneObjectBounds(object);
          const effectiveBounds =
            activeDraft && activeDraft.objectId === object.id ? activeDraft.bounds : baseBounds;
          const isDraftTarget = activeDraft?.objectId === object.id;
          const keyboardMode =
            isDraftTarget && activeDraft?.origin === "keyboard" ? activeDraft.mode : undefined;
          const adaptiveHandleProps =
            isSelected && effectiveBounds && isSceneObjectResizable(object)
              ? buildResizeHandleProps(
                  computeAdaptiveResizeHandleLayout({
                    objectBounds: effectiveBounds,
                    isPinHotspot: object.kind === "hotspot" && object.geometry.kind === "ellipse",
                    stage: scene.stage,
                    metrics: stageHandleMetrics,
                    siblingBounds: scene.objects.flatMap((candidate) => {
                      if (candidate.id === object.id) return [];
                      if (
                        candidate.kind !== "content" &&
                        candidate.kind !== "hotspot" &&
                        !(candidate.kind === "media" && candidate.mediaType === "image")
                      ) {
                        return [];
                      }
                      const b = getSceneObjectBounds(candidate);
                      return b ? [b] : [];
                    }),
                  }),
                  resizeHandleZIndex,
                )
              : null;

          if (object.kind === "media" && object.mediaType === "image") {
            const isPrimaryStageImage = stageImage?.id === object.id;
            const preResolved = isPrimaryStageImage ? resolvedStageImage : null;
            if (!effectiveBounds) return null;
            return (
              <div
                key={object.id}
                className="sc-app-creative-scene__stage-item-wrap"
                style={{
                  left: `${(effectiveBounds.x / scene.stage.width) * 100}%`,
                  top: `${(effectiveBounds.y / scene.stage.height) * 100}%`,
                  width: `${(effectiveBounds.width / scene.stage.width) * 100}%`,
                  height: `${(effectiveBounds.height / scene.stage.height) * 100}%`,
                }}
              >
                <div
                  ref={registerStageObjectEl(object.id)}
                  role="button"
                  tabIndex={0}
                  aria-label={`${objectLabel} (image)`}
                  aria-pressed={isSelected}
                  data-scene-stage-object={object.id}
                  data-scene-stage-kind="media"
                  data-selected={isSelected ? "true" : undefined}
                  data-dragging={isDraftTarget ? "true" : undefined}
                  data-keyboard-mode={keyboardMode}
                  style={{ zIndex }}
                  className={
                    isSelected
                      ? "sc-app-creative-scene__stage-media-box sc-app-creative-scene__stage-media-box--selected"
                      : "sc-app-creative-scene__stage-media-box"
                  }
                  onClick={(event) => {
                    event.stopPropagation();
                    setSelection(object.id, null);
                  }}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    setSelection(object.id, null);
                    if (isSceneObjectMovable(object)) {
                      geometryInteraction.startPointerDrag({
                        mode: "move",
                        objectId: object.id,
                        initialBounds: getFreshObjectBounds(object.id, effectiveBounds),
                        event,
                      });
                    }
                  }}
                  onBlur={(event) => {
                    const currentDraft = geometryInteraction.getActiveDraft();
                    if (
                      event.target === event.currentTarget &&
                      currentDraft?.origin === "keyboard" &&
                      currentDraft.mode === "move" &&
                      currentDraft.objectId === object.id
                    ) {
                      geometryInteraction.cancelActiveDraft();
                    }
                  }}
                  onKeyDown={(event) =>
                    handleStageObjectKeyDown(object.id, objectLabel, effectiveBounds, event)
                  }
                >
                  <AuthoringStageImage
                    image={object}
                    imageLabel={objectLabel}
                    sessionKey={sessionKey}
                    preResolved={preResolved}
                    onErrorChange={handleImageErrorChange}
                  />
                </div>
                {isSelected && isSceneObjectResizable(object) && adaptiveHandleProps ? (
                  <button
                    type="button"
                    className={adaptiveHandleProps.className}
                    data-scene-resize-handle={object.id}
                    aria-label={`Resize ${objectLabel}`}
                    style={adaptiveHandleProps.style}
                    onClick={(event) => event.stopPropagation()}
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      geometryInteraction.startPointerDrag({
                        mode: "resize",
                        objectId: object.id,
                        initialBounds: getFreshObjectBounds(object.id, effectiveBounds),
                        event,
                      });
                    }}
                    onBlur={() => {
                      const currentDraft = geometryInteraction.getActiveDraft();
                      if (
                        currentDraft?.origin === "keyboard" &&
                        currentDraft.mode === "resize" &&
                        currentDraft.objectId === object.id
                      ) {
                        geometryInteraction.cancelActiveDraft();
                      }
                    }}
                    onKeyDown={(event) =>
                      handleResizeHandleKeyDown(object.id, objectLabel, effectiveBounds, event)
                    }
                  />
                ) : null}
              </div>
            );
          }

          if (object.kind === "path") {
            const dx = baseBounds && effectiveBounds ? effectiveBounds.x - baseBounds.x : 0;
            const dy = baseBounds && effectiveBounds ? effectiveBounds.y - baseBounds.y : 0;
            return (
              <svg
                key={object.id}
                className={
                  isSelected
                    ? "sc-app-creative-scene__stage-svg sc-app-creative-scene__stage-svg--selected"
                    : "sc-app-creative-scene__stage-svg"
                }
                viewBox={`0 0 ${scene.stage.width} ${scene.stage.height}`}
                preserveAspectRatio="none"
                style={{ zIndex }}
                aria-hidden="true"
              >
                <path
                  d={buildAuthoringPathData(object.commands)}
                  className="sc-app-creative-scene__stage-path"
                  transform={dx !== 0 || dy !== 0 ? `translate(${dx} ${dy})` : undefined}
                  strokeWidth={object.stroke.width}
                  strokeLinecap={object.stroke.lineCap}
                  strokeDasharray={object.stroke.style === "dashed" ? "8 6" : undefined}
                />
              </svg>
            );
          }

          if (object.kind === "content") {
            const contentNode = contentNodeMap.get(object.contentNodeId);
            if (!effectiveBounds) return null;
            const cardClasses = [
              "sc-app-creative-scene__stage-card",
              object.initialVisibility === "hidden"
                ? "sc-app-creative-scene__stage-card--hidden"
                : "",
              isSelected ? "sc-app-creative-scene__stage-card--selected" : "",
              isDraftTarget ? "sc-app-creative-scene__stage-object--active-draft" : "",
            ]
              .filter(Boolean)
              .join(" ");

            return (
              <div
                key={object.id}
                className="sc-app-creative-scene__stage-item-wrap"
                style={{
                  left: `${(effectiveBounds.x / scene.stage.width) * 100}%`,
                  top: `${(effectiveBounds.y / scene.stage.height) * 100}%`,
                  width: `${(effectiveBounds.width / scene.stage.width) * 100}%`,
                  height: `${(effectiveBounds.height / scene.stage.height) * 100}%`,
                }}
              >
                <div
                  ref={registerStageObjectEl(object.id)}
                  role="button"
                  tabIndex={0}
                  aria-label={`${objectLabel} (${getSceneObjectKindLabel(object).toLowerCase()})`}
                  aria-pressed={isSelected}
                  data-scene-stage-object={object.id}
                  data-scene-stage-kind="content"
                  data-selected={isSelected ? "true" : undefined}
                  data-dragging={isDraftTarget ? "true" : undefined}
                  data-keyboard-mode={keyboardMode}
                  style={{ zIndex }}
                  className={cardClasses}
                  onClick={(event) => {
                    event.stopPropagation();
                    setSelection(object.id, null);
                  }}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    setSelection(object.id, null);
                    geometryInteraction.startPointerDrag({
                      mode: "move",
                      objectId: object.id,
                      initialBounds: getFreshObjectBounds(object.id, effectiveBounds),
                      event,
                    });
                  }}
                  onBlur={(event) => {
                    const currentDraft = geometryInteraction.getActiveDraft();
                    if (
                      event.target === event.currentTarget &&
                      currentDraft?.origin === "keyboard" &&
                      currentDraft.mode === "move" &&
                      currentDraft.objectId === object.id
                    ) {
                      geometryInteraction.cancelActiveDraft();
                    }
                  }}
                  onKeyDown={(event) =>
                    handleStageObjectKeyDown(object.id, objectLabel, effectiveBounds, event)
                  }
                >
                  {contentNode ? (
                    <AuthoringRichBlocksPreview blocks={contentNode.document.content} />
                  ) : (
                    <strong>{object.accessibleName}</strong>
                  )}
                </div>
                {isSelected && adaptiveHandleProps ? (
                  <button
                    type="button"
                    className={adaptiveHandleProps.className}
                    data-scene-resize-handle={object.id}
                    aria-label={`Resize ${objectLabel}`}
                    style={adaptiveHandleProps.style}
                    onClick={(event) => event.stopPropagation()}
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      geometryInteraction.startPointerDrag({
                        mode: "resize",
                        objectId: object.id,
                        initialBounds: getFreshObjectBounds(object.id, effectiveBounds),
                        event,
                      });
                    }}
                    onBlur={() => {
                      const currentDraft = geometryInteraction.getActiveDraft();
                      if (
                        currentDraft?.origin === "keyboard" &&
                        currentDraft.mode === "resize" &&
                        currentDraft.objectId === object.id
                      ) {
                        geometryInteraction.cancelActiveDraft();
                      }
                    }}
                    onKeyDown={(event) =>
                      handleResizeHandleKeyDown(object.id, objectLabel, effectiveBounds, event)
                    }
                  />
                ) : null}
              </div>
            );
          }

          if (object.kind === "hotspot") {
            if (!effectiveBounds) return null;
            const geometryKind = object.geometry.kind;
            const isBoundedRegion = geometryKind === "rect" || geometryKind === "polygon";
            const centerX = effectiveBounds.x + effectiveBounds.width / 2;
            const centerY = effectiveBounds.y + effectiveBounds.height / 2;
            const polygonSvgPoints =
              object.geometry.kind === "polygon" && baseBounds
                ? buildHotspotPolygonSvgPoints(object.geometry.points, baseBounds)
                : null;

            const hotspotClasses = [
              "sc-app-creative-scene__stage-hotspot",
              geometryKind === "rect" ? "sc-app-creative-scene__stage-hotspot--rect" : "",
              geometryKind === "polygon" ? "sc-app-creative-scene__stage-hotspot--polygon" : "",
              isSelected ? "sc-app-creative-scene__stage-hotspot--selected" : "",
              isDraftTarget ? "sc-app-creative-scene__stage-object--active-draft" : "",
            ]
              .filter(Boolean)
              .join(" ");

            const wrapperClass = isBoundedRegion
              ? "sc-app-creative-scene__stage-hotspot-box"
              : "sc-app-creative-scene__stage-hotspot-anchor";

            const widthPct = (effectiveBounds.width / scene.stage.width) * 100;
            const heightPct = (effectiveBounds.height / scene.stage.height) * 100;
            const wrapperStyle = isBoundedRegion
              ? {
                  left: `${(effectiveBounds.x / scene.stage.width) * 100}%`,
                  top: `${(effectiveBounds.y / scene.stage.height) * 100}%`,
                  width: `${widthPct}%`,
                  height: `${heightPct}%`,
                }
              : {
                  left: `calc(${(centerX / scene.stage.width) * 100}% - max(${widthPct / 2}%, 0.875rem))`,
                  top: `calc(${(centerY / scene.stage.height) * 100}% - max(${heightPct / 2}%, 0.875rem))`,
                  width: `max(${widthPct}%, 1.75rem)`,
                  height: `max(${heightPct}%, 1.75rem)`,
                };

            return (
              <div
                key={object.id}
                className={wrapperClass}
                data-scene-hotspot-bounds-box={object.id}
                style={wrapperStyle}
              >
                <button
                  ref={registerStageObjectEl(object.id)}
                  type="button"
                  className={hotspotClasses}
                  style={{ zIndex }}
                  title={object.accessibleName}
                  aria-label={`${object.accessibleName} (hotspot)`}
                  aria-pressed={isSelected}
                  data-scene-stage-object={object.id}
                  data-scene-stage-kind="hotspot"
                  data-scene-hotspot-geometry={geometryKind}
                  data-scene-hotspot-points={polygonSvgPoints ?? undefined}
                  data-selected={isSelected ? "true" : undefined}
                  data-dragging={isDraftTarget ? "true" : undefined}
                  data-keyboard-mode={keyboardMode}
                  onClick={(event) => {
                    event.stopPropagation();
                    setSelection(object.id, null);
                  }}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    setSelection(object.id, null);
                    geometryInteraction.startPointerDrag({
                      mode: "move",
                      objectId: object.id,
                      initialBounds: getFreshObjectBounds(object.id, effectiveBounds),
                      event,
                    });
                  }}
                  onBlur={() => {
                    const currentDraft = geometryInteraction.getActiveDraft();
                    if (
                      currentDraft?.origin === "keyboard" &&
                      currentDraft.mode === "move" &&
                      currentDraft.objectId === object.id
                    ) {
                      geometryInteraction.cancelActiveDraft();
                    }
                  }}
                  onKeyDown={(event) =>
                    handleStageObjectKeyDown(object.id, objectLabel, effectiveBounds, event)
                  }
                >
                  {polygonSvgPoints ? (
                    <svg
                      className="sc-app-creative-scene__stage-hotspot-polygon-svg"
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      aria-hidden="true"
                    >
                      <polygon
                        points={polygonSvgPoints}
                        className="sc-app-creative-scene__stage-hotspot-polygon-shape"
                        vectorEffect="non-scaling-stroke"
                      />
                    </svg>
                  ) : null}
                  {isBoundedRegion ? (
                    object.badgeText ? (
                      <span
                        className="sc-app-creative-scene__stage-hotspot-badge"
                        aria-hidden="true"
                      >
                        {object.badgeText}
                      </span>
                    ) : null
                  ) : (
                    (object.badgeText ?? "•")
                  )}
                </button>
                {isSelected && adaptiveHandleProps ? (
                  <button
                    type="button"
                    className={adaptiveHandleProps.className}
                    data-scene-resize-handle={object.id}
                    aria-label={`Resize ${objectLabel}`}
                    style={adaptiveHandleProps.style}
                    onClick={(event) => event.stopPropagation()}
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      geometryInteraction.startPointerDrag({
                        mode: "resize",
                        objectId: object.id,
                        initialBounds: getFreshObjectBounds(object.id, effectiveBounds),
                        event,
                      });
                    }}
                    onBlur={() => {
                      const currentDraft = geometryInteraction.getActiveDraft();
                      if (
                        currentDraft?.origin === "keyboard" &&
                        currentDraft.mode === "resize" &&
                        currentDraft.objectId === object.id
                      ) {
                        geometryInteraction.cancelActiveDraft();
                      }
                    }}
                    onKeyDown={(event) =>
                      handleResizeHandleKeyDown(object.id, objectLabel, effectiveBounds, event)
                    }
                  />
                ) : null}
              </div>
            );
          }

          return null;
        })}

        {activeDraft ? (
          <div
            className="sc-app-creative-scene__draft-hud"
            data-creative-scene-draft-hud=""
            aria-hidden="true"
          >
            {activeDraft.mode === "move"
              ? `X ${activeDraft.bounds.x}, Y ${activeDraft.bounds.y}`
              : `${activeDraft.bounds.width} × ${activeDraft.bounds.height}`}
            {activeDraft.origin === "keyboard"
              ? " · Enter to commit · Esc to cancel"
              : " · Esc to cancel"}
          </div>
        ) : null}
      </div>

      <div className="sc-app-creative-scene__sr-only" role="status" aria-live="polite">
        {statusAnnouncement}
      </div>

      {/* Compact object selector strip */}
      <div
        className="sc-app-creative-scene__object-strip"
        data-creative-scene-object-strip=""
        role="group"
        aria-label="Scene items"
        onKeyDown={(event) => {
          event.stopPropagation();
          handleEditorUndoRedoShortcut(event);
        }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <span className="sc-app-creative-scene__object-strip-label">Items:</span>
        <div className="sc-app-creative-scene__object-chips">
          {scene.objects.map((object, index) => {
            const isSelected = selectedObjectId === object.id;
            const label = getSceneObjectDisplayLabel(object, index);
            return (
              <button
                key={object.id}
                ref={registerObjectChipEl(object.id)}
                type="button"
                className={
                  isSelected
                    ? "sc-app-creative-scene__object-chip sc-app-creative-scene__object-chip--selected"
                    : "sc-app-creative-scene__object-chip"
                }
                aria-pressed={isSelected}
                data-scene-object-chip={object.id}
                onClick={() => setSelection(isSelected ? null : object.id, null)}
              >
                <span className="sc-app-creative-scene__object-chip-kind">
                  {getSceneObjectKindLabel(object)}
                </span>
                <span className="sc-app-creative-scene__object-chip-name">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {activeImageAlerts.map((alert) => (
        <div
          key={alert.id}
          className="sc-app-creative-scene__error"
          data-creative-scene-image-error={alert.id}
          role="alert"
        >
          {alert.message}
        </div>
      ))}
      {validationError ? (
        <div
          className="sc-app-creative-scene__error"
          data-creative-scene-validation-error=""
          role="alert"
        >
          {validationError}
        </div>
      ) : null}

      {/* Contextual inspector for selected scene item */}
      {selectedObject ? (
        <CreativeSceneAuthoringInspector
          key={fieldSessionKey}
          sessionKey={sessionKey}
          sceneVersion={sceneResetVersion}
          getSceneVersion={getSceneResetVersion}
          scene={scene}
          selectedObject={selectedObject}
          selectedObjectIndex={selectedObjectIndex}
          selectedTriggerId={selectedTriggerId}
          onSelectTriggerId={setSelectedTriggerId}
          onSelectObject={(nextId) => setSelection(nextId, null)}
          onClose={handleCloseInspector}
          activeDraftBounds={activeDraftForSelected}
          renderRichPreview={(blocks) => <AuthoringRichBlocksPreview blocks={blocks} />}
          onUndoRedoShortcut={handleEditorUndoRedoShortcut}
          onOpenImagePicker={openImagePicker}
          onRemoveImage={handleRemoveImage}
          onUpdateObjectLabel={(objectId, patch) =>
            runWithLatestScene(
              (currentScene) => updateCreativeSceneObjectLabel(currentScene, objectId, patch),
              { inlineError: true },
            )
          }
          onUpdateHotspotDetails={(objectId, patch) =>
            runWithLatestScene(
              (currentScene) => updateCreativeSceneHotspotDetails(currentScene, objectId, patch),
              { inlineError: true },
            )
          }
          onUpdateContentText={(contentNodeId, nextContent) =>
            runWithLatestScene(
              (currentScene) =>
                updateCreativeSceneContentText(currentScene, contentNodeId, nextContent),
              { inlineError: true },
            )
          }
          onUpdateImageFit={(objectId, fit) =>
            runWithLatestScene(
              (currentScene) => updateCreativeSceneImageFit(currentScene, objectId, fit),
              { inlineError: true },
            )
          }
          onUpdateInitialVisibility={(objectId, visibility) =>
            runWithLatestScene(
              (currentScene) =>
                updateCreativeSceneObjectInitialVisibility(currentScene, objectId, visibility),
              { inlineError: true },
            )
          }
          onSetBounds={(objectId, patch) =>
            runWithLatestScene(
              (currentScene) => setCreativeSceneObjectBounds(currentScene, objectId, patch),
              { inlineError: true },
            )
          }
          onReorderLayer={(objectId, direction) =>
            runWithLatestScene(
              (currentScene) => reorderCreativeSceneObjectLayer(currentScene, objectId, direction),
              { inlineError: true },
            )
          }
          onReorderReadingOrder={(objectId, direction) =>
            runWithLatestScene(
              (currentScene) => reorderCreativeSceneReadingOrder(currentScene, objectId, direction),
              { inlineError: true },
            )
          }
          onUpdateTrigger={(triggerId, patch) =>
            runWithLatestScene(
              (currentScene) => updateCreativeSceneTrigger(currentScene, triggerId, patch),
              { inlineError: true },
            )
          }
          onCreateRevealTrigger={(sourceObjectId, targetObjectId) => {
            const committed = runWithLatestScene(
              (currentScene) =>
                createCreativeSceneRevealTrigger(currentScene, { sourceObjectId, targetObjectId }),
              { inlineError: true },
            );
            if (committed.ok) {
              const created = committed.scene.triggers.at(-1);
              if (created) setSelectedTriggerId(created.id);
            }
            return committed;
          }}
        />
      ) : null}

      <div
        className="sc-app-creative-scene__editor-grid"
        onKeyDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <AuthoringTextField
          key={`${fieldSessionKey}-title`}
          id={`${idPrefix}-title`}
          label="Scene title"
          value={scene.accessibleName}
          sceneVersion={sceneResetVersion}
          getSceneVersion={getSceneResetVersion}
          onCommit={(nextValue) =>
            runWithLatestScene(
              (currentScene) =>
                updateCreativeSceneMetadata(currentScene, { accessibleName: nextValue }),
              { inlineError: true },
            )
          }
        />
        <AuthoringTextField
          key={`${fieldSessionKey}-description`}
          id={`${idPrefix}-description`}
          label="Accessible description"
          value={scene.accessibleDescription}
          sceneVersion={sceneResetVersion}
          getSceneVersion={getSceneResetVersion}
          onCommit={(nextValue) =>
            runWithLatestScene(
              (currentScene) =>
                updateCreativeSceneMetadata(currentScene, { accessibleDescription: nextValue }),
              { inlineError: true },
            )
          }
        />
        {stageImage ? (
          <AuthoringTextField
            key={`${fieldSessionKey}-${stageImage.id}-image-alt`}
            id={`${idPrefix}-image-alt`}
            label="Stage image alt text"
            value={stageImage.alt ?? ""}
            sceneVersion={sceneResetVersion}
            getSceneVersion={getSceneResetVersion}
            onCommit={(nextValue) =>
              runWithLatestScene(
                (currentScene) =>
                  updateCreativeSceneObjectLabel(currentScene, stageImage.id, {
                    alt: nextValue,
                  }),
                { inlineError: true },
              )
            }
          />
        ) : null}
        {stageImage && (!stageImage.decorative || stageImage.accessibleName !== undefined) ? (
          <AuthoringTextField
            key={`${fieldSessionKey}-${stageImage.id}-image-accessible-name`}
            id={`${idPrefix}-image-accessible-name`}
            label="Stage image accessible name"
            value={stageImage.accessibleName ?? ""}
            sceneVersion={sceneResetVersion}
            getSceneVersion={getSceneResetVersion}
            onCommit={(nextValue) =>
              runWithLatestScene(
                (currentScene) =>
                  updateCreativeSceneObjectLabel(currentScene, stageImage.id, {
                    accessibleName: nextValue,
                  }),
                { inlineError: true },
              )
            }
          />
        ) : null}
      </div>

      {hotspots.length > 0 || contentObjects.length > 0 ? (
        <div
          className="sc-app-creative-scene__labels"
          onKeyDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <p className="sc-app-creative-scene__labels-heading">Editable scene labels</p>
          {hotspots.map((hotspot, index) => (
            <HotspotLabelRow
              key={`${fieldSessionKey}-${hotspot.id}`}
              idPrefix={`${idPrefix}-hotspot-${index}`}
              index={index}
              hotspot={hotspot}
              sceneVersion={sceneResetVersion}
              getSceneVersion={getSceneResetVersion}
              onCommit={(objectId, patch) =>
                runWithLatestScene(
                  (currentScene) => updateCreativeSceneObjectLabel(currentScene, objectId, patch),
                  { inlineError: true },
                )
              }
            />
          ))}
          {contentObjects.map((contentObject, index) => {
            const contentNode = contentNodeMap.get(contentObject.contentNodeId);
            if (!contentNode) return null;
            return (
              <ContentLabelRow
                key={`${fieldSessionKey}-${contentObject.id}-${contentObject.contentNodeId}`}
                idPrefix={`${idPrefix}-content-${index}`}
                index={index}
                contentObject={contentObject}
                document={contentNode.document}
                sceneVersion={sceneResetVersion}
                getSceneVersion={getSceneResetVersion}
                onCommitObjectLabel={(objectId, patch) =>
                  runWithLatestScene(
                    (currentScene) => updateCreativeSceneObjectLabel(currentScene, objectId, patch),
                    { inlineError: true },
                  )
                }
                onCommitContent={(contentNodeId, nextContent) =>
                  runWithLatestScene(
                    (currentScene) =>
                      updateCreativeSceneContentText(currentScene, contentNodeId, nextContent),
                    { inlineError: true },
                  )
                }
              />
            );
          })}
        </div>
      ) : null}

      <FilePickerModal
        open={activePickerSession !== null}
        onOpenChange={handlePickerOpenChange}
        kind="media"
        allowedMediaTypes={["image"]}
        defaultMediaType="image"
        title={
          activePickerSession?.targetImageId
            ? "Replace selected image"
            : stageImage
              ? "Replace stage image"
              : "Choose stage image"
        }
        onResolved={(selected) => handleMediaSelect(selected, activePickerSession?.token ?? null)}
      />
    </div>
  );
}

function AuthoringTextField({
  id,
  label,
  tag,
  value,
  sceneVersion,
  getSceneVersion,
  onCommit,
}: Readonly<{
  id: string;
  label: string;
  tag?: string | undefined;
  value: string;
  sceneVersion: number;
  getSceneVersion?: (() => number) | undefined;
  onCommit: (nextValue: string) => CreativeSceneCommitResult;
}>) {
  const [draft, setDraft] = useState(value);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const lastCommittedRef = useRef(value);
  const draftVersionRef = useRef(sceneVersion);
  const isDirtyRef = useRef(false);
  const errorId = `${id}-error`;

  useEffect(() => {
    const valueChanged = value !== lastCommittedRef.current;
    const versionAdvanced = sceneVersion !== draftVersionRef.current;
    if (!valueChanged && !versionAdvanced) return;
    lastCommittedRef.current = value;
    draftVersionRef.current = sceneVersion;
    isDirtyRef.current = false;
    setDraft(value);
    setFieldError(null);
  }, [value, sceneVersion]);

  const commitIfChanged = () => {
    if (getSceneVersion && getSceneVersion() !== draftVersionRef.current) {
      draftVersionRef.current = getSceneVersion();
      isDirtyRef.current = false;
      setDraft(lastCommittedRef.current);
      setFieldError(null);
      return;
    }
    if (draft === lastCommittedRef.current) {
      isDirtyRef.current = false;
      setFieldError(null);
      return;
    }
    const result = onCommit(draft);
    if (result.ok) {
      if (result.changed === false) {
        lastCommittedRef.current = value;
        setDraft(value);
      } else {
        lastCommittedRef.current = draft;
      }
      isDirtyRef.current = false;
      setFieldError(null);
    } else {
      setFieldError(result.message);
    }
  };

  return (
    <div className="sc-app-creative-scene__field">
      <div className="sc-app-creative-scene__field-label">
        <label htmlFor={id}>{label}</label>
        {tag ? (
          <span className="sc-app-creative-scene__field-tag" aria-hidden="true">
            {tag}
          </span>
        ) : null}
      </div>
      <input
        id={id}
        type="text"
        className={
          fieldError
            ? "sc-app-creative-scene__input sc-app-creative-scene__input--invalid"
            : "sc-app-creative-scene__input"
        }
        value={draft}
        aria-invalid={fieldError ? "true" : undefined}
        aria-describedby={fieldError ? errorId : undefined}
        onChange={(event) => {
          if (!isDirtyRef.current && getSceneVersion) {
            draftVersionRef.current = getSceneVersion();
          }
          isDirtyRef.current = true;
          setDraft(event.target.value);
          if (fieldError) setFieldError(null);
        }}
        onBlur={commitIfChanged}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commitIfChanged();
          } else if (event.key === "Escape") {
            event.preventDefault();
            isDirtyRef.current = false;
            setDraft(lastCommittedRef.current);
            setFieldError(null);
          }
        }}
      />
      {fieldError ? (
        <p
          id={errorId}
          className="sc-app-creative-scene__field-error"
          data-creative-scene-field-error=""
          data-creative-scene-validation-error=""
          role="alert"
        >
          {fieldError}
        </p>
      ) : null}
    </div>
  );
}

function HotspotLabelRow({
  idPrefix,
  index,
  hotspot,
  sceneVersion,
  getSceneVersion,
  onCommit,
}: Readonly<{
  idPrefix: string;
  index: number;
  hotspot: PortableSceneHotspotObjectV1;
  sceneVersion: number;
  getSceneVersion?: (() => number) | undefined;
  onCommit: (
    objectId: EmbeddedDataId,
    patch: { readonly accessibleName?: string; readonly badgeText?: string },
  ) => CreativeSceneCommitResult;
}>) {
  return (
    <div className="sc-app-creative-scene__label-row" data-scene-hotspot-editor={hotspot.id}>
      <AuthoringTextField
        id={`${idPrefix}-name`}
        label={`Hotspot ${index + 1} label`}
        value={hotspot.accessibleName}
        sceneVersion={sceneVersion}
        getSceneVersion={getSceneVersion}
        onCommit={(nextValue) => onCommit(hotspot.id, { accessibleName: nextValue })}
      />
      <AuthoringTextField
        id={`${idPrefix}-badge`}
        label={`Hotspot ${index + 1} badge`}
        value={hotspot.badgeText ?? ""}
        sceneVersion={sceneVersion}
        getSceneVersion={getSceneVersion}
        onCommit={(nextValue) => onCommit(hotspot.id, { badgeText: nextValue })}
      />
    </div>
  );
}

function ContentLabelRow({
  idPrefix,
  index,
  contentObject,
  document,
  sceneVersion,
  getSceneVersion,
  onCommitObjectLabel,
  onCommitContent,
}: Readonly<{
  idPrefix: string;
  index: number;
  contentObject: PortableSceneContentObjectV1;
  document: PortableSceneRichDocumentV1;
  sceneVersion: number;
  getSceneVersion?: (() => number) | undefined;
  onCommitObjectLabel: (
    objectId: EmbeddedDataId,
    patch: { readonly accessibleName?: string },
  ) => CreativeSceneCommitResult;
  onCommitContent: (
    contentNodeId: EmbeddedNodeId,
    nextContent: { readonly heading?: string; readonly body?: string },
  ) => CreativeSceneCommitResult;
}>) {
  const inspection = useMemo(() => inspectCreativeSceneContentDocument(document), [document]);
  const leadingHeadingBlock = document.content[0]?.type === "heading" ? document.content[0] : null;
  const bodyBlocks = leadingHeadingBlock ? document.content.slice(1) : document.content;

  return (
    <div
      className="sc-app-creative-scene__content-item"
      data-scene-content-editor={contentObject.contentNodeId}
      data-scene-content-object={contentObject.id}
    >
      <div className="sc-app-creative-scene__label-row">
        <AuthoringTextField
          id={`${idPrefix}-accessible-name`}
          label={`Content ${index + 1} accessible name`}
          value={contentObject.accessibleName}
          sceneVersion={sceneVersion}
          getSceneVersion={getSceneVersion}
          onCommit={(nextName) =>
            onCommitObjectLabel(contentObject.id, { accessibleName: nextName })
          }
        />
        {inspection.heading.editable ? (
          <AuthoringTextField
            id={`${idPrefix}-heading`}
            label={`${contentObject.accessibleName} heading`}
            tag={inspection.heading.level !== null ? `H${inspection.heading.level}` : undefined}
            value={inspection.heading.text}
            sceneVersion={sceneVersion}
            getSceneVersion={getSceneVersion}
            onCommit={(nextHeading) =>
              onCommitContent(contentObject.contentNodeId, { heading: nextHeading })
            }
          />
        ) : (
          <div className="sc-app-creative-scene__readonly" data-creative-scene-readonly-heading="">
            <div className="sc-app-creative-scene__readonly-header">
              <span>{`${contentObject.accessibleName} heading`}</span>
              <span className="sc-app-creative-scene__readonly-badge">
                {`H${inspection.heading.level} · Read-only`}
              </span>
            </div>
            {leadingHeadingBlock ? (
              <AuthoringRichBlocksPreview blocks={[leadingHeadingBlock]} />
            ) : null}
            <p className="sc-app-creative-scene__readonly-notice">
              Formatted leading heading is read-only here to preserve inline formatting without
              flattening.
            </p>
          </div>
        )}
      </div>

      {inspection.body.editable ? (
        <AuthoringTextField
          id={`${idPrefix}-body`}
          label={`${contentObject.accessibleName} note (${index + 1})`}
          value={inspection.body.text}
          sceneVersion={sceneVersion}
          getSceneVersion={getSceneVersion}
          onCommit={(nextBody) => onCommitContent(contentObject.contentNodeId, { body: nextBody })}
        />
      ) : (
        <div className="sc-app-creative-scene__readonly" data-creative-scene-readonly-body="">
          <div className="sc-app-creative-scene__readonly-header">
            <span>{`${contentObject.accessibleName} content (${index + 1})`}</span>
            <span className="sc-app-creative-scene__readonly-badge">Rich content · Read-only</span>
          </div>
          <AuthoringRichBlocksPreview blocks={bodyBlocks} />
          <p className="sc-app-creative-scene__readonly-notice">
            {`Rich content (${describeRichFeatures(inspection.body.features)}) is read-only here to preserve formatting and structure without flattening.`}
          </p>
        </div>
      )}
    </div>
  );
}
