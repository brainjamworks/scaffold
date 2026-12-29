import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";

import {
  PORTABLE_SCENE_TONES,
  type EmbeddedDataId,
  type PortableSceneContentObjectV1,
  type PortableSceneGroupObjectV1,
  type PortableSceneHotspotObjectV1,
  type PortableSceneLearnerStateV1,
  type PortableSceneMediaObjectV1,
  type PortableScenePathObjectV1,
  type PortableSceneToneV1,
  type PortableSceneTriggerEventKind,
  type PortableSceneV1,
} from "@scaffold/contracts";

import { cn } from "@/lib/cn";
import {
  createPresentationPlaybackPosition,
  type PresentationMotionMode,
  type PresentationPlaybackPosition,
} from "@/presentation/model";
import {
  compilePortableScene,
  createInitialPortableSceneState,
  createPortableSceneEventKey,
  dispatchPortableSceneEvent,
  projectPortableSceneAt,
  type CompiledPortableSceneProgram,
  type CompiledSceneObject,
  type PortableSceneObjectSnapshot,
  type PortableSceneTurnReport,
} from "@/scene/model";

import { SceneAudioObjectView, SceneImageObjectView } from "./scene-media-object";
import type { SceneMediaPort } from "./scene-media-resolution";
import {
  usePortableScenePlaybackPosition,
  useResolvedSceneMotionMode,
  type PortableScenePlaybackSource,
} from "./scene-playback-source";
import { SceneRichContent } from "./scene-rich-content";
import {
  buildPortableSceneSvgPathData,
  formatPortableSceneStagePercent,
  getPortableSceneHotspotBoundingBox,
  getPortableSceneHotspotClipPath,
  getPortableSceneStrokeDashArray,
} from "./scene-svg-primitives";
import "./PortableSceneRenderer.css";

export type PortableSceneViewMode = "stage" | "logical";

export interface PortableSceneRendererBaseProps {
  readonly playbackSource?: PortableScenePlaybackSource | null | undefined;
  readonly playbackPosition?: PresentationPlaybackPosition | null | undefined;
  readonly motionMode?: PresentationMotionMode | undefined;
  readonly mediaPort?: SceneMediaPort | null | undefined;
  readonly learnerState?: PortableSceneLearnerStateV1 | undefined;
  readonly initialLearnerState?: PortableSceneLearnerStateV1 | undefined;
  readonly onLearnerStateChange?: ((state: PortableSceneLearnerStateV1) => void) | undefined;
  readonly onTurnReport?: ((report: PortableSceneTurnReport) => void) | undefined;
  readonly viewMode?: PortableSceneViewMode | undefined;
  readonly defaultViewMode?: PortableSceneViewMode | undefined;
  readonly onViewModeChange?: ((mode: PortableSceneViewMode) => void) | undefined;
  readonly className?: string | undefined;
}

export type PortableSceneRendererProps = PortableSceneRendererBaseProps &
  (
    | { readonly program: CompiledPortableSceneProgram; readonly scene?: never }
    | { readonly scene: PortableSceneV1; readonly program?: never }
  );

interface LiveAnnouncementState {
  readonly sequence: number;
  readonly polite: string;
  readonly assertive: string;
}

const EMPTY_ANNOUNCEMENTS: LiveAnnouncementState = Object.freeze({
  sequence: 0,
  polite: "",
  assertive: "",
});

function sanitizeDomIdPrefix(rawId: string): string {
  return `sc-scene-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

function markerId(idPrefix: string, tone: PortableSceneToneV1, kind: "arrow" | "dot"): string {
  return `${idPrefix}-marker-${tone}-${kind}`;
}

function collectMarkerTones(
  paths: readonly PortableScenePathObjectV1[],
): readonly PortableSceneToneV1[] {
  const used = new Set<PortableSceneToneV1>();
  for (const path of paths) {
    if (path.stroke.markerStart !== "none" || path.stroke.markerEnd !== "none") {
      used.add(path.stroke.tone);
    }
  }
  return PORTABLE_SCENE_TONES.filter((tone) => used.has(tone));
}

function deduplicateMessages(messages: readonly string[]): string {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const message of messages) {
    if (seen.has(message)) continue;
    seen.add(message);
    unique.push(message);
  }
  return unique.join(" ");
}

function transformDataAttributes(objectSnapshot: PortableSceneObjectSnapshot) {
  return {
    "data-scene-tx": String(objectSnapshot.composedTransform.position.x),
    "data-scene-ty": String(objectSnapshot.composedTransform.position.y),
    "data-scene-scale": String(objectSnapshot.composedTransform.scale),
    "data-scene-opacity": String(objectSnapshot.composedTransform.opacity),
  } as const;
}

function isObjectEffectivelyVisible(
  program: CompiledPortableSceneProgram,
  state: PortableSceneLearnerStateV1,
  objectId: EmbeddedDataId,
): boolean {
  let currentId: EmbeddedDataId | null = objectId;
  while (currentId !== null) {
    const compiled = program.objectById.get(currentId);
    if (!compiled) return false;
    const visibility = state.visibilityOverrides[currentId] ?? compiled.initialVisibility;
    if (visibility === "hidden") return false;
    currentId = compiled.parentGroupId;
  }
  return true;
}

function stageBoxStyle(
  bounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
  stage: { readonly width: number; readonly height: number },
  objectSnapshot: PortableSceneObjectSnapshot,
  zIndex?: number,
): CSSProperties {
  const { position, scale, opacity } = objectSnapshot.composedTransform;
  return {
    // CSS scales each box around its center. Move that center with the group
    // in stage coordinates so it stays aligned with the SVG geometry.
    left: formatPortableSceneStagePercent(
      (bounds.x + bounds.width / 2) * objectSnapshot.ancestorScale - bounds.width / 2 + position.x,
      stage.width,
    ),
    top: formatPortableSceneStagePercent(
      (bounds.y + bounds.height / 2) * objectSnapshot.ancestorScale -
        bounds.height / 2 +
        position.y,
      stage.height,
    ),
    width: formatPortableSceneStagePercent(bounds.width, stage.width),
    height: formatPortableSceneStagePercent(bounds.height, stage.height),
    opacity,
    transform: scale === 1 ? undefined : `scale(${scale})`,
    ...(zIndex !== undefined ? { zIndex } : {}),
  };
}

function SceneSvgMarkers({
  idPrefix,
  tones,
}: Readonly<{
  idPrefix: string;
  tones: readonly PortableSceneToneV1[];
}>) {
  if (tones.length === 0) return null;
  return (
    <defs>
      {tones.map((tone) => (
        <g key={tone}>
          <marker
            id={markerId(idPrefix, tone, "arrow")}
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path
              d="M 0 1 L 10 5 L 0 9 z"
              className="sc-scene__svg-marker"
              data-scene-tone={tone}
            />
          </marker>
          <marker
            id={markerId(idPrefix, tone, "dot")}
            viewBox="0 0 8 8"
            refX="4"
            refY="4"
            markerWidth="5"
            markerHeight="5"
            orient="auto"
          >
            <circle cx="4" cy="4" r="3" className="sc-scene__svg-marker" data-scene-tone={tone} />
          </marker>
        </g>
      ))}
    </defs>
  );
}

function renderSvgPathPrimitive(
  object: PortableScenePathObjectV1,
  objectSnapshot: PortableSceneObjectSnapshot,
  idPrefix: string,
  emphasisEffect: "outline" | "pulse" | undefined,
) {
  const { position, scale, opacity } = objectSnapshot.composedTransform;
  const d = buildPortableSceneSvgPathData(object.commands);
  const dashArray = getPortableSceneStrokeDashArray(object.stroke.style, object.stroke.width);
  const hasTransform = position.x !== 0 || position.y !== 0 || scale !== 1;
  const transformAttr = hasTransform
    ? `translate(${position.x} ${position.y}) scale(${scale})`
    : undefined;
  const startMarker =
    object.stroke.markerStart === "none"
      ? undefined
      : `url(#${markerId(idPrefix, object.stroke.tone, object.stroke.markerStart)})`;
  const endMarker =
    object.stroke.markerEnd === "none"
      ? undefined
      : `url(#${markerId(idPrefix, object.stroke.tone, object.stroke.markerEnd)})`;

  return (
    <g
      key={object.id}
      data-scene-object-id={object.id}
      data-scene-object-kind="path"
      data-scene-tone={object.stroke.tone}
      data-scene-emphasized={objectSnapshot.emphasized ? "true" : undefined}
      data-scene-emphasis-effect={
        objectSnapshot.emphasized ? (emphasisEffect ?? "outline") : undefined
      }
      {...transformDataAttributes(objectSnapshot)}
      opacity={opacity}
      transform={transformAttr}
    >
      {object.fill ? (
        <path
          d={d}
          className="sc-scene__svg-fill"
          data-scene-tone={object.fill.tone}
          fillOpacity={object.fill.opacity}
          stroke="none"
        />
      ) : null}
      <path
        d={d}
        className="sc-scene__svg-stroke"
        data-scene-tone={object.stroke.tone}
        fill="none"
        strokeWidth={object.stroke.width}
        strokeLinecap={object.stroke.lineCap}
        strokeDasharray={dashArray}
        markerStart={startMarker}
        markerEnd={endMarker}
      />
    </g>
  );
}

export function PortableSceneRenderer(props: PortableSceneRendererProps) {
  const compiledResult = useMemo(() => {
    if (props.program) {
      return { ok: true as const, program: props.program };
    }
    const compiled = compilePortableScene(props.scene);
    if (compiled.isErr()) {
      return { ok: false as const, errorCount: compiled.error.length };
    }
    return { ok: true as const, program: compiled.value.program };
  }, [props.program, props.scene]);

  if (!compiledResult.ok) {
    return (
      <div className={cn("sc-scene sc-scene--invalid", props.className)} role="alert">
        Scene unavailable ({compiledResult.errorCount} validation{" "}
        {compiledResult.errorCount === 1 ? "issue" : "issues"}).
      </div>
    );
  }

  return <CompiledPortableSceneRenderer {...props} program={compiledResult.program} />;
}

type CompiledPortableSceneRendererProps = PortableSceneRendererBaseProps & {
  readonly program: CompiledPortableSceneProgram;
};

function CompiledPortableSceneRenderer({
  program,
  playbackSource,
  playbackPosition,
  motionMode,
  mediaPort,
  learnerState: controlledLearnerState,
  initialLearnerState,
  onLearnerStateChange,
  onTurnReport,
  viewMode: controlledViewMode,
  defaultViewMode = "stage",
  onViewModeChange,
  className,
}: CompiledPortableSceneRendererProps) {
  const reactId = useId();
  const idPrefix = sanitizeDomIdPrefix(reactId);

  const [uncontrolledState, setUncontrolledState] = useState<{
    readonly sceneId: EmbeddedDataId;
    readonly state: PortableSceneLearnerStateV1;
  }>(() => ({
    sceneId: program.sceneId,
    state:
      initialLearnerState?.sceneId === program.sceneId
        ? initialLearnerState
        : createInitialPortableSceneState(program),
  }));

  const currentLearnerState =
    controlledLearnerState ??
    (uncontrolledState.sceneId === program.sceneId
      ? uncontrolledState.state
      : initialLearnerState?.sceneId === program.sceneId
        ? initialLearnerState
        : createInitialPortableSceneState(program));

  const [uncontrolledViewMode, setUncontrolledViewMode] =
    useState<PortableSceneViewMode>(defaultViewMode);
  const activeViewMode = controlledViewMode ?? uncontrolledViewMode;

  const [effectSceneId, setEffectSceneId] = useState(program.sceneId);
  const [emphasisEffectsById, setEmphasisEffectsById] = useState<
    Readonly<Record<string, "outline" | "pulse">>
  >({});
  const [announcements, setAnnouncements] = useState<LiveAnnouncementState>(EMPTY_ANNOUNCEMENTS);

  if (effectSceneId !== program.sceneId) {
    setEffectSceneId(program.sceneId);
    setEmphasisEffectsById({});
    setAnnouncements(EMPTY_ANNOUNCEMENTS);
  }

  const turnNumberRef = useRef(1);
  const mountedRef = useRef(true);
  const latestLearnerStateRef = useRef(currentLearnerState);
  useLayoutEffect(() => {
    latestLearnerStateRef.current = currentLearnerState;
  });
  const objectElementRefs = useRef(new Map<EmbeddedDataId, HTMLElement>());
  const pendingFocusObjectIdRef = useRef<EmbeddedDataId | null>(null);
  const programmaticFocusTargetRef = useRef<EmbeddedDataId | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    const refs = objectElementRefs.current;
    return () => {
      mountedRef.current = false;
      pendingFocusObjectIdRef.current = null;
      programmaticFocusTargetRef.current = null;
      refs.clear();
    };
  }, []);

  useEffect(() => {
    turnNumberRef.current = 1;
    pendingFocusObjectIdRef.current = null;
    programmaticFocusTargetRef.current = null;
  }, [program.sceneId]);

  const rawPlaybackPosition = usePortableScenePlaybackPosition(playbackSource, playbackPosition);
  const effectiveMotionMode = useResolvedSceneMotionMode(motionMode);

  const effectivePosition = useMemo<PresentationPlaybackPosition>(() => {
    if (effectiveMotionMode === "reduced-motion") {
      return createPresentationPlaybackPosition(
        Math.max(rawPlaybackPosition.timeMs, program.durationMs),
        "after-actions",
      );
    }
    return rawPlaybackPosition;
  }, [effectiveMotionMode, program.durationMs, rawPlaybackPosition]);

  const snapshot = useMemo(
    () =>
      projectPortableSceneAt(program, currentLearnerState, effectivePosition, {
        motionMode: effectiveMotionMode,
      }),
    [currentLearnerState, effectiveMotionMode, effectivePosition, program],
  );

  const setActiveViewMode = useCallback(
    (nextMode: PortableSceneViewMode) => {
      pendingFocusObjectIdRef.current = null;
      if (controlledViewMode === undefined) {
        setUncontrolledViewMode(nextMode);
      }
      onViewModeChange?.(nextMode);
    },
    [controlledViewMode, onViewModeChange],
  );

  const registerObjectElement = useCallback(
    (objectId: EmbeddedDataId) => (element: HTMLElement | null) => {
      if (element) {
        objectElementRefs.current.set(objectId, element);
      } else {
        objectElementRefs.current.delete(objectId);
      }
    },
    [],
  );

  const dispatchSceneEvent = useCallback(
    (sourceObjectId: EmbeddedDataId, kind: PortableSceneTriggerEventKind) => {
      if (!mountedRef.current) return;
      const turnNumber = turnNumberRef.current;
      turnNumberRef.current += 1;

      const result = dispatchPortableSceneEvent(
        program,
        latestLearnerStateRef.current,
        { kind, sourceObjectId },
        { turnNumber },
      );

      latestLearnerStateRef.current = result.state;
      if (controlledLearnerState === undefined) {
        setUncontrolledState({ sceneId: program.sceneId, state: result.state });
      }
      onLearnerStateChange?.(result.state);

      if (result.report.emphasizedEffects.length > 0) {
        setEmphasisEffectsById((previous) => {
          const next: Record<string, "outline" | "pulse"> = { ...previous };
          for (const effect of result.report.emphasizedEffects) {
            next[effect.targetObjectId] = effect.effect;
          }
          return next;
        });
      }

      if (result.report.announcements.length > 0) {
        const politeMessages = result.report.announcements
          .filter((entry) => entry.politeness === "polite")
          .map((entry) => entry.message);
        const assertiveMessages = result.report.announcements
          .filter((entry) => entry.politeness === "assertive")
          .map((entry) => entry.message);
        setAnnouncements((previous) => ({
          sequence: previous.sequence + 1,
          polite: deduplicateMessages(politeMessages),
          assertive: deduplicateMessages(assertiveMessages),
        }));
      }

      const executedFocus = result.report.steps.some((step) =>
        step.actionExecutions.some(
          (execution) => execution.actionKind === "focus" && execution.outcome.kind === "succeeded",
        ),
      );
      if (
        executedFocus &&
        result.state.focusedObjectId !== null &&
        isObjectEffectivelyVisible(program, result.state, result.state.focusedObjectId)
      ) {
        pendingFocusObjectIdRef.current = result.state.focusedObjectId;
      } else {
        pendingFocusObjectIdRef.current = null;
      }

      onTurnReport?.(result.report);
    },
    [controlledLearnerState, onLearnerStateChange, onTurnReport, program],
  );

  useEffect(() => {
    const targetId = pendingFocusObjectIdRef.current;
    if (targetId === null) return;
    pendingFocusObjectIdRef.current = null;

    const objectSnapshot = snapshot.objectsById.get(targetId);
    if (!objectSnapshot || objectSnapshot.effectiveVisibility === "hidden") {
      return;
    }

    const element = objectElementRefs.current.get(targetId);
    if (!element) {
      return;
    }

    if (document.activeElement === element) {
      return;
    }

    programmaticFocusTargetRef.current = targetId;
    element.focus({ preventScroll: true });
    if (document.activeElement !== element) {
      programmaticFocusTargetRef.current = null;
    }
  }, [activeViewMode, snapshot]);

  const handleObjectFocus = useCallback(
    (objectId: EmbeddedDataId) => {
      if (programmaticFocusTargetRef.current === objectId) {
        programmaticFocusTargetRef.current = null;
        return;
      }
      const focusKey = createPortableSceneEventKey(objectId, "focus");
      if (program.transitionsByEvent.has(focusKey)) {
        dispatchSceneEvent(objectId, "focus");
      }
    },
    [dispatchSceneEvent, program.transitionsByEvent],
  );

  const handleHotspotKeyDown = useCallback(
    (objectId: EmbeddedDataId, event: KeyboardEvent<HTMLButtonElement>) => {
      if (
        (event.key === "i" || event.key === "I") &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey
      ) {
        const inspectKey = createPortableSceneEventKey(objectId, "inspect");
        if (program.transitionsByEvent.has(inspectKey)) {
          event.preventDefault();
          dispatchSceneEvent(objectId, "inspect");
        }
      }
    },
    [dispatchSceneEvent, program.transitionsByEvent],
  );

  const handleHotspotMouseEnter = useCallback(
    (objectId: EmbeddedDataId) => {
      const inspectKey = createPortableSceneEventKey(objectId, "inspect");
      if (program.transitionsByEvent.has(inspectKey)) {
        dispatchSceneEvent(objectId, "inspect");
      }
    },
    [dispatchSceneEvent, program.transitionsByEvent],
  );

  const { paintZIndexById, unlistedStageObjects, orderedObjects } = useMemo(() => {
    const paintZIndex = new Map<EmbeddedDataId, number>();
    const readingOrderSet = new Set<EmbeddedDataId>(program.readingOrder);
    const unlisted: CompiledSceneObject[] = [];

    for (const [index, object] of program.objects.entries()) {
      paintZIndex.set(object.id, index + 1);
      if (readingOrderSet.has(object.id)) continue;
      if (object.kind === "media" || object.kind === "path") {
        unlisted.push(object);
      }
    }

    const ordered: CompiledSceneObject[] = [];
    for (const objectId of program.readingOrder) {
      const compiled = program.objectById.get(objectId);
      if (compiled) ordered.push(compiled);
    }

    return {
      paintZIndexById: paintZIndex,
      unlistedStageObjects: unlisted,
      orderedObjects: ordered,
    };
  }, [program.objectById, program.objects, program.readingOrder]);

  const descriptionId = `${idPrefix}-description`;
  const headingId = `${idPrefix}-heading`;

  const renderMediaObject = (
    mediaObject: PortableSceneMediaObjectV1,
    presentation: "stage" | "logical",
  ) => {
    if (mediaObject.mediaType === "image") {
      const longDescNode = mediaObject.longDescriptionContentNodeId
        ? program.contentNodesById.get(mediaObject.longDescriptionContentNodeId)
        : undefined;
      return (
        <SceneImageObjectView
          object={mediaObject}
          longDescriptionNode={longDescNode}
          mediaPort={mediaPort}
          idPrefix={idPrefix}
          presentation={presentation}
        />
      );
    }
    const transcriptNode = mediaObject.transcriptContentNodeId
      ? program.contentNodesById.get(mediaObject.transcriptContentNodeId)
      : undefined;
    return (
      <SceneAudioObjectView
        object={mediaObject}
        transcriptNode={transcriptNode}
        mediaPort={mediaPort}
        idPrefix={idPrefix}
        presentation={presentation}
      />
    );
  };

  const renderStageOrderedObject = (compiled: CompiledSceneObject) => {
    const objectSnapshot = snapshot.objectsById.get(compiled.id);
    if (!objectSnapshot || objectSnapshot.effectiveVisibility === "hidden") {
      return null;
    }

    const zIndex = paintZIndexById.get(compiled.id);
    const emphasisEffect = emphasisEffectsById[compiled.id] ?? "outline";
    const sharedAttrs = {
      "data-scene-object-id": compiled.id,
      "data-scene-object-kind": compiled.kind,
      "data-scene-emphasized": objectSnapshot.emphasized ? "true" : undefined,
      "data-scene-emphasis-effect": objectSnapshot.emphasized ? emphasisEffect : undefined,
      "data-scene-focused": objectSnapshot.focused ? "true" : undefined,
      ...transformDataAttributes(objectSnapshot),
    };

    switch (compiled.source.kind) {
      case "media": {
        const mediaObject = compiled.source;
        return (
          <div
            key={mediaObject.id}
            ref={registerObjectElement(mediaObject.id)}
            className={cn(
              "sc-scene__stage-object sc-scene__stage-media",
              mediaObject.mediaType === "audio" && "sc-scene__stage-audio",
            )}
            style={stageBoxStyle(mediaObject.bounds, program.stage, objectSnapshot, zIndex)}
            tabIndex={mediaObject.mediaType === "image" ? -1 : undefined}
            onFocus={() => handleObjectFocus(mediaObject.id)}
            {...sharedAttrs}
          >
            {renderMediaObject(mediaObject, "stage")}
          </div>
        );
      }

      case "path": {
        const pathObject = compiled.source;
        const pathTones = collectMarkerTones([pathObject]);
        return (
          <svg
            key={pathObject.id}
            className="sc-scene__stage-svg-object"
            viewBox={`0 0 ${program.stage.width} ${program.stage.height}`}
            preserveAspectRatio="none"
            style={zIndex !== undefined ? { zIndex } : undefined}
            role="img"
            aria-label={pathObject.accessibleName}
          >
            <SceneSvgMarkers idPrefix={`${idPrefix}-${pathObject.id}`} tones={pathTones} />
            {renderSvgPathPrimitive(
              pathObject,
              objectSnapshot,
              `${idPrefix}-${pathObject.id}`,
              emphasisEffect,
            )}
          </svg>
        );
      }

      case "content": {
        const contentObject: PortableSceneContentObjectV1 = compiled.source;
        const contentNode = program.contentNodesById.get(contentObject.contentNodeId);
        if (!contentNode) return null;
        return (
          <section
            key={contentObject.id}
            ref={registerObjectElement(contentObject.id)}
            className="sc-scene__stage-object sc-scene__content-card"
            data-scene-content-node-id={contentObject.contentNodeId}
            data-scene-presentation={contentObject.presentation}
            data-scene-tone={contentObject.tone}
            aria-label={contentObject.accessibleName}
            tabIndex={-1}
            style={stageBoxStyle(contentObject.bounds, program.stage, objectSnapshot, zIndex)}
            onFocus={() => handleObjectFocus(contentObject.id)}
            {...sharedAttrs}
          >
            <SceneRichContent document={contentNode.document} />
          </section>
        );
      }

      case "hotspot": {
        const hotspot: PortableSceneHotspotObjectV1 = compiled.source;
        const bounds = getPortableSceneHotspotBoundingBox(hotspot.geometry);
        const clipPath = getPortableSceneHotspotClipPath(hotspot.geometry, bounds);
        const hintId = hotspot.accessibleHint ? `${idPrefix}-${hotspot.id}-hint` : undefined;
        const isCircular = hotspot.geometry.kind === "ellipse";
        const isSmallMarker = hotspot.visualStyle === "pin" || hotspot.visualStyle === "ring";
        const { position, scale, opacity } = objectSnapshot.composedTransform;
        const wrapperStyle: CSSProperties & { "--sc-scene-hotspot-opacity": number } =
          hotspot.geometry.kind === "ellipse" && isSmallMarker
            ? {
                left: formatPortableSceneStagePercent(
                  hotspot.geometry.cx * objectSnapshot.ancestorScale + position.x,
                  program.stage.width,
                ),
                top: formatPortableSceneStagePercent(
                  hotspot.geometry.cy * objectSnapshot.ancestorScale + position.y,
                  program.stage.height,
                ),
                width: `max(${formatPortableSceneStagePercent(bounds.width, program.stage.width)}, 24px)`,
                height: `max(${formatPortableSceneStagePercent(bounds.height, program.stage.height)}, 24px)`,
                "--sc-scene-hotspot-opacity": opacity,
                transform:
                  scale === 1 ? "translate(-50%, -50%)" : `translate(-50%, -50%) scale(${scale})`,
                ...(zIndex !== undefined ? { zIndex } : {}),
              }
            : {
                ...stageBoxStyle(bounds, program.stage, objectSnapshot, zIndex),
                opacity: undefined,
                "--sc-scene-hotspot-opacity": opacity,
              };

        return (
          <div
            key={hotspot.id}
            className={cn(
              "sc-scene__stage-object sc-scene__hotspot-wrapper",
              isCircular && "sc-scene__hotspot-wrapper--ellipse",
              isSmallMarker && "sc-scene__hotspot-wrapper--marker",
            )}
            data-scene-hotspot-geometry={hotspot.geometry.kind}
            data-scene-hotspot-style={hotspot.visualStyle}
            data-scene-tone={hotspot.tone}
            style={wrapperStyle}
          >
            <button
              ref={registerObjectElement(hotspot.id)}
              type="button"
              className="sc-scene__hotspot-button"
              data-scene-hotspot-style={hotspot.visualStyle}
              data-scene-tone={hotspot.tone}
              aria-label={hotspot.accessibleName}
              aria-describedby={hintId}
              style={clipPath ? { clipPath } : undefined}
              onClick={() => dispatchSceneEvent(hotspot.id, "activate")}
              onFocus={() => handleObjectFocus(hotspot.id)}
              onKeyDown={(event) => handleHotspotKeyDown(hotspot.id, event)}
              onMouseEnter={() => handleHotspotMouseEnter(hotspot.id)}
              {...sharedAttrs}
            >
              {hotspot.badgeText ? (
                <span className="sc-scene__hotspot-badge" aria-hidden="true">
                  {hotspot.badgeText}
                </span>
              ) : null}
            </button>
            {hotspot.accessibleHint ? (
              <span id={hintId} className="sc-sr-only">
                {hotspot.accessibleHint}
              </span>
            ) : null}
          </div>
        );
      }

      case "group": {
        const group: PortableSceneGroupObjectV1 = compiled.source;
        if (group.decorative || !group.accessibleName) return null;
        return (
          <div
            key={group.id}
            ref={registerObjectElement(group.id)}
            className="sc-scene__stage-group-marker sc-sr-only"
            role="group"
            aria-label={group.accessibleName}
            tabIndex={-1}
            onFocus={() => handleObjectFocus(group.id)}
            {...sharedAttrs}
          />
        );
      }
    }
  };

  const renderLogicalOrderedObject = (compiled: CompiledSceneObject) => {
    const objectSnapshot = snapshot.objectsById.get(compiled.id);
    if (!objectSnapshot || objectSnapshot.effectiveVisibility === "hidden") {
      return null;
    }

    const emphasisEffect = emphasisEffectsById[compiled.id] ?? "outline";
    const sharedAttrs = {
      "data-scene-object-id": compiled.id,
      "data-scene-object-kind": compiled.kind,
      "data-scene-emphasized": objectSnapshot.emphasized ? "true" : undefined,
      "data-scene-emphasis-effect": objectSnapshot.emphasized ? emphasisEffect : undefined,
      "data-scene-focused": objectSnapshot.focused ? "true" : undefined,
      ...transformDataAttributes(objectSnapshot),
    };

    switch (compiled.source.kind) {
      case "media": {
        const mediaObject = compiled.source;
        return (
          <div
            key={mediaObject.id}
            ref={registerObjectElement(mediaObject.id)}
            className="sc-scene__logical-item sc-scene__logical-media"
            tabIndex={mediaObject.mediaType === "image" ? -1 : undefined}
            onFocus={() => handleObjectFocus(mediaObject.id)}
            {...sharedAttrs}
          >
            {renderMediaObject(mediaObject, "logical")}
          </div>
        );
      }

      case "path": {
        const pathObject = compiled.source;
        return (
          <div
            key={pathObject.id}
            ref={registerObjectElement(pathObject.id)}
            className="sc-scene__logical-item sc-scene__logical-path"
            data-scene-tone={pathObject.stroke.tone}
            role="img"
            aria-label={pathObject.accessibleName}
            {...sharedAttrs}
          >
            {pathObject.accessibleName}
          </div>
        );
      }

      case "content": {
        const contentObject = compiled.source;
        const contentNode = program.contentNodesById.get(contentObject.contentNodeId);
        if (!contentNode) return null;
        return (
          <section
            key={contentObject.id}
            ref={registerObjectElement(contentObject.id)}
            className="sc-scene__logical-item sc-scene__content-card sc-scene__logical-content"
            data-scene-content-node-id={contentObject.contentNodeId}
            data-scene-presentation={contentObject.presentation}
            data-scene-tone={contentObject.tone}
            aria-label={contentObject.accessibleName}
            tabIndex={-1}
            onFocus={() => handleObjectFocus(contentObject.id)}
            {...sharedAttrs}
          >
            <SceneRichContent document={contentNode.document} />
          </section>
        );
      }

      case "hotspot": {
        const hotspot = compiled.source;
        const hintId = hotspot.accessibleHint
          ? `${idPrefix}-${hotspot.id}-logical-hint`
          : undefined;
        return (
          <div key={hotspot.id} className="sc-scene__logical-item sc-scene__logical-hotspot">
            <button
              ref={registerObjectElement(hotspot.id)}
              type="button"
              className="sc-scene__logical-hotspot-button"
              data-scene-tone={hotspot.tone}
              aria-label={hotspot.accessibleName}
              aria-describedby={hintId}
              onClick={() => dispatchSceneEvent(hotspot.id, "activate")}
              onFocus={() => handleObjectFocus(hotspot.id)}
              onKeyDown={(event) => handleHotspotKeyDown(hotspot.id, event)}
              onMouseEnter={() => handleHotspotMouseEnter(hotspot.id)}
              {...sharedAttrs}
            >
              {hotspot.badgeText ? (
                <span className="sc-scene__logical-hotspot-badge" aria-hidden="true">
                  {hotspot.badgeText}
                </span>
              ) : null}
              <span className="sc-scene__logical-hotspot-label">{hotspot.accessibleName}</span>
            </button>
            {hotspot.accessibleHint ? (
              <p id={hintId} className="sc-scene__logical-hotspot-hint">
                {hotspot.accessibleHint}
              </p>
            ) : null}
          </div>
        );
      }

      case "group": {
        const group = compiled.source;
        if (group.decorative || !group.accessibleName) return null;
        return (
          <div
            key={group.id}
            ref={registerObjectElement(group.id)}
            className="sc-scene__logical-item sc-scene__logical-group"
            role="group"
            aria-label={group.accessibleName}
            tabIndex={-1}
            onFocus={() => handleObjectFocus(group.id)}
            {...sharedAttrs}
          >
            {group.accessibleName}
          </div>
        );
      }
    }
  };

  return (
    <section
      className={cn("sc-scene", className)}
      data-scene-renderer=""
      data-scene-id={program.sceneId}
      data-scene-view={activeViewMode}
      data-motion-mode={effectiveMotionMode}
      data-scene-completed={snapshot.completed ? "true" : "false"}
      data-scene-time-ms={String(snapshot.position.timeMs)}
      aria-labelledby={headingId}
      aria-describedby={descriptionId}
    >
      <div className="sc-scene__header">
        <div className="sc-scene__header-copy">
          <h2 id={headingId} className="sc-scene__title">
            {program.sourceScene.accessibleName}
          </h2>
          <p id={descriptionId} className="sc-scene__description">
            {program.sourceScene.accessibleDescription}
          </p>
        </div>

        <div className="sc-scene__controls">
          {snapshot.completed ? (
            <span className="sc-scene__completion-badge" data-scene-tone="success">
              Completed
            </span>
          ) : null}
          <div className="sc-scene__view-switch" role="group" aria-label="Scene view mode">
            <button
              type="button"
              className="sc-scene__view-button"
              aria-pressed={activeViewMode === "stage"}
              onClick={() => setActiveViewMode("stage")}
            >
              Visual stage
            </button>
            <button
              type="button"
              className="sc-scene__view-button"
              aria-pressed={activeViewMode === "logical"}
              onClick={() => setActiveViewMode("logical")}
            >
              Logical alternative
            </button>
          </div>
        </div>
      </div>

      {activeViewMode === "stage" ? (
        <div
          className="sc-scene__stage"
          data-scene-stage=""
          style={
            {
              aspectRatio: `${program.stage.width} / ${program.stage.height}`,
            } as CSSProperties
          }
        >
          {unlistedStageObjects.map((compiled) => {
            const objectSnapshot = snapshot.objectsById.get(compiled.id);
            if (!objectSnapshot || objectSnapshot.effectiveVisibility === "hidden") {
              return null;
            }
            const zIndex = paintZIndexById.get(compiled.id);
            if (compiled.source.kind === "media") {
              const mediaObject = compiled.source;
              return (
                <div
                  key={mediaObject.id}
                  className={cn(
                    "sc-scene__stage-object sc-scene__stage-media",
                    mediaObject.decorative && "sc-scene__stage-media--decorative",
                    mediaObject.mediaType === "audio" && "sc-scene__stage-audio",
                  )}
                  style={stageBoxStyle(mediaObject.bounds, program.stage, objectSnapshot, zIndex)}
                  aria-hidden={mediaObject.decorative ? "true" : undefined}
                  data-scene-object-id={mediaObject.id}
                  data-scene-object-kind="media"
                  {...transformDataAttributes(objectSnapshot)}
                >
                  {renderMediaObject(mediaObject, "stage")}
                </div>
              );
            }
            if (compiled.source.kind === "path") {
              const pathObject = compiled.source;
              const pathTones = collectMarkerTones([pathObject]);
              const markerPrefix = `${idPrefix}-${pathObject.id}`;
              return (
                <svg
                  key={pathObject.id}
                  className={
                    pathObject.decorative
                      ? "sc-scene__stage-svg-object sc-scene__svg-layer"
                      : "sc-scene__stage-svg-object"
                  }
                  viewBox={`0 0 ${program.stage.width} ${program.stage.height}`}
                  preserveAspectRatio="none"
                  style={zIndex !== undefined ? { zIndex } : undefined}
                  aria-hidden={pathObject.decorative ? "true" : undefined}
                  role={pathObject.decorative ? undefined : "img"}
                  aria-label={pathObject.decorative ? undefined : pathObject.accessibleName}
                >
                  <SceneSvgMarkers idPrefix={markerPrefix} tones={pathTones} />
                  {renderSvgPathPrimitive(
                    pathObject,
                    objectSnapshot,
                    markerPrefix,
                    emphasisEffectsById[pathObject.id],
                  )}
                </svg>
              );
            }
            return null;
          })}

          {orderedObjects.map((compiled) => renderStageOrderedObject(compiled))}
        </div>
      ) : (
        <div
          className="sc-scene__logical-view"
          data-scene-logical-view=""
          role="region"
          aria-label={`${program.sourceScene.accessibleName} logical alternative`}
        >
          {orderedObjects.map((compiled) => renderLogicalOrderedObject(compiled))}
        </div>
      )}

      <div
        className="sc-sr-only"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-scene-live-region="polite"
        data-scene-live-sequence={String(announcements.sequence)}
      >
        {announcements.polite}
      </div>
      <div
        className="sc-sr-only"
        role="alert"
        aria-live="assertive"
        aria-atomic="true"
        data-scene-live-region="assertive"
        data-scene-live-sequence={String(announcements.sequence)}
      >
        {announcements.assertive}
      </div>
    </section>
  );
}
