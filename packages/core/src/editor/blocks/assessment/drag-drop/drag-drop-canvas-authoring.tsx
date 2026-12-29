import {
  ArrowsClockwiseIcon as ArrowsClockwise,
  CrosshairIcon as Crosshair,
  ImageIcon as ImagePlaceholder,
  PencilSimpleIcon as PencilSimple,
  PlusIcon as Plus,
  TrashIcon as Trash,
} from "@phosphor-icons/react";
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  MarkerPresetIdSchema,
  type DragDropCanvasData,
  type DragDropMarker,
  type DragDropPrivateAssessment,
  type EmbeddedDataId,
  type MarkerPresetId,
  type MarkerVisual,
  type SpatialPlacementCircle,
} from "@scaffold/contracts";

import {
  SpatialImageSurface,
  type SpatialImageSurfaceState,
} from "@/editor/assessment/shared/spatial";
import { DragDropMarkerPresetGlyph } from "@/editor/assessment/drag-drop/DragDropMarkerPresetGlyph";
import { MediaWorkspace } from "@/editor/media/presentation/MediaWorkspace";
import { MediaEmptyAction } from "@/ui/components/app/MediaEmptyAction/MediaEmptyAction";
import { CourseThemePortalBoundary } from "@/theme/course";
import { IconButton } from "@/ui/components/IconButton/IconButton";
import { Select, type SelectOption } from "@/ui/components/Select/Select";
import { iconMd, iconSm } from "@/ui/tokens/icon-sizes";

import { DragDropAuthoringWorkspace } from "./DragDropAuthoringWorkspace";

import "@/editor/assessment/drag-drop/DragDrop.css";

export const DRAG_DROP_MARKER_PRESETS = ["cross", "pin", "dot", "flag", "check"] as const;

const PRESET_LABELS: Record<MarkerPresetId, string> = {
  cross: "Cross",
  pin: "Pin",
  dot: "Dot",
  flag: "Flag",
  check: "Check",
};

const DEFAULT_MARKER_RADIUS = 8;
const MIN_MARKER_RADIUS = 1;
/* A draw released below this radius is treated as a click (creates nothing),
   matching the image-hotspot canvas. */
const MIN_DRAW_RADIUS = 2;
const MAX_MARKER_RADIUS = 50;
const DRAG_THRESHOLD_PX = 4;

function markerVisualOptions(includeCustom: boolean): readonly SelectOption[] {
  return [
    ...DRAG_DROP_MARKER_PRESETS.map((preset): SelectOption => ({
      value: preset,
      label: PRESET_LABELS[preset],
    })),
    ...(includeCustom ? [{ value: "custom", label: "Custom icon" } as const] : []),
  ];
}

const USE_DEFAULT_MARKER_OPTION: SelectOption = { value: "inherit", label: "Use default" };

export type DragDropAuthoringPresentation = "compact" | "bounded" | "full-slide" | "expanded";

interface DragDropAuthoringCanvasProps {
  readonly data: DragDropCanvasData;
  readonly assessment: DragDropPrivateAssessment;
  readonly imageSrc: string | null;
  readonly mediaError?: boolean;
  readonly presentation?: DragDropAuthoringPresentation;
  readonly onAnnounce?: ((message: string) => void) | undefined;
  readonly renderLiveRegion?: boolean;
  readonly onRequestBackground: () => void;
  readonly onRetryBackground?: () => void;
  readonly onRequestWorkspace?: (() => void) | undefined;
  readonly onCreateMarker: (
    draft: Readonly<{ label: string; visualOverride: MarkerVisual | null }>,
    geometry: SpatialPlacementCircle,
  ) => EmbeddedDataId | null;
  readonly onUpdateMarker: (
    markerId: EmbeddedDataId,
    patch: Partial<Pick<DragDropMarker, "label" | "visualOverride">>,
  ) => void;
  readonly onReorderMarkers: (markerIds: readonly EmbeddedDataId[]) => void;
  readonly onSetCorrectPlacement: (
    markerId: EmbeddedDataId,
    geometry: SpatialPlacementCircle,
  ) => void;
  readonly onDeleteMarker: (markerId: EmbeddedDataId) => void;
  readonly onSetDefaultMarkerVisual: (visual: MarkerVisual) => void;
  readonly onRequestCustomIcon?: (
    apply: (visual: Extract<MarkerVisual, { kind: "custom" }>) => void,
  ) => void;
  readonly customIconSrc?: (mediaId: string) => string | null;
}

type PointerInteraction =
  | Readonly<{ mode: "idle" }>
  | Readonly<{
      mode: "pressing";
      markerId: EmbeddedDataId | null;
      startClient: Readonly<{ x: number; y: number }>;
      startPoint: Readonly<{ x: number; y: number }>;
    }>
  | Readonly<{ mode: "drawing"; center: Readonly<{ x: number; y: number }> }>
  | Readonly<{ mode: "moving"; markerId: EmbeddedDataId }>
  | Readonly<{ mode: "resizing"; markerId: EmbeddedDataId }>;

/**
 * Canvas-first Drag and Drop authoring, mirroring the image-hotspot
 * architecture: direct manipulation on the image (drag to draw a zone, drag
 * to move, drag the ring handle to set tolerance), a floating icon
 * toolbar inline, and a MediaWorkspace canvas + inspector sidebar in
 * the expanded presentation. Marker details live in the inspector, on
 * demand — never as an always-visible form wall.
 */
export function DragDropAuthoringCanvas(props: DragDropAuthoringCanvasProps) {
  return (
    <DragDropAuthoringCanvasContent
      key={props.presentation === "bounded" ? "bounded" : "editable"}
      {...props}
    />
  );
}

function DragDropAuthoringCanvasContent({
  assessment,
  customIconSrc = () => null,
  data,
  imageSrc,
  mediaError = false,
  onAnnounce,
  onCreateMarker,
  onDeleteMarker,
  onReorderMarkers,
  onRequestBackground,
  onRequestCustomIcon,
  onRequestWorkspace,
  onRetryBackground,
  onSetCorrectPlacement,
  onSetDefaultMarkerVisual,
  onUpdateMarker,
  presentation = "compact",
  renderLiveRegion = true,
}: DragDropAuthoringCanvasProps) {
  const isExpanded = presentation === "expanded";
  const isBounded = presentation === "bounded";
  const surfaceState = useRef<SpatialImageSurfaceState | null>(null);
  const setSurfaceState = useCallback((state: SpatialImageSurfaceState | null) => {
    surfaceState.current = state;
  }, []);
  const fitStageRef = useRef<HTMLDivElement>(null);
  const fieldLabelId = useId();
  const [selectedId, setSelectedId] = useState<EmbeddedDataId | null>(() =>
    isExpanded ? (data.markers[0]?.id ?? null) : null,
  );
  const [armedRepositionId, setArmedRepositionId] = useState<EmbeddedDataId | null>(null);
  const [draftPlacement, setDraftPlacement] = useState<Readonly<{
    markerId: EmbeddedDataId;
    geometry: SpatialPlacementCircle;
  }> | null>(null);
  const [drawPreview, setDrawPreview] = useState<Readonly<{
    center: Readonly<{ x: number; y: number }>;
    radius: number;
  }> | null>(null);
  const [announcementState, setAnnouncementState] = useState("");
  const announce = onAnnounce ?? setAnnouncementState;
  const interaction = useRef<PointerInteraction>({ mode: "idle" });
  const markerListRef = useRef<HTMLOListElement>(null);

  const editable = !isBounded;
  const isInteracting = draftPlacement !== null || drawPreview !== null;
  const [selectionContext, setSelectionContext] = useState({ markers: data.markers, isExpanded });
  if (selectionContext.markers !== data.markers || selectionContext.isExpanded !== isExpanded) {
    setSelectionContext({ markers: data.markers, isExpanded });
    if (isExpanded && !data.markers.some((marker) => marker.id === selectedId)) {
      setSelectedId(data.markers[0]?.id ?? null);
    }
  }

  useEffect(() => {
    if (!isExpanded || !selectedId) return;
    const row = markerListRef.current?.querySelector<HTMLElement>(
      `[data-workspace-marker-id="${CSS.escape(selectedId)}"]`,
    );
    row?.scrollIntoView?.({ block: "nearest" });
  }, [isExpanded, selectedId]);

  if (data.image === null || data.imageAspectRatio === null || imageSrc === null || mediaError) {
    return (
      <DragDropEmptyState
        mediaError={mediaError}
        hasImage={data.image !== null}
        onRequestBackground={onRequestBackground}
        onRetryBackground={onRetryBackground}
      />
    );
  }

  const placements = draftPlacement
    ? assessment.correctPlacements.map((placement) =>
        placement.markerId === draftPlacement.markerId
          ? { markerId: placement.markerId, geometry: draftPlacement.geometry }
          : placement,
      )
    : assessment.correctPlacements;

  const placementFor = (markerId: EmbeddedDataId): SpatialPlacementCircle => {
    const placement = placements.find((candidate) => candidate.markerId === markerId);
    if (!placement) throw new Error(`Marker "${markerId}" is missing its correct placement.`);
    return placement.geometry;
  };

  const markerNumber = (markerId: EmbeddedDataId) =>
    data.markers.findIndex((marker) => marker.id === markerId) + 1;

  const markerName = (marker: DragDropMarker, index: number) =>
    marker.label.trim() || `Marker ${index + 1}`;

  const drawRadius = (
    center: Readonly<{ x: number; y: number }>,
    point: Readonly<{ x: number; y: number }>,
  ) => {
    const aspect = surfaceState.current?.aspectRatio ?? 1;
    const dx = point.x - center.x;
    const dy = (point.y - center.y) / (aspect || 1);
    // Unclamped below the draw minimum: the preview grows from 0 and the
    // release decides whether it is a real zone or a discarded click.
    return Math.min(MAX_MARKER_RADIUS, Math.hypot(dx, dy));
  };

  const createMarkerAt = (
    point: Readonly<{ x: number; y: number }>,
    radius: number = DEFAULT_MARKER_RADIUS,
  ) => {
    const label = `Marker ${data.markers.length + 1}`;
    const id = onCreateMarker(
      { label, visualOverride: null },
      {
        kind: "circle",
        centerX: point.x,
        centerY: point.y,
        radius,
      },
    );
    if (id) {
      setSelectedId(id);
      announce(`${label} placed. Drag it to fine-tune, or edit its details.`);
    }
    return id;
  };

  const addMarkerAtCenter = () => {
    const id = createMarkerAt({ x: 50, y: 50 });
    if (id && !editable && onRequestWorkspace) onRequestWorkspace();
    return id;
  };

  const commitDraftPlacement = () => {
    const draft = draftPlacement;
    setDraftPlacement(null);
    if (!draft) return;
    onSetCorrectPlacement(draft.markerId, draft.geometry);
    announce(`Marker ${markerNumber(draft.markerId)} updated.`);
  };

  // ── Pointer interaction: press → (threshold) → move/resize drafts,
  //    commit on release. A press that never crosses the threshold is a
  //    click: select a marker, or place a new/armed one on empty canvas.
  const onSurfacePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    // Stop ProseMirror from moving its selection (and scrolling to it)
    // when the canvas is operated.
    event.preventDefault();
    event.stopPropagation();
    if (!editable) return;
    const point = surfaceState.current?.pointFromClient({ x: event.clientX, y: event.clientY });
    if (!point) return;
    const target = event.target instanceof Element ? event.target : null;
    const markerElement = target?.closest("[data-authoring-marker-id]");
    const handleElement = target?.closest("[data-authoring-resize-handle]");
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is unavailable in some test environments.
    }
    if (handleElement && selectedId) {
      interaction.current = { mode: "resizing", markerId: selectedId };
      setDraftPlacement({ markerId: selectedId, geometry: placementFor(selectedId) });
      return;
    }
    const markerId =
      data.markers.find(
        (marker) => marker.id === markerElement?.getAttribute("data-authoring-marker-id"),
      )?.id ?? null;
    if (markerId || armedRepositionId) {
      interaction.current = {
        mode: "pressing",
        markerId,
        startClient: { x: event.clientX, y: event.clientY },
        startPoint: point,
      };
      return;
    }
    // Empty canvas → start drawing a new zone immediately, hotspot-style:
    // the ring grows from radius 0 under the pointer, and a release below
    // the minimum draw radius (a plain click) creates nothing.
    setSelectedId(null);
    interaction.current = { mode: "drawing", center: point };
    setDrawPreview({ center: point, radius: 0 });
  };

  const onSurfacePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = interaction.current;
    if (current.mode === "idle") return;
    const point = surfaceState.current?.pointFromClient({ x: event.clientX, y: event.clientY });
    if (!point) return;
    if (current.mode === "pressing") {
      if (!current.markerId) return;
      const dx = event.clientX - current.startClient.x;
      const dy = event.clientY - current.startClient.y;
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      interaction.current = { mode: "moving", markerId: current.markerId };
      setSelectedId(current.markerId);
      setDraftPlacement({
        markerId: current.markerId,
        geometry: { ...placementFor(current.markerId), centerX: point.x, centerY: point.y },
      });
      return;
    }
    if (current.mode === "drawing") {
      setDrawPreview({ center: current.center, radius: drawRadius(current.center, point) });
      return;
    }
    if (current.mode === "moving") {
      setDraftPlacement((draft) =>
        draft
          ? {
              markerId: draft.markerId,
              geometry: { ...draft.geometry, centerX: point.x, centerY: point.y },
            }
          : draft,
      );
      return;
    }
    setDraftPlacement((draft) => {
      if (!draft) return draft;
      const radius = Math.min(
        MAX_MARKER_RADIUS,
        Math.max(MIN_MARKER_RADIUS, Math.abs(point.x - draft.geometry.centerX)),
      );
      return { markerId: draft.markerId, geometry: { ...draft.geometry, radius } };
    });
  };

  const finishSurfacePointer = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const current = interaction.current;
    interaction.current = { mode: "idle" };
    if (current.mode === "idle") return;
    if (cancelled) {
      setDrawPreview(null);
      setDraftPlacement(null);
      return;
    }
    if (current.mode === "drawing") {
      const preview = drawPreview;
      setDrawPreview(null);
      // Below the draw minimum the press was a click — it deselected on the
      // way down and creates nothing, exactly like the hotspot canvas.
      if (preview && preview.radius >= MIN_DRAW_RADIUS) {
        createMarkerAt(preview.center, Math.max(preview.radius, MIN_MARKER_RADIUS));
      }
      return;
    }
    if (current.mode === "moving" || current.mode === "resizing") {
      commitDraftPlacement();
      return;
    }
    // A settled click.
    const point =
      surfaceState.current?.pointFromClient({ x: event.clientX, y: event.clientY }) ??
      current.startPoint;
    if (current.markerId) {
      setSelectedId(current.markerId);
      announce(`Marker ${markerNumber(current.markerId)} selected.`);
      return;
    }
    if (armedRepositionId) {
      const geometry = placementFor(armedRepositionId);
      onSetCorrectPlacement(armedRepositionId, {
        ...geometry,
        centerX: point.x,
        centerY: point.y,
      });
      announce(`Marker ${markerNumber(armedRepositionId)} repositioned.`);
      setArmedRepositionId(null);
    }
  };

  const onSurfacePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    finishSurfacePointer(event, false);
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Pointer capture is unavailable in some test environments.
    }
  };

  const onSurfacePointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    finishSurfacePointer(event, true);
  };

  const canvasToolbar = !isExpanded ? (
    <div
      role="toolbar"
      aria-label="Drag and Drop tools"
      className="sc-app-drag-drop-canvas-toolbar"
      hidden={isInteracting}
    >
      {editable ? (
        <>
          <DragDropAuthoringWorkspace.InlineAction
            label="Replace background image"
            intent="replace"
            onClick={onRequestBackground}
          >
            <ArrowsClockwise size={iconMd} aria-hidden />
          </DragDropAuthoringWorkspace.InlineAction>
          <DragDropAuthoringWorkspace.InlineAction
            data-drag-drop-add-marker=""
            label="Add marker"
            intent="add"
            onClick={addMarkerAtCenter}
          >
            <Plus size={iconMd} aria-hidden />
          </DragDropAuthoringWorkspace.InlineAction>
        </>
      ) : null}
      <DragDropAuthoringWorkspace.InlineAction
        label="Edit markers in expanded workspace"
        intent="edit"
        onClick={onRequestWorkspace}
      >
        <PencilSimple size={iconMd} aria-hidden />
      </DragDropAuthoringWorkspace.InlineAction>
    </div>
  ) : null;

  const canvasSurface = (
    <SpatialImageSurface
      src={imageSrc}
      alt={data.image.alt ?? ""}
      aspectRatioCssProperty="--sc-drag-drop-aspect-ratio"
      fitContainerRef={fitStageRef}
      className="sc-course-drag-drop-authoring-canvas"
      imageClassName="sc-course-drag-drop-authoring-image"
      surfaceProps={{
        role: "group",
        tabIndex: armedRepositionId ? 0 : -1,
        "aria-label": editable
          ? "Correct marker placement image. Drag on empty space to draw a marker zone; drag markers to move them."
          : "Correct marker placement preview",
        ...(editable
          ? {
              onPointerDown: onSurfacePointerDown,
              onPointerMove: onSurfacePointerMove,
              onPointerUp: onSurfacePointerUp,
              onPointerCancel: onSurfacePointerCancel,
              onLostPointerCapture: onSurfacePointerCancel,
            }
          : {}),
      }}
    >
      {(state) => {
        const { naturalSize } = state;
        return (
          <>
            <CommittedSpatialState state={state} setSurfaceState={setSurfaceState} />
            {!isBounded ? canvasToolbar : null}
            {naturalSize ? (
              <svg
                aria-hidden="true"
                className="sc-app-drag-drop-placement-overlay"
                focusable="false"
                preserveAspectRatio="none"
                viewBox={`0 0 ${naturalSize.width} ${naturalSize.height}`}
              >
                {placements.map((placement) => (
                  <g key={placement.markerId}>
                    <circle
                      className="sc-app-drag-drop-placement-zone__contrast"
                      data-selected={editable && placement.markerId === selectedId ? "" : undefined}
                      cx={(placement.geometry.centerX / 100) * naturalSize.width}
                      cy={(placement.geometry.centerY / 100) * naturalSize.height}
                      r={(placement.geometry.radius / 100) * naturalSize.width}
                      vectorEffect="non-scaling-stroke"
                    />
                    <circle
                      className="sc-app-drag-drop-placement-zone"
                      data-authoring-placement-zone=""
                      data-selected={editable && placement.markerId === selectedId ? "" : undefined}
                      cx={(placement.geometry.centerX / 100) * naturalSize.width}
                      cy={(placement.geometry.centerY / 100) * naturalSize.height}
                      r={(placement.geometry.radius / 100) * naturalSize.width}
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                ))}
                {drawPreview ? (
                  <g>
                    <circle
                      className="sc-app-drag-drop-placement-zone__contrast sc-app-drag-drop-placement-zone__contrast--preview"
                      cx={(drawPreview.center.x / 100) * naturalSize.width}
                      cy={(drawPreview.center.y / 100) * naturalSize.height}
                      r={(drawPreview.radius / 100) * naturalSize.width}
                      vectorEffect="non-scaling-stroke"
                    />
                    <circle
                      className="sc-app-drag-drop-placement-zone sc-app-drag-drop-placement-zone--preview"
                      cx={(drawPreview.center.x / 100) * naturalSize.width}
                      cy={(drawPreview.center.y / 100) * naturalSize.height}
                      r={(drawPreview.radius / 100) * naturalSize.width}
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                ) : null}
              </svg>
            ) : null}
            {placements.map((placement) => {
              const index = data.markers.findIndex((marker) => marker.id === placement.markerId);
              const marker = data.markers[index];
              if (!marker) return null;
              const selected = editable && marker.id === selectedId;
              return (
                <Fragment key={placement.markerId}>
                  <button
                    type="button"
                    className="sc-app-drag-drop-marker"
                    data-authoring-marker-id={placement.markerId}
                    data-selected={selected ? "" : undefined}
                    aria-label={`Marker ${index + 1}: ${markerName(marker, index)}${selected ? ", selected" : ""}`}
                    aria-pressed={selected}
                    style={markerOverlayStyle(
                      placement.geometry.centerX,
                      placement.geometry.centerY,
                    )}
                    onClick={(clickEvent) => {
                      clickEvent.preventDefault();
                      clickEvent.stopPropagation();
                      setSelectedId(marker.id);
                      announce(`Marker ${index + 1} selected.`);
                    }}
                  />
                  <span
                    className="sc-app-drag-drop-marker__paint"
                    data-authoring-marker-paint-id={placement.markerId}
                    data-selected={selected ? "" : undefined}
                    style={markerOverlayStyle(
                      placement.geometry.centerX,
                      placement.geometry.centerY,
                    )}
                    aria-hidden
                  >
                    <MarkerVisualView
                      visual={marker.visualOverride ?? data.defaultMarkerVisual}
                      customIconSrc={customIconSrc}
                    />
                    <span className="sc-app-drag-drop-marker__number">{index + 1}</span>
                  </span>
                </Fragment>
              );
            })}
            {editable &&
            selectedId &&
            placements.some(({ markerId }) => markerId === selectedId) ? (
              <span
                className="sc-app-drag-drop-resize-handle"
                data-authoring-resize-handle=""
                aria-hidden
                style={resizeHandleStyle(placementFor(selectedId))}
              />
            ) : null}
          </>
        );
      }}
    </SpatialImageSurface>
  );

  const stage = (
    <div
      ref={fitStageRef}
      className="sc-course-drag-drop-authoring-fit-stage"
      data-drag-drop-authoring-presentation={presentation}
      data-editable={editable ? "" : undefined}
      onMouseDown={(event) => {
        // Non-surface chrome inside the stage must not hand the event to
        // ProseMirror either.
        event.stopPropagation();
      }}
    >
      {canvasSurface}
      {isBounded ? canvasToolbar : null}
      {armedRepositionId ? (
        <p className="sc-app-drag-drop-placement-hint" role="status">
          Click the image to reposition marker {markerNumber(armedRepositionId)}. Press Escape to
          cancel.
        </p>
      ) : null}
    </div>
  );

  const liveRegion = renderLiveRegion ? (
    <span className="sc-sr-only" aria-live="polite" aria-atomic="true">
      {announcementState}
    </span>
  ) : null;

  if (!isExpanded) {
    return (
      <section
        className="sc-course-drag-drop-authoring-shell"
        aria-label="Drag and Drop authoring"
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === "Escape" && armedRepositionId) {
            event.stopPropagation();
            setArmedRepositionId(null);
            announce("Reposition cancelled.");
          }
        }}
      >
        <CourseThemePortalBoundary>{stage}</CourseThemePortalBoundary>
        {liveRegion}
      </section>
    );
  }

  const selectedIndex = data.markers.findIndex((marker) => marker.id === selectedId);

  return (
    <>
      <MediaWorkspace.Canvas
        aria-label="Drag and Drop workspace canvas"
        className="sc-app-drag-drop-workspace__canvas"
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === "Escape" && armedRepositionId) {
            event.stopPropagation();
            setArmedRepositionId(null);
            announce("Reposition cancelled.");
          }
        }}
      >
        {stage}
      </MediaWorkspace.Canvas>
      <MediaWorkspace.Sidebar
        aria-label="Marker details"
        className="sc-app-drag-drop-workspace__sidebar"
      >
        <MediaWorkspace.SidebarHeader
          title="Markers"
          description="Drag on the image to draw a marker zone. Select a row to edit its details."
          count={data.markers.length}
          countLabel={`${data.markers.length} total markers`}
        />
        <div className="sc-app-drag-drop-workspace__defaults">
          <span className="sc-app-drag-drop-workspace__field">
            <span id={`${fieldLabelId}-default-appearance`}>Default marker appearance</span>
            <Select
              aria-labelledby={`${fieldLabelId}-default-appearance`}
              value={
                data.defaultMarkerVisual.kind === "preset"
                  ? data.defaultMarkerVisual.preset
                  : "custom"
              }
              onChange={(next) => {
                if (next === "custom") {
                  onRequestCustomIcon?.(onSetDefaultMarkerVisual);
                } else {
                  onSetDefaultMarkerVisual({
                    kind: "preset",
                    preset: MarkerPresetIdSchema.parse(next),
                  });
                }
              }}
              options={markerVisualOptions(Boolean(onRequestCustomIcon))}
            />
          </span>
        </div>
        {data.markers.length > 0 ? (
          <MediaWorkspace.List
            ref={markerListRef}
            aria-label="Markers"
            className="sc-app-drag-drop-workspace__list"
          >
            {data.markers.map((marker, index) => {
              const selected = marker.id === selectedId;
              const summary = markerName(marker, index);
              return (
                <MediaWorkspace.Item
                  key={marker.id}
                  selected={selected}
                  data-workspace-marker-id={marker.id}
                  className="sc-app-drag-drop-workspace__item"
                >
                  <MediaWorkspace.ItemHeader>
                    <MediaWorkspace.ItemSelect
                      aria-label={`Select marker ${index + 1}: ${summary}`}
                      aria-pressed={selected}
                      onClick={() => setSelectedId(marker.id)}
                    >
                      <MediaWorkspace.ItemNumber aria-hidden>{index + 1}</MediaWorkspace.ItemNumber>
                      <span className="sc-app-drag-drop-workspace__row-preview" aria-hidden>
                        <MarkerVisualView
                          visual={marker.visualOverride ?? data.defaultMarkerVisual}
                          customIconSrc={customIconSrc}
                        />
                      </span>
                      <span className="sc-app-drag-drop-workspace__row-summary">{summary}</span>
                    </MediaWorkspace.ItemSelect>
                  </MediaWorkspace.ItemHeader>
                  {selected ? (
                    <MarkerRowEditor
                      fieldLabelId={fieldLabelId}
                      marker={marker}
                      index={index}
                      markerCount={data.markers.length}
                      placement={placementFor(marker.id)}
                      armedReposition={armedRepositionId === marker.id}
                      customIconSrc={customIconSrc}
                      onArmReposition={() => {
                        setArmedRepositionId((current) =>
                          current === marker.id ? null : marker.id,
                        );
                        announce(
                          armedRepositionId === marker.id
                            ? "Reposition cancelled."
                            : `Click the image to reposition ${summary}.`,
                        );
                      }}
                      onDelete={() => {
                        onDeleteMarker(marker.id);
                        announce(`${summary} deleted.`);
                      }}
                      onMove={(direction) => {
                        const target = index + direction;
                        if (target < 0 || target >= data.markers.length) return;
                        onReorderMarkers(move(data.markers, index, target));
                        announce(`${summary} moved ${direction === -1 ? "up" : "down"}.`);
                      }}
                      onRequestCustomIcon={
                        onRequestCustomIcon
                          ? () =>
                              onRequestCustomIcon((visual) =>
                                onUpdateMarker(marker.id, { visualOverride: visual }),
                              )
                          : undefined
                      }
                      onSetCorrectPlacement={onSetCorrectPlacement}
                      onUpdateMarker={onUpdateMarker}
                    />
                  ) : null}
                </MediaWorkspace.Item>
              );
            })}
          </MediaWorkspace.List>
        ) : (
          <MediaWorkspace.Empty className="sc-app-drag-drop-workspace__empty">
            <strong>No markers yet</strong>
            <span>Drag anywhere on the image to draw the first marker zone.</span>
            <MediaEmptyAction
              aria-label="Add first marker"
              icon={<Plus size={iconSm} aria-hidden />}
              label="Add first marker"
              onClick={addMarkerAtCenter}
            />
          </MediaWorkspace.Empty>
        )}
        <p className="sc-app-drag-drop-workspace__hint">
          {selectedIndex >= 0
            ? "Drag the selected marker to move it. Drag the ring handle to set its tolerance."
            : "The ring around each marker is the area that counts as correct."}
        </p>
      </MediaWorkspace.Sidebar>
      {liveRegion}
    </>
  );
}

function DragDropEmptyState({
  hasImage,
  mediaError,
  onRequestBackground,
  onRetryBackground,
}: {
  hasImage: boolean;
  mediaError: boolean;
  onRequestBackground: () => void;
  onRetryBackground?: (() => void) | undefined;
}) {
  return (
    <div className="sc-app-drag-drop-empty">
      <MediaEmptyAction
        aria-label={hasImage ? "Change background image" : "Add background image"}
        icon={<ImagePlaceholder size={iconSm} weight="regular" aria-hidden />}
        label={
          mediaError
            ? "The background image is unavailable"
            : hasImage
              ? "Change background image"
              : "Add background image"
        }
        onClick={mediaError && onRetryBackground ? onRetryBackground : onRequestBackground}
      />
      <p className="sc-app-drag-drop-empty__description">
        {mediaError
          ? "Retry the image or choose a replacement before placing markers."
          : "Upload an image, then drag on it to draw each marker zone learners will aim for."}
      </p>
      {mediaError && onRetryBackground ? (
        <button
          type="button"
          className="sc-app-drag-drop-empty__retry"
          onClick={onRequestBackground}
        >
          Choose a replacement image
        </button>
      ) : null}
    </div>
  );
}

function MarkerRowEditor({
  armedReposition,
  fieldLabelId,
  index,
  marker,
  markerCount,
  onArmReposition,
  onDelete,
  onMove,
  onRequestCustomIcon,
  onSetCorrectPlacement,
  onUpdateMarker,
  placement,
}: {
  armedReposition: boolean;
  fieldLabelId: string;
  index: number;
  marker: DragDropMarker;
  markerCount: number;
  placement: SpatialPlacementCircle;
  customIconSrc: (mediaId: string) => string | null;
  onArmReposition: () => void;
  onDelete: () => void;
  onMove: (direction: -1 | 1) => void;
  onRequestCustomIcon?: (() => void) | undefined;
  onSetCorrectPlacement: DragDropAuthoringCanvasProps["onSetCorrectPlacement"];
  onUpdateMarker: DragDropAuthoringCanvasProps["onUpdateMarker"];
}) {
  const [labelDraft, setLabelDraft] = useState(marker.label);
  const [radiusDraft, setRadiusDraft] = useState(String(placement.radius));

  const [previousLabel, setPreviousLabel] = useState(marker.label);
  if (marker.label !== previousLabel) {
    setPreviousLabel(marker.label);
    setLabelDraft(marker.label);
  }
  const [previousRadius, setPreviousRadius] = useState(placement.radius);
  if (placement.radius !== previousRadius) {
    setPreviousRadius(placement.radius);
    setRadiusDraft(String(placement.radius));
  }

  const commitLabel = () => {
    const next = labelDraft.trim();
    if (!next) {
      setLabelDraft(marker.label);
      return;
    }
    setLabelDraft(next);
    if (next !== marker.label) onUpdateMarker(marker.id, { label: next });
  };

  const commitRadius = () => {
    const next = Number(radiusDraft);
    if (!Number.isFinite(next) || next < MIN_MARKER_RADIUS || next > MAX_MARKER_RADIUS) {
      setRadiusDraft(String(placement.radius));
      return;
    }
    setRadiusDraft(String(next));
    if (next !== placement.radius) {
      onSetCorrectPlacement(marker.id, { ...placement, radius: next });
    }
  };

  const handleKey = (
    event: KeyboardEvent<HTMLInputElement>,
    commit: () => void,
    cancel: () => void,
  ) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    }
  };

  return (
    <div className="sc-app-drag-drop-workspace__row-editor">
      <label className="sc-app-drag-drop-workspace__field">
        Label
        <input
          className="sc-app-drag-drop-workspace__input"
          value={labelDraft}
          onBlur={commitLabel}
          onChange={(event) => setLabelDraft(event.target.value)}
          onKeyDown={(event) => handleKey(event, commitLabel, () => setLabelDraft(marker.label))}
        />
      </label>
      <span className="sc-app-drag-drop-workspace__field">
        <span id={`${fieldLabelId}-appearance-${marker.id}`}>Appearance</span>
        <Select
          aria-labelledby={`${fieldLabelId}-appearance-${marker.id}`}
          value={
            marker.visualOverride?.kind === "preset"
              ? marker.visualOverride.preset
              : marker.visualOverride?.kind === "custom"
                ? "custom"
                : "inherit"
          }
          onChange={(next) => {
            if (next === "inherit") {
              onUpdateMarker(marker.id, { visualOverride: null });
            } else if (next === "custom") {
              onRequestCustomIcon?.();
            } else {
              onUpdateMarker(marker.id, {
                visualOverride: { kind: "preset", preset: MarkerPresetIdSchema.parse(next) },
              });
            }
          }}
          options={[
            USE_DEFAULT_MARKER_OPTION,
            ...markerVisualOptions(Boolean(onRequestCustomIcon)),
          ]}
        />
      </span>
      <label className="sc-app-drag-drop-workspace__field">
        Tolerance (% of image width)
        <input
          className="sc-app-drag-drop-workspace__input"
          type="number"
          min={MIN_MARKER_RADIUS}
          max={MAX_MARKER_RADIUS}
          step="0.5"
          value={radiusDraft}
          onBlur={commitRadius}
          onChange={(event) => setRadiusDraft(event.target.value)}
          onKeyDown={(event) =>
            handleKey(event, commitRadius, () => setRadiusDraft(String(placement.radius)))
          }
        />
      </label>
      <div
        className="sc-app-drag-drop-workspace__row-actions"
        role="group"
        aria-label={`Actions for marker ${index + 1}`}
      >
        <IconButton
          aria-label={`Reposition marker ${index + 1} on the image`}
          aria-pressed={armedReposition}
          title="Reposition on image"
          size="md"
          variant="ghost"
          onClick={onArmReposition}
        >
          <Crosshair size={iconSm} aria-hidden />
        </IconButton>
        <IconButton
          aria-label={`Move marker ${index + 1} earlier`}
          title="Move earlier"
          size="md"
          variant="ghost"
          disabled={index === 0}
          onClick={() => onMove(-1)}
        >
          <span aria-hidden className="sc-app-drag-drop-workspace__order-glyph">
            ↑
          </span>
        </IconButton>
        <IconButton
          aria-label={`Move marker ${index + 1} later`}
          title="Move later"
          size="md"
          variant="ghost"
          disabled={index === markerCount - 1}
          onClick={() => onMove(1)}
        >
          <span aria-hidden className="sc-app-drag-drop-workspace__order-glyph">
            ↓
          </span>
        </IconButton>
        <IconButton
          aria-label={`Delete marker ${index + 1}`}
          title="Delete marker"
          size="md"
          variant="ghost"
          data-intent="delete"
          onClick={onDelete}
        >
          <Trash size={iconSm} aria-hidden />
        </IconButton>
      </div>
    </div>
  );
}

export function MarkerVisualView({
  customIconSrc,
  visual,
}: {
  visual: MarkerVisual;
  customIconSrc: (mediaId: string) => string | null;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  if (visual.kind === "custom") {
    const src = customIconSrc(visual.source.mediaId);
    if (src && !imageFailed) {
      return (
        <img
          className="sc-app-drag-drop-marker__visual"
          src={src}
          alt=""
          aria-hidden
          onError={() => setImageFailed(true)}
        />
      );
    }
    return (
      <span
        className="sc-app-drag-drop-marker__visual"
        role="img"
        aria-label="Custom marker icon unavailable"
        data-testid="custom-marker-fallback"
      >
        <DragDropMarkerPresetGlyph preset="dot" />
      </span>
    );
  }
  return (
    <span
      className="sc-app-drag-drop-marker__visual"
      data-marker-preset={visual.preset}
      aria-hidden
    >
      <DragDropMarkerPresetGlyph preset={visual.preset} />
    </span>
  );
}

function move(markers: readonly DragDropMarker[], from: number, to: number): EmbeddedDataId[] {
  const ids = markers.map(({ id }) => id);
  const [id] = ids.splice(from, 1);
  if (!id) throw new Error("Cannot reorder a missing Drag and Drop marker.");
  ids.splice(to, 0, id);
  return ids;
}

function markerOverlayStyle(x: number, y: number): CSSProperties & Record<`--${string}`, string> {
  return {
    "--sc-drag-drop-marker-x": `${x}%`,
    "--sc-drag-drop-marker-y": `${y}%`,
  };
}

function resizeHandleStyle(
  geometry: SpatialPlacementCircle,
): CSSProperties & Record<`--${string}`, string> {
  const handleX =
    geometry.centerX + geometry.radius <= 98
      ? geometry.centerX + geometry.radius
      : geometry.centerX - geometry.radius;
  return {
    "--sc-drag-drop-resize-handle-x": `${Math.min(100, Math.max(0, handleX))}%`,
    "--sc-drag-drop-resize-handle-y": `${geometry.centerY}%`,
  };
}

function CommittedSpatialState({
  state,
  setSurfaceState,
}: {
  state: SpatialImageSurfaceState;
  setSurfaceState: (state: SpatialImageSurfaceState | null) => void;
}) {
  useLayoutEffect(() => {
    setSurfaceState(state);
    return () => {
      setSurfaceState(null);
    };
  }, [state, setSurfaceState]);
  return null;
}
