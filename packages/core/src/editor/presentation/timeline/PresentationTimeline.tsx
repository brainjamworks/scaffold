import {
  isPresentationNarrationTranscriptStale,
  narrationAssetKey,
  type EmbeddedDataId,
  type EmbeddedNodeId,
  type TimelineActionV1,
} from "@scaffold/contracts";
import {
  MinusIcon as Minus,
  PauseIcon as Pause,
  PlayIcon as Play,
  PlusIcon as Plus,
} from "@phosphor-icons/react";
import type { Editor } from "@tiptap/core";
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
  type UIEvent,
  type WheelEvent,
} from "react";
import { createPortal } from "react-dom";

import { documentAuthoringPluginKey } from "@/document/authoring/document-authoring-storage";
import { Button } from "@/ui/components/Button/Button";
import { IconButton } from "@/ui/components/IconButton/IconButton";
import { iconXs } from "@/ui/tokens/icon-sizes";
import {
  setPresentationSurfaceDuration,
  updatePresentationAction,
  type NewPresentationTimelineAction,
  type PresentationAuthoringCommandError,
} from "@/editor/presentation/model";
import type {
  PresentationPreviewOperationError,
  PresentationPreviewSeekError,
} from "@/presentation/model";
import type { AuthorPreviewTransport } from "@/editor/shell/authoring/author-preview-session-controller";
import { BottomPanelSlotsContext } from "@/editor/shell/chrome/EditorBottomPanel";

import {
  PresentationActionEditor,
  presentPresentationAuthoringCommandError,
} from "./PresentationActionEditor";
import { PresentationNarrationControls } from "../narration/PresentationNarrationControls";
import { PresentationTranscriptEditor } from "../narration/PresentationTranscriptEditor";
import { PresentationNarrationLane } from "./PresentationNarrationLane";
import type { PresentationTimelineController } from "./presentation-timeline-controller";
import {
  PresentationTimelineNavigationSession,
  presentPresentationTimelineNavigationResult,
  type PresentationTimelineEditorNavigation,
} from "./presentation-timeline-navigation";
import type {
  PresentationTimelineProjection,
  PresentationTimelineRow,
} from "./presentation-timeline-projection";
import "./PresentationTimeline.css";

export interface PresentationTimelineProps {
  readonly controller: PresentationTimelineController;
  readonly projection: PresentationTimelineProjection;
  readonly ariaLabel?: string;
  readonly editor?: Editor;
  readonly navigation?: PresentationTimelineEditorNavigation;
  readonly preview?: {
    readonly transport: AuthorPreviewTransport;
    readonly surfaceId: EmbeddedNodeId;
    readonly active?: boolean;
    readonly onPreviewRequired?: () => void;
  };
}

const IDLE_PREVIEW_SNAPSHOT = Object.freeze({ status: "idle" as const });
const subscribeToNoPreview = () => () => undefined;
const getIdlePreviewSnapshot = () => IDLE_PREVIEW_SNAPSHOT;

export function PresentationTimeline({
  controller,
  projection,
  ariaLabel = "Presentation timeline",
  editor,
  navigation,
  preview,
}: PresentationTimelineProps) {
  const transcriptEditorId = useId();
  const transcriptOpenerRef = useRef<HTMLButtonElement>(null);
  const actionChooserRef = useRef<HTMLDetailsElement>(null);
  const actionChooserSummaryRef = useRef<HTMLElement>(null);
  const addEffectRef = useRef<HTMLSelectElement>(null);
  const timeViewportRef = useRef<HTMLDivElement>(null);
  const targetRowRefs = useRef(new Map<EmbeddedNodeId, HTMLDivElement>());
  const playheadCapture = useRef<{
    element: HTMLDivElement;
    pointerId: number;
  } | null>(null);
  const [collapsedTargetIds, setCollapsedTargetIds] = useState<ReadonlySet<EmbeddedNodeId>>(
    () => new Set(),
  );
  const [showAllTargets, setShowAllTargets] = useState(!editor);
  const [transcriptEditorOpen, setTranscriptEditorOpen] = useState(false);
  const [authoringError, setAuthoringError] = useState<PresentationAuthoringCommandError | null>(
    null,
  );
  const previewTransport = preview?.transport;
  const previewSurfaceId = preview?.surfaceId;
  const onPreviewRequired = preview?.onPreviewRequired;
  const previewActive = preview != null && preview.active !== false;
  const previewScope = useMemo(
    () => ({ previewTransport, previewSurfaceId, previewActive, surfaceId: projection.surfaceId }),
    [previewTransport, previewSurfaceId, previewActive, projection.surfaceId],
  );
  const [previewFeedback, setPreviewFeedback] = useState<{
    scope: typeof previewScope;
    error: PresentationPreviewUiError | null;
  } | null>(null);
  const previewError = previewFeedback?.scope === previewScope ? previewFeedback.error : null;
  const previewOperation = useRef(0);

  useLayoutEffect(() => {
    return () => {
      previewOperation.current += 1;
    };
  }, [previewScope]);
  useLayoutEffect(
    () => () => {
      const capture = playheadCapture.current;
      playheadCapture.current = null;
      if (capture?.element.hasPointerCapture(capture.pointerId)) {
        capture.element.releasePointerCapture(capture.pointerId);
      }
    },
    [controller, previewScope],
  );
  const [navigationStatus, setNavigationStatus] = useState<string | null>(null);
  const hasNarration = projection.narration !== null;
  const transcriptStale = projection.narration
    ? isPresentationNarrationTranscriptStale(projection.narration)
    : false;
  const transcriptCueCount = projection.narration?.transcript?.cues.length ?? 0;
  const transcriptSummary = transcriptStale
    ? transcriptCueCount === 0
      ? "Stale transcript · No cues"
      : "Surface audio · Stale transcript"
    : transcriptCueCount === 0
      ? "No transcript cues"
      : `Surface audio · ${transcriptCueCount} ${transcriptCueCount === 1 ? "cue" : "cues"}`;
  const transcriptOpenerLabel = transcriptStale
    ? "Edit narration transcript (stale)"
    : transcriptCueCount === 0
      ? "Add transcript cues for narration"
      : "Edit narration transcript";
  const effectiveTranscriptEditorOpen = Boolean(editor && hasNarration && transcriptEditorOpen);
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const previewStore = useMemo(
    () => ({
      subscribe: previewTransport
        ? previewTransport.subscribe.bind(previewTransport)
        : subscribeToNoPreview,
      getSnapshot: previewTransport
        ? previewTransport.getSnapshot.bind(previewTransport)
        : getIdlePreviewSnapshot,
    }),
    [previewTransport],
  );
  const previewSnapshot = useSyncExternalStore(
    previewStore.subscribe,
    previewStore.getSnapshot,
    previewStore.getSnapshot,
  );
  const currentSurfaceIsPlaying =
    previewSnapshot.status === "ready" &&
    previewSnapshot.surfaceId === preview?.surfaceId &&
    previewSnapshot.phase === "playing";
  const durationMs = projection.durationMs ?? 0;
  const playheadMs = Math.min(durationMs, snapshot.playheadDraftMs);
  const previousSurfaceIdRef = useRef(projection.surfaceId);
  const contentWidthPx = (durationMs / 1_000) * snapshot.pixelsPerSecond;
  const contentStyle: TimelineStyle = {
    "--sc-presentation-timeline-content-width": `${contentWidthPx}px`,
  };
  const rulerTicks = createRulerTicks(durationMs, snapshot.pixelsPerSecond);
  const { editDraft, pixelsPerSecond, selectedActionId, selectedTargetId } = snapshot;
  const actionChoices = useMemo(
    () => projection.rows.flatMap((row) => row.actions.map((action) => ({ row, action }))),
    [projection.rows],
  );
  const selectedActionRow = useMemo(
    () => actionChoices.find(({ action }) => action.id === selectedActionId)?.row,
    [actionChoices, selectedActionId],
  );
  const draftChoice = editDraft
    ? actionChoices.find(({ action }) => action.id === editDraft.actionId)
    : undefined;
  const draftFeedback =
    editDraft && draftChoice
      ? deriveDraftFeedback(editDraft, draftChoice.action, projection, pixelsPerSecond)
      : null;
  const rowById = useMemo(
    () => new Map(projection.rows.map((row) => [row.targetId, row])),
    [projection.rows],
  );
  const rowByIdRef = useRef(rowById);
  const editorRef = useRef(editor);
  useLayoutEffect(() => {
    rowByIdRef.current = rowById;
    editorRef.current = editor;
  }, [rowById, editor]);
  const activeNavigation = preview?.active === true ? null : (navigation ?? null);
  const [navigationScope, setNavigationScope] = useState({
    activeNavigation,
    controller,
    surfaceId: projection.surfaceId,
  });
  if (
    navigationScope.activeNavigation !== activeNavigation ||
    navigationScope.controller !== controller ||
    navigationScope.surfaceId !== projection.surfaceId
  ) {
    setNavigationScope({ activeNavigation, controller, surfaceId: projection.surfaceId });
    setNavigationStatus(null);
  }
  const navigationSessionRef = useRef<PresentationTimelineNavigationSession | null>(null);

  useLayoutEffect(() => {
    const session = new PresentationTimelineNavigationSession(activeNavigation);
    navigationSessionRef.current = session;
    return () => {
      session.dispose();
      if (navigationSessionRef.current === session) {
        navigationSessionRef.current = null;
      }
    };
  }, [activeNavigation, controller, projection.surfaceId]);

  const requestTargetNavigation = useCallback((targetId: EmbeddedNodeId): void => {
    const session = navigationSessionRef.current;
    if (!session) return;
    setNavigationStatus(null);
    void session.navigateToTarget(targetId).then((outcome) => {
      if (outcome.kind !== "settled" || navigationSessionRef.current !== session) return;
      setNavigationStatus(
        presentPresentationTimelineNavigationResult(outcome.result, (id) =>
          resolveNavigationTargetLabel(id, rowByIdRef.current, editorRef.current),
        ),
      );
    });
  }, []);
  const ownerTargetIds = useMemo(
    () =>
      new Set(
        projection.rows.flatMap(({ parentTargetId }) =>
          parentTargetId === null ? [] : [parentTargetId],
        ),
      ),
    [projection.rows],
  );
  const visibleRows = useMemo(() => {
    const rows = visiblePresentationTimelineRows(projection.rows, rowById, collapsedTargetIds);
    return showAllTargets
      ? rows
      : rows.filter((row) => row.actions.length > 0 || row.targetId === snapshot.selectedTargetId);
  }, [collapsedTargetIds, projection.rows, rowById, showAllTargets, snapshot.selectedTargetId]);
  const [selection, setSelection] = useState({ rowById, targetId: snapshot.selectedTargetId });
  if (selection.rowById !== rowById || selection.targetId !== snapshot.selectedTargetId) {
    const targetId = snapshot.selectedTargetId;
    setSelection({ rowById, targetId });
    if (targetId) {
      const ancestors = presentationTimelineAncestorIds(targetId, rowById);
      if (ancestors.some((id) => collapsedTargetIds.has(id))) {
        const next = new Set(collapsedTargetIds);
        for (const id of ancestors) next.delete(id);
        setCollapsedTargetIds(next);
      }
    }
  }

  useEffect(() => {
    const selectedTargetId = snapshot.selectedTargetId;
    if (!selectedTargetId || !visibleRows.some(({ targetId }) => targetId === selectedTargetId)) {
      return;
    }
    targetRowRefs.current.get(selectedTargetId)?.scrollIntoView?.({ block: "nearest" });
  }, [collapsedTargetIds, snapshot.selectedTargetId, visibleRows]);

  useEffect(() => {
    if (previousSurfaceIdRef.current !== projection.surfaceId) {
      controller.setSurface(projection);
      previousSurfaceIdRef.current = projection.surfaceId;
      return;
    }
    controller.reconcileContent(projection);
  }, [controller, projection]);

  useEffect(() => {
    const viewport = timeViewportRef.current;
    if (viewport && viewport.scrollLeft !== snapshot.viewportLeftPx) {
      viewport.scrollLeft = snapshot.viewportLeftPx;
    }
  }, [snapshot.viewportLeftPx]);

  useEffect(() => {
    if (
      previewSnapshot.status === "ready" &&
      previewSnapshot.surfaceId === projection.surfaceId &&
      previewSnapshot.phase !== "awaiting-start"
    ) {
      controller.setPlayheadDraft(previewSnapshot.currentTimeMs, durationMs);
    }
  }, [controller, durationMs, previewSnapshot, projection.surfaceId]);

  useEffect(() => {
    const viewport = timeViewportRef.current;
    if (!viewport) return;

    const updateGeometry = () => {
      const viewportWidthPx = viewport.clientWidth;
      if (viewportWidthPx <= 0) return;
      const current = controller.getSnapshot();
      const geometry = { durationMs, viewportWidthPx };
      if (current.zoomMode === "fit") controller.fit(geometry);
      else controller.setViewportLeft(current.viewportLeftPx, geometry);
    };

    updateGeometry();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateGeometry);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [controller, durationMs]);

  function viewportGeometry() {
    const viewportWidthPx = timeViewportRef.current?.clientWidth ?? 0;
    return viewportWidthPx > 0 ? { durationMs, viewportWidthPx } : null;
  }

  function zoomAtCentre(scale: number): void {
    const geometry = viewportGeometry();
    if (!geometry) return;
    controller.zoomAtPointer({
      ...geometry,
      pointerX: geometry.viewportWidthPx / 2,
      requestedPixelsPerSecond: snapshot.pixelsPerSecond * scale,
    });
  }

  function fitTimeline(): void {
    const geometry = viewportGeometry();
    if (geometry) controller.fit(geometry);
  }

  function handleScroll(event: UIEvent<HTMLDivElement>): void {
    const geometry = viewportGeometry();
    if (geometry) controller.setViewportLeft(event.currentTarget.scrollLeft, geometry);
  }

  function handleWheel(event: WheelEvent<HTMLDivElement>): void {
    if (!event.ctrlKey && !event.metaKey) return;
    const geometry = viewportGeometry();
    if (!geometry) return;
    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    controller.zoomAtPointer({
      ...geometry,
      pointerX: event.clientX - bounds.left,
      requestedPixelsPerSecond: snapshot.pixelsPerSecond * Math.exp(-event.deltaY * 0.002),
    });
  }

  function seekPlayheadFromPointer(event: PointerEvent<HTMLDivElement>): void {
    const bounds = event.currentTarget.getBoundingClientRect();
    const timeMs = ((event.clientX - bounds.left) / snapshot.pixelsPerSecond) * 1_000;
    setPlayhead(Math.max(0, timeMs));
  }

  const setPlayhead = useCallback(
    (timeMs: number): void => {
      const nextTimeMs = Math.round(Math.min(durationMs, Math.max(0, timeMs)));
      controller.setPlayheadDraft(nextTimeMs, durationMs);
      if (!previewTransport || previewSurfaceId === undefined) return;
      if (!previewActive) {
        onPreviewRequired?.();
        return;
      }
      const operation = ++previewOperation.current;
      void previewTransport.seek(previewSurfaceId, nextTimeMs).then((result) => {
        if (operation !== previewOperation.current) return;
        if (result.isErr()) {
          setPreviewFeedback({ scope: previewScope, error: result.error });
        } else if (result.value.kind === "applied") {
          setPreviewFeedback(null);
        }
      });
    },
    [
      controller,
      durationMs,
      onPreviewRequired,
      previewActive,
      previewScope,
      previewSurfaceId,
      previewTransport,
    ],
  );

  function togglePreviewPlayback(): void {
    if (!preview) return;
    if (preview.active === false) {
      preview.onPreviewRequired?.();
      return;
    }
    previewOperation.current += 1;
    const result = currentSurfaceIsPlaying
      ? preview.transport.pause(preview.surfaceId)
      : preview.transport.play(preview.surfaceId);
    setPreviewFeedback({ scope: previewScope, error: result.isErr() ? result.error : null });
  }

  function setSurfaceDuration(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!editor) return;
    const result = setPresentationSurfaceDuration({
      editor,
      surfaceId: projection.surfaceId,
      durationMs: Number(new FormData(event.currentTarget).get("surfaceDurationMs")),
    });
    setAuthoringError(result.isErr() ? result.error : null);
  }

  const toggleTargetCollapsed = useCallback((targetId: EmbeddedNodeId): void => {
    setCollapsedTargetIds((current) => {
      const next = new Set(current);
      if (next.has(targetId)) next.delete(targetId);
      else next.add(targetId);
      return next;
    });
  }, []);

  function handlePlayheadPointerDown(event: PointerEvent<HTMLDivElement>): void {
    if (event.button !== 0 || playheadCapture.current) return;
    event.preventDefault();
    playheadCapture.current = { element: event.currentTarget, pointerId: event.pointerId };
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    seekPlayheadFromPointer(event);
  }

  function handlePlayheadPointerMove(event: PointerEvent<HTMLDivElement>): void {
    if (playheadCapture.current?.pointerId !== event.pointerId) return;
    seekPlayheadFromPointer(event);
  }

  function handlePlayheadPointerUp(event: PointerEvent<HTMLDivElement>): void {
    if (playheadCapture.current?.pointerId !== event.pointerId) return;
    endPlayheadGesture(event);
    event.currentTarget.releasePointerCapture(event.pointerId);
  }

  function endPlayheadGesture(event: PointerEvent<HTMLDivElement>): void {
    if (playheadCapture.current?.pointerId === event.pointerId) {
      playheadCapture.current = null;
    }
  }

  const slots = useContext(BottomPanelSlotsContext);
  const headerActions = (
    <div className="sc-presentation-timeline-toolbar-controls">
      {preview ? (
        <IconButton
          size="sm"
          aria-label={currentSurfaceIsPlaying ? "Pause preview" : "Play preview"}
          onClick={togglePreviewPlayback}
        >
          {currentSurfaceIsPlaying ? (
            <Pause size={iconXs} aria-hidden />
          ) : (
            <Play size={iconXs} aria-hidden />
          )}
        </IconButton>
      ) : null}
      <span className="sc-presentation-timeline-time-readout" aria-hidden="true">
        {(playheadMs / 1_000).toFixed(1)}s / {(durationMs / 1_000).toFixed(1)}s
      </span>
      {editor ? (
        <form
          key={`${projection.surfaceId}:${durationMs}`}
          className="sc-presentation-timeline-duration-control"
          onSubmit={setSurfaceDuration}
        >
          <label>
            <span>Duration</span>
            <input
              aria-label="Surface duration (ms)"
              name="surfaceDurationMs"
              type="number"
              min={0}
              step={1}
              defaultValue={durationMs}
            />
          </label>
          <Button aria-label="Set duration" size="sm" type="submit">
            Set
          </Button>
        </form>
      ) : null}
      {editor ? (
        <PresentationNarrationControls
          key={projection.surfaceId}
          editor={editor}
          surfaceId={projection.surfaceId}
          narration={projection.narration}
        />
      ) : null}
      <div className="sc-presentation-timeline-zoom-controls">
        <Button size="sm" variant="ghost" onClick={fitTimeline}>
          Fit timeline
        </Button>
        <IconButton size="sm" aria-label="Zoom out" onClick={() => zoomAtCentre(0.8)}>
          <Minus size={iconXs} />
        </IconButton>
        <IconButton size="sm" aria-label="Zoom in" onClick={() => zoomAtCentre(1.25)}>
          <Plus size={iconXs} />
        </IconButton>
      </div>
    </div>
  );
  const statusContent =
    authoringError || previewError || navigationStatus ? (
      <>
        {authoringError ? (
          <p className="sc-presentation-timeline-authoring-error" role="alert">
            {presentPresentationAuthoringCommandError(authoringError)}
          </p>
        ) : null}
        {previewError ? (
          <p className="sc-presentation-timeline-authoring-error" role="alert">
            {presentPresentationPreviewError(previewError)}
          </p>
        ) : null}
        {navigationStatus ? (
          <p className="sc-presentation-timeline-navigation-status" role="status">
            {navigationStatus}
          </p>
        ) : null}
      </>
    ) : null;

  function handlePlayheadKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const stepMs = event.shiftKey ? 1_000 : 100;
    let nextTimeMs: number;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowDown":
        nextTimeMs = playheadMs - stepMs;
        break;
      case "ArrowRight":
      case "ArrowUp":
        nextTimeMs = playheadMs + stepMs;
        break;
      case "Home":
        nextTimeMs = 0;
        break;
      case "End":
        nextTimeMs = durationMs;
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    setPlayhead(nextTimeMs);
  }

  const selectTimelineAction = useCallback(
    (actionId: EmbeddedDataId, targetId: EmbeddedNodeId): boolean => {
      setTranscriptEditorOpen(false);
      const outcome = controller.selectAction(actionId, targetId);
      if (outcome.kind !== "action-selected") return false;
      requestTargetNavigation(targetId);
      return true;
    },
    [controller, requestTargetNavigation],
  );

  const targetOptions = useMemo(
    () =>
      projection.rows
        .filter(
          (row) =>
            row.capabilities.visualActionIds.length > 0 ||
            row.capabilities.reconstructableCommandTypes.length > 0 ||
            row.semanticKind === "surface",
        )
        .map((row) => (
          <option key={row.targetId} value={row.targetId}>
            {row.label}
          </option>
        )),
    [projection.rows],
  );
  const choiceButtons = useMemo(
    () =>
      actionChoices.map(({ row, action }, index) => (
        <li key={action.id}>
          <Button
            size="sm"
            variant="ghost"
            aria-pressed={selectedActionId === action.id}
            onClick={() => {
              if (!selectTimelineAction(action.id, row.targetId)) return;
              setPlayhead(action.atMs);
              if (actionChooserRef.current) {
                actionChooserRef.current.open = false;
              }
              actionChooserSummaryRef.current?.focus();
            }}
          >
            {index + 1}. {labelForAction(action)} at {action.atMs} ms on {row.label}
          </Button>
        </li>
      )),
    [actionChoices, selectTimelineAction, selectedActionId, setPlayhead],
  );
  const targetLabels = useMemo(
    () =>
      visibleRows.map((row) => (
        <TimelineTargetLabel
          key={row.targetId}
          row={row}
          expanded={selectedTargetId === row.targetId}
          hasChildren={showAllTargets && ownerTargetIds.has(row.targetId)}
          collapsed={collapsedTargetIds.has(row.targetId)}
          rowRef={(element) => {
            if (element) targetRowRefs.current.set(row.targetId, element);
            else targetRowRefs.current.delete(row.targetId);
          }}
          onSelect={() => {
            setTranscriptEditorOpen(false);
            const outcome = controller.selectTarget(row.targetId);
            if (outcome.kind === "target-selected") {
              requestTargetNavigation(row.targetId);
            }
          }}
          onToggleCollapsed={() => toggleTargetCollapsed(row.targetId)}
        />
      )),
    [
      collapsedTargetIds,
      controller,
      ownerTargetIds,
      requestTargetNavigation,
      selectedTargetId,
      showAllTargets,
      toggleTargetCollapsed,
      visibleRows,
    ],
  );
  const actionLanes = useMemo(
    () =>
      visibleRows.map((row) => (
        <TimelineActionLane
          key={row.targetId}
          row={row}
          expanded={selectedTargetId === row.targetId}
          pixelsPerSecond={pixelsPerSecond}
          selectedActionId={row === selectedActionRow ? selectedActionId : null}
          editDraft={row === draftChoice?.row ? editDraft : null}
          controller={controller}
          durationMs={durationMs}
          surfaceId={projection.surfaceId}
          editor={editor}
          onSelectAction={selectTimelineAction}
          onCommandError={setAuthoringError}
        />
      )),
    [
      controller,
      draftChoice?.row,
      durationMs,
      editDraft,
      editor,
      pixelsPerSecond,
      projection.surfaceId,
      selectTimelineAction,
      selectedActionId,
      selectedActionRow,
      selectedTargetId,
      visibleRows,
    ],
  );

  function focusAfterActionDeletion(targetId: EmbeddedNodeId): void {
    const target = targetRowRefs.current
      .get(targetId)
      ?.querySelector<HTMLButtonElement>(".sc-presentation-timeline-target");
    (target ?? addEffectRef.current)?.focus();
  }

  return (
    <section
      className="sc-presentation-timeline"
      data-authoring={Boolean(editor)}
      aria-label={ariaLabel}
    >
      {slots ? (
        slots.headerActions ? (
          createPortal(headerActions, slots.headerActions)
        ) : null
      ) : (
        <header className="sc-presentation-timeline-toolbar">{headerActions}</header>
      )}
      <div className="sc-presentation-timeline-canvas">
        <div className="sc-presentation-timeline-track-tools">
          {editor ? (
            <>
              <select
                ref={addEffectRef}
                aria-label="Add effect to"
                value=""
                onChange={(event) => {
                  const target = projection.rows.find(
                    (row) => row.targetId === event.currentTarget.value,
                  );
                  if (!target) return;
                  setTranscriptEditorOpen(false);
                  const outcome = controller.selectTarget(target.targetId);
                  if (outcome.kind === "target-selected") {
                    requestTargetNavigation(target.targetId);
                  }
                }}
              >
                <option value="" disabled>
                  Add effect…
                </option>
                {targetOptions}
              </select>
              <Button
                size="sm"
                variant="ghost"
                aria-pressed={showAllTargets}
                onClick={() => setShowAllTargets(!showAllTargets)}
              >
                All targets
              </Button>
            </>
          ) : null}
          {actionChoices.length > 0 ? (
            <details ref={actionChooserRef} className="sc-presentation-timeline-action-chooser">
              <summary ref={actionChooserSummaryRef}>Choose action</summary>
              <ol aria-label="Timeline actions">{choiceButtons}</ol>
            </details>
          ) : null}
          <TimelineExactSeek
            key={projection.surfaceId}
            playheadMs={playheadMs}
            durationMs={durationMs}
            onSeek={setPlayhead}
          />
        </div>
        <div className="sc-presentation-timeline-ruler-row">
          <div className="sc-presentation-timeline-gutter-heading">Targets</div>
          <div
            ref={timeViewportRef}
            className="sc-presentation-timeline-time-viewport"
            onScroll={handleScroll}
            onWheel={handleWheel}
          >
            <div
              className="sc-presentation-timeline-ruler"
              style={contentStyle}
              role="slider"
              tabIndex={0}
              aria-label="Timeline playhead"
              aria-valuemin={0}
              aria-valuemax={durationMs}
              aria-valuenow={playheadMs}
              aria-valuetext={formatPlayheadValue(playheadMs, durationMs)}
              onKeyDown={handlePlayheadKeyDown}
              onLostPointerCapture={endPlayheadGesture}
              onPointerCancel={endPlayheadGesture}
              onPointerDown={handlePlayheadPointerDown}
              onPointerMove={handlePlayheadPointerMove}
              onPointerUp={handlePlayheadPointerUp}
            >
              {rulerTicks.map((timeMs) => (
                <span
                  key={timeMs}
                  className="sc-presentation-timeline-ruler-tick"
                  data-end={timeMs === durationMs}
                  data-time-ms={timeMs}
                  style={{ left: timeToPixels(timeMs, snapshot.pixelsPerSecond) }}
                >
                  <span>{formatRulerTime(timeMs)}</span>
                </span>
              ))}
              <span
                className="sc-presentation-timeline-ruler-playhead"
                style={{ left: timeToPixels(playheadMs, snapshot.pixelsPerSecond) }}
              />
            </div>
          </div>
        </div>
        <div className="sc-presentation-timeline-row-scroll">
          <div className="sc-presentation-timeline-labels">
            {projection.narration ? (
              <div
                className="sc-presentation-timeline-target-row"
                data-transcript-stale={transcriptStale ? "true" : undefined}
              >
                {editor ? (
                  <button
                    type="button"
                    className="sc-presentation-timeline-target"
                    ref={transcriptOpenerRef}
                    aria-label={transcriptOpenerLabel}
                    aria-describedby={`${transcriptEditorId}-summary`}
                    aria-expanded={effectiveTranscriptEditorOpen}
                    aria-controls={effectiveTranscriptEditorOpen ? transcriptEditorId : undefined}
                    onClick={() => setTranscriptEditorOpen((open) => !open)}
                  >
                    <span className="sc-presentation-timeline-target-label">
                      {transcriptCueCount === 0 && !transcriptStale
                        ? "Add transcript cues"
                        : "Narration"}
                    </span>
                    <span
                      id={`${transcriptEditorId}-summary`}
                      className="sc-presentation-timeline-target-summary"
                    >
                      {transcriptSummary}
                    </span>
                  </button>
                ) : (
                  <div className="sc-presentation-timeline-target">
                    <span className="sc-presentation-timeline-target-label">Narration</span>
                    <span className="sc-presentation-timeline-target-summary">
                      {transcriptSummary}
                    </span>
                  </div>
                )}
              </div>
            ) : null}
            {targetLabels}
          </div>
          <div className="sc-presentation-timeline-lane-window" onWheel={handleWheel}>
            <div
              className="sc-presentation-timeline-lanes"
              style={{
                ...contentStyle,
                transform: `translateX(-${snapshot.viewportLeftPx}px)`,
              }}
            >
              <span
                className="sc-presentation-timeline-lane-playhead"
                style={{ left: timeToPixels(playheadMs, snapshot.pixelsPerSecond) }}
              />
              {draftFeedback ? (
                <>
                  {draftFeedback.alignmentMs === null ? null : (
                    <span
                      aria-hidden="true"
                      className="sc-presentation-timeline-alignment-guide"
                      style={{
                        left: timeToPixels(draftFeedback.alignmentMs, snapshot.pixelsPerSecond),
                      }}
                    />
                  )}
                  {draftFeedback.overlaps.map(({ actionId, startMs, endMs }) => (
                    <span
                      key={actionId}
                      aria-hidden="true"
                      className="sc-presentation-timeline-overlap-indicator"
                      style={{
                        left: timeToPixels(startMs, snapshot.pixelsPerSecond),
                        width: timeToPixels(endMs - startMs, snapshot.pixelsPerSecond),
                      }}
                    />
                  ))}
                </>
              ) : null}
              {projection.narration ? (
                <PresentationNarrationLane
                  key={
                    projection.narration.source.mode === "managed"
                      ? projection.narration.source.mediaId
                      : projection.narration.source.src
                  }
                  source={projection.narration.source}
                  transcript={projection.narration.transcript ?? null}
                  transcriptStale={transcriptStale}
                  pixelsPerSecond={snapshot.pixelsPerSecond}
                />
              ) : null}
              {actionLanes}
            </div>
          </div>
        </div>
        {visibleRows.length === 0 ? (
          <p className="sc-presentation-timeline-empty">Add an effect to start the sequence.</p>
        ) : null}
      </div>
      {editor && effectiveTranscriptEditorOpen && projection.narration ? (
        <PresentationTranscriptEditor
          key={`${projection.surfaceId}:${narrationAssetKey(projection.narration.source)}`}
          editor={editor}
          surfaceId={projection.surfaceId}
          durationMs={durationMs}
          narration={projection.narration}
          playheadMs={playheadMs}
          onSeek={setPlayhead}
          id={transcriptEditorId}
          onClose={() => {
            transcriptOpenerRef.current?.focus();
            setTranscriptEditorOpen(false);
          }}
        />
      ) : editor && snapshot.selectedTargetId ? (
        <PresentationActionEditor
          editor={editor}
          controller={controller}
          projection={projection}
          onActionDeleted={focusAfterActionDeletion}
        />
      ) : editor ? (
        <aside className="sc-presentation-action-editor-empty">
          Select an effect to edit its timing and motion, or add one to the sequence.
        </aside>
      ) : null}
      {statusContent && slots?.status ? (
        createPortal(statusContent, slots.status)
      ) : statusContent ? (
        <div className="sc-presentation-timeline-status">{statusContent}</div>
      ) : null}
    </section>
  );
}

function TimelineExactSeek({
  playheadMs,
  durationMs,
  onSeek,
}: {
  readonly playheadMs: number;
  readonly durationMs: number;
  readonly onSeek: (timeMs: number) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);

  function seek(input: HTMLInputElement): void {
    if (!input.reportValidity()) return;
    onSeek(input.valueAsNumber);
    setDraft(null);
  }

  return (
    <div className="sc-presentation-timeline-seek-control">
      <label>
        <span>Playhead time (ms)</span>
        <input
          ref={inputRef}
          name="playheadTimeMs"
          type="number"
          inputMode="numeric"
          required
          min={0}
          max={durationMs}
          step={1}
          value={draft ?? playheadMs}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.stopPropagation();
            seek(event.currentTarget);
          }}
        />
      </label>
      <Button
        size="sm"
        type="button"
        aria-label="Seek to time"
        onClick={() => {
          if (inputRef.current) seek(inputRef.current);
        }}
      >
        Seek
      </Button>
    </div>
  );
}

type PresentationPreviewUiError = PresentationPreviewOperationError | PresentationPreviewSeekError;

function resolveNavigationTargetLabel(
  id: EmbeddedNodeId,
  rowById: ReadonlyMap<EmbeddedNodeId, PresentationTimelineRow>,
  editor: Editor | undefined,
): string | null {
  const rowLabel = rowById.get(id)?.label;
  if (rowLabel) return rowLabel;
  if (!editor?.state) return null;
  return (
    documentAuthoringPluginKey.getState(editor.state)?.documentTree.getSnapshot().itemById.get(id)
      ?.label ?? null
  );
}

function presentPresentationPreviewError(error: PresentationPreviewUiError): string {
  switch (error.reason) {
    case "preview-not-ready":
      return "Preview is still preparing. Try again.";
    case "preview-surface-mismatch":
      return "Preview moved to another slide. Play this slide to reload it.";
    case "seek-out-of-range":
      return "The requested preview time is outside this slide.";
  }
}

function TimelineTargetLabel({
  row,
  expanded,
  hasChildren,
  collapsed,
  rowRef,
  onSelect,
  onToggleCollapsed,
}: {
  readonly row: PresentationTimelineRow;
  readonly expanded: boolean;
  readonly hasChildren: boolean;
  readonly collapsed: boolean;
  readonly rowRef: (element: HTMLDivElement | null) => void;
  readonly onSelect: () => void;
  readonly onToggleCollapsed: () => void;
}) {
  return (
    <div
      ref={rowRef}
      className="sc-presentation-timeline-target-row"
      data-expanded={expanded}
      data-has-children={hasChildren}
      data-target-id={row.targetId}
      style={depthStyle(row.depth)}
    >
      {hasChildren ? (
        <button
          type="button"
          className="sc-presentation-timeline-disclosure"
          aria-label={`${collapsed ? "Expand" : "Collapse"} ${row.label}`}
          aria-expanded={!collapsed}
          onClick={onToggleCollapsed}
        >
          {collapsed ? "▸" : "▾"}
        </button>
      ) : null}
      <button
        type="button"
        className="sc-presentation-timeline-target"
        aria-label={`Select ${row.label}`}
        aria-pressed={expanded}
        onClick={onSelect}
      >
        <span className="sc-presentation-timeline-target-label">{row.label}</span>
        {expanded ? (
          <span className="sc-presentation-timeline-target-summary">
            {row.summary ?? formatActionCount(row.actions.length)}
          </span>
        ) : null}
      </button>
    </div>
  );
}

function visiblePresentationTimelineRows(
  rows: readonly PresentationTimelineRow[],
  rowById: ReadonlyMap<EmbeddedNodeId, PresentationTimelineRow>,
  collapsedTargetIds: ReadonlySet<EmbeddedNodeId>,
): readonly PresentationTimelineRow[] {
  return rows.filter((row) => {
    let parentTargetId = row.parentTargetId;
    const visited = new Set<EmbeddedNodeId>();
    while (parentTargetId) {
      if (visited.has(parentTargetId)) {
        throw new Error(`Presentation Timeline hierarchy contains a cycle at "${parentTargetId}".`);
      }
      visited.add(parentTargetId);
      if (collapsedTargetIds.has(parentTargetId)) return false;
      const parent = rowById.get(parentTargetId);
      if (!parent) {
        throw new Error(`Presentation Timeline parent target "${parentTargetId}" is missing.`);
      }
      parentTargetId = parent.parentTargetId;
    }
    return true;
  });
}

function presentationTimelineAncestorIds(
  targetId: EmbeddedNodeId,
  rowById: ReadonlyMap<EmbeddedNodeId, PresentationTimelineRow>,
): readonly EmbeddedNodeId[] {
  const ancestors: EmbeddedNodeId[] = [];
  let parentTargetId = rowById.get(targetId)?.parentTargetId ?? null;
  while (parentTargetId) {
    if (ancestors.includes(parentTargetId)) {
      throw new Error(`Presentation Timeline hierarchy contains a cycle at "${parentTargetId}".`);
    }
    ancestors.push(parentTargetId);
    const parent = rowById.get(parentTargetId);
    if (!parent)
      throw new Error(`Presentation Timeline parent target "${parentTargetId}" is missing.`);
    parentTargetId = parent.parentTargetId;
  }
  return ancestors;
}

const TimelineActionLane = memo(function TimelineActionLane({
  row,
  expanded,
  pixelsPerSecond,
  selectedActionId,
  editDraft,
  controller,
  durationMs,
  surfaceId,
  editor,
  onSelectAction,
  onCommandError,
}: {
  readonly row: PresentationTimelineRow;
  readonly expanded: boolean;
  readonly pixelsPerSecond: number;
  readonly selectedActionId: EmbeddedDataId | null;
  readonly editDraft: ReturnType<PresentationTimelineController["getSnapshot"]>["editDraft"];
  readonly controller: PresentationTimelineController;
  readonly durationMs: number;
  readonly surfaceId: PresentationTimelineProjection["surfaceId"];
  readonly editor: Editor | undefined;
  readonly onSelectAction: (actionId: EmbeddedDataId, targetId: EmbeddedNodeId) => boolean;
  readonly onCommandError: (error: PresentationAuthoringCommandError | null) => void;
}) {
  const gestureRef = useRef<{
    readonly pointerId: number;
    readonly element: HTMLButtonElement;
    readonly startX: number;
    readonly action: TimelineActionV1;
    readonly mode: "move" | "resize";
    moved: boolean;
  } | null>(null);
  const suppressClickAfterDragRef = useRef<EmbeddedDataId | null>(null);
  const suppressClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useLayoutEffect(
    () => () => {
      const gesture = gestureRef.current;
      gestureRef.current = null;
      if (gesture) {
        if (controller.getSnapshot().editDraft?.actionId === gesture.action.id) {
          controller.clearEditDraft();
        }
        if (gesture.element.hasPointerCapture(gesture.pointerId)) {
          gesture.element.releasePointerCapture(gesture.pointerId);
        }
      }
      suppressClickAfterDragRef.current = null;
      if (suppressClickTimerRef.current !== null) {
        clearTimeout(suppressClickTimerRef.current);
        suppressClickTimerRef.current = null;
      }
    },
    [controller, editor, selectedActionId, surfaceId],
  );

  function clearSuppressedDragClick(): void {
    suppressClickAfterDragRef.current = null;
    if (suppressClickTimerRef.current !== null) {
      clearTimeout(suppressClickTimerRef.current);
      suppressClickTimerRef.current = null;
    }
  }

  function beginTemporalEdit(action: TimelineActionV1, event: PointerEvent<HTMLButtonElement>) {
    if (gestureRef.current) return;
    clearSuppressedDragClick();
    if (!editor || event.button !== 0 || selectedActionId !== action.id) return;
    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    const mode =
      durationOfAction(action) > 0 && event.clientX >= bounds.right - 4 ? "resize" : "move";
    gestureRef.current = {
      pointerId: event.pointerId,
      element: event.currentTarget,
      startX: event.clientX,
      action,
      mode,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    controller.setEditDraft(
      mode === "resize"
        ? {
            kind: "resize-action",
            actionId: action.id,
            atMs: action.atMs,
            durationMs: durationOfAction(action),
          }
        : { kind: "move-action", actionId: action.id, atMs: action.atMs },
    );
  }

  function updateTemporalDraft(event: PointerEvent<HTMLButtonElement>) {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (event.clientX !== gesture.startX) gesture.moved = true;
    const deltaMs = Math.round(((event.clientX - gesture.startX) / pixelsPerSecond) * 1_000);
    const actionDurationMs = durationOfAction(gesture.action);
    if (gesture.mode === "move") {
      controller.setEditDraft({
        kind: "move-action",
        actionId: gesture.action.id,
        atMs: clamp(gesture.action.atMs + deltaMs, 0, durationMs - actionDurationMs),
      });
    } else {
      controller.setEditDraft({
        kind: "resize-action",
        actionId: gesture.action.id,
        atMs: gesture.action.atMs,
        durationMs: clamp(actionDurationMs + deltaMs, 1, durationMs - gesture.action.atMs),
      });
    }
  }

  function finishTemporalEdit(event: PointerEvent<HTMLButtonElement>) {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId || !editor) return;
    gestureRef.current = null;
    if (gesture.moved) {
      clearSuppressedDragClick();
      suppressClickAfterDragRef.current = gesture.action.id;
      suppressClickTimerRef.current = setTimeout(() => {
        suppressClickAfterDragRef.current = null;
        suppressClickTimerRef.current = null;
      }, 0);
    }
    const draft = controller.getSnapshot().editDraft;
    controller.clearEditDraft();
    event.currentTarget.releasePointerCapture(event.pointerId);
    if (!draft || draft.actionId !== gesture.action.id) return;
    const result = updatePresentationAction({
      editor,
      surfaceId,
      actionId: gesture.action.id,
      action: temporalAction(gesture.action, draft),
    });
    onCommandError(result.isErr() ? result.error : null);
  }

  function cancelTemporalEdit(event: PointerEvent<HTMLButtonElement>): void {
    if (gestureRef.current?.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    clearSuppressedDragClick();
    controller.clearEditDraft();
  }

  function nudgeTemporalEdit(
    action: TimelineActionV1,
    event: KeyboardEvent<HTMLButtonElement>,
  ): void {
    if (
      !editor ||
      selectedActionId !== action.id ||
      (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const deltaMs = (event.shiftKey ? 1_000 : 100) * (event.key === "ArrowLeft" ? -1 : 1);
    const actionDurationMs = durationOfAction(action);
    const draft =
      event.altKey && actionDurationMs > 0
        ? {
            kind: "resize-action" as const,
            actionId: action.id,
            atMs: action.atMs,
            durationMs: clamp(actionDurationMs + deltaMs, 1, durationMs - action.atMs),
          }
        : {
            kind: "move-action" as const,
            actionId: action.id,
            atMs: clamp(action.atMs + deltaMs, 0, durationMs - actionDurationMs),
          };
    const result = updatePresentationAction({
      editor,
      surfaceId,
      actionId: action.id,
      action: temporalAction(action, draft),
    });
    onCommandError(result.isErr() ? result.error : null);
  }

  return (
    <div
      className="sc-presentation-timeline-action-lane"
      role="group"
      data-expanded={expanded}
      aria-label={`${row.label} actions`}
    >
      {row.actions.map((action) => {
        const draft = editDraft?.actionId === action.id ? editDraft : null;
        const atMs = draft?.atMs ?? action.atMs;
        const actionDurationMs =
          draft?.kind === "resize-action" ? draft.durationMs : durationOfAction(action);
        const label = labelForAction(action);
        return (
          <button
            key={action.id}
            type="button"
            className="sc-presentation-timeline-action"
            data-action-kind={action.kind}
            data-enabled={action.isEnabled}
            data-point={actionDurationMs === 0}
            data-draft={draft !== null}
            aria-label={`${label} at ${formatTime(action.atMs)} on ${row.label}`}
            aria-keyshortcuts="ArrowLeft ArrowRight Alt+ArrowLeft Alt+ArrowRight"
            aria-pressed={selectedActionId === action.id}
            onClick={() => {
              if (suppressClickAfterDragRef.current === action.id) {
                clearSuppressedDragClick();
                return;
              }
              onSelectAction(action.id, row.targetId);
            }}
            onKeyDown={(event) => nudgeTemporalEdit(action, event)}
            onLostPointerCapture={cancelTemporalEdit}
            onPointerCancel={cancelTemporalEdit}
            onPointerDown={(event) => beginTemporalEdit(action, event)}
            onPointerMove={updateTemporalDraft}
            onPointerUp={finishTemporalEdit}
            style={{
              left: timeToPixels(atMs, pixelsPerSecond),
              width: Math.max(6, timeToPixels(actionDurationMs, pixelsPerSecond)),
            }}
          >
            <span>
              {row.label} · {label}
            </span>
          </button>
        );
      })}
    </div>
  );
});

function timeToPixels(timeMs: number, pixelsPerSecond: number): number {
  return (timeMs / 1_000) * pixelsPerSecond;
}

function durationOfAction(action: TimelineActionV1): number {
  if (action.kind !== "animate") return 0;
  if (action.visual.kind === "reveal" || action.visual.kind === "hide") {
    return action.visual.transition.kind === "instant" ? 0 : action.visual.transition.durationMs;
  }
  return action.visual.durationMs;
}

function temporalAction(
  action: TimelineActionV1,
  draft: NonNullable<ReturnType<PresentationTimelineController["getSnapshot"]>["editDraft"]>,
): NewPresentationTimelineAction {
  let updated: TimelineActionV1 = { ...action, atMs: draft.atMs };
  if (draft.kind === "resize-action") {
    if (action.kind !== "animate") {
      throw new Error(`Presentation action "${action.id}" cannot be resized.`);
    }
    const visual = action.visual;
    updated = {
      ...action,
      atMs: draft.atMs,
      visual:
        visual.kind === "reveal" || visual.kind === "hide"
          ? {
              ...visual,
              transition:
                visual.transition.kind === "instant"
                  ? visual.transition
                  : { ...visual.transition, durationMs: draft.durationMs },
            }
          : { ...visual, durationMs: draft.durationMs },
    };
  }
  const { id: _id, ...withoutId } = updated;
  return withoutId;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function deriveDraftFeedback(
  draft: NonNullable<ReturnType<PresentationTimelineController["getSnapshot"]>["editDraft"]>,
  draftAction: TimelineActionV1,
  projection: PresentationTimelineProjection,
  pixelsPerSecond: number,
) {
  const draftDurationMs =
    draft.kind === "resize-action" ? draft.durationMs : durationOfAction(draftAction);
  const draftEndMs = draft.atMs + draftDurationMs;
  const otherActions = projection.rows
    .flatMap(({ actions }) => actions)
    .filter((action) => action.id !== draft.actionId && action.isEnabled);
  const boundaries = otherActions.flatMap((action) => {
    const durationMs = durationOfAction(action);
    return durationMs > 0 ? [action.atMs, action.atMs + durationMs] : [action.atMs];
  });
  const draftEdges = draftDurationMs > 0 ? [draft.atMs, draftEndMs] : [draft.atMs];
  const toleranceMs = (4 / pixelsPerSecond) * 1_000;
  const alignmentMs = boundaries
    .map((boundaryMs) => ({
      boundaryMs,
      distanceMs: Math.min(...draftEdges.map((edgeMs) => Math.abs(edgeMs - boundaryMs))),
    }))
    .filter(({ distanceMs }) => distanceMs <= toleranceMs)
    .sort((left, right) => left.distanceMs - right.distanceMs)[0]?.boundaryMs;
  const overlaps =
    draftAction.isEnabled && draftDurationMs > 0
      ? otherActions.flatMap((action) => {
          const actionEndMs = action.atMs + durationOfAction(action);
          const startMs = Math.max(draft.atMs, action.atMs);
          const endMs = Math.min(draftEndMs, actionEndMs);
          return endMs > startMs ? [{ actionId: action.id, startMs, endMs }] : [];
        })
      : [];
  return { alignmentMs: alignmentMs ?? null, overlaps };
}

function labelForAction(action: TimelineActionV1): string {
  if (action.kind === "animate") {
    return `${action.visual.kind[0]?.toUpperCase()}${action.visual.kind.slice(1)}`;
  }
  if (action.kind === "trigger") return "Trigger";
  return action.kind === "learner-wait" ? "Learner wait" : "Wait";
}

function formatActionCount(count: number): string {
  return `${count} ${count === 1 ? "action" : "actions"}`;
}

function formatTime(timeMs: number): string {
  const seconds = timeMs / 1_000;
  return `${Number.isInteger(seconds) ? seconds : seconds.toFixed(1)} seconds`;
}

type TimelineStyle = CSSProperties & {
  "--sc-presentation-timeline-content-width"?: string;
  "--sc-presentation-timeline-depth"?: number;
};

function depthStyle(depth: number): TimelineStyle {
  return { "--sc-presentation-timeline-depth": depth };
}

function formatPlayheadValue(timeMs: number, durationMs: number): string {
  return `${timeMs / 1_000} seconds of ${durationMs / 1_000} seconds`;
}

function createRulerTicks(durationMs: number, pixelsPerSecond: number): readonly number[] {
  if (durationMs === 0) return [0];
  const maxStepMs = 300_000;
  const stepsMs = [100, 250, 500, 1_000, 2_000, 5_000, 10_000, 30_000, 60_000, maxStepMs];
  const stepMs =
    stepsMs.find((candidate) => timeToPixels(candidate, pixelsPerSecond) >= 64) ?? maxStepMs;
  const ticks: number[] = [];
  for (let timeMs = 0; timeMs <= durationMs; timeMs += stepMs) ticks.push(timeMs);
  if (ticks[ticks.length - 1] !== durationMs) ticks.push(durationMs);
  return ticks;
}

function formatRulerTime(timeMs: number): string {
  const totalSeconds = timeMs / 1_000;
  if (totalSeconds < 60) return `${Number(totalSeconds.toFixed(1))}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.floor(totalSeconds % 60);
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
