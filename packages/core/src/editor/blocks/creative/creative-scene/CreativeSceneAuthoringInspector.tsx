import {
  ArrowDownIcon as ArrowDown,
  ArrowUpIcon as ArrowUp,
  ImageIcon as ImagePlaceholder,
  LightningIcon as Lightning,
  TrashIcon as Trash,
  XIcon as CloseIcon,
} from "@phosphor-icons/react";
import type {
  EmbeddedDataId,
  EmbeddedNodeId,
  PortableSceneImageMediaObjectV1,
  PortableSceneObjectV1,
  PortableSceneRichBlockNodeV1,
  PortableSceneTriggerEventKind,
  PortableSceneV1,
  PortableSceneVisibilityV1,
} from "@scaffold/contracts";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { useMediaPort } from "@/host/providers/ScaffoldServicesProvider";
import { iconSm } from "@/ui/tokens/icon-sizes";

import {
  inspectCreativeSceneContentDocument,
  type CreativeSceneRichContentFeature,
} from "./content";
import {
  findTriggersForObject,
  getSceneObjectBounds,
  getSceneObjectDisplayLabel,
  getSceneObjectKindLabel,
  inspectCreativeSceneTriggerReveal,
  isCreativeSceneTriggerSourceSupported,
  isSceneObjectMovable,
  isSceneObjectResizable,
  roundStageCoord,
  type CreativeSceneCommitResult,
  type CreativeSceneRevealMode,
  type CreativeSceneStageBounds,
} from "./creative-scene-authoring-commands";
import { useCreativeSceneDeferredFocus } from "./use-creative-scene-deferred-focus";

const VISIBILITY_OPTIONS: ReadonlyArray<{
  readonly value: PortableSceneVisibilityV1;
  readonly label: string;
}> = [
  { value: "visible", label: "Visible" },
  { value: "hidden", label: "Hidden until revealed" },
];

const IMAGE_FIT_OPTIONS: ReadonlyArray<{
  readonly value: PortableSceneImageMediaObjectV1["fit"];
  readonly label: string;
}> = [
  { value: "contain", label: "Contain" },
  { value: "cover", label: "Cover" },
];

const TRIGGER_EVENT_OPTIONS: ReadonlyArray<{
  readonly value: PortableSceneTriggerEventKind;
  readonly label: string;
}> = [
  { value: "activate", label: "Activate (click / Enter)" },
  { value: "inspect", label: "Inspect (hover / I)" },
  { value: "focus", label: "Focus" },
];

const REVEAL_ACTION_OPTIONS: ReadonlyArray<{
  readonly value: CreativeSceneRevealMode;
  readonly label: string;
}> = [
  { value: "show", label: "Show target" },
  { value: "toggle", label: "Toggle visibility" },
  { value: "hide", label: "Hide target" },
];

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

export interface CreativeSceneAuthoringInspectorProps {
  readonly sessionKey: string | null;
  readonly sceneVersion?: number | undefined;
  readonly getSceneVersion?: (() => number) | undefined;
  readonly scene: PortableSceneV1;
  readonly selectedObject: PortableSceneObjectV1;
  readonly selectedObjectIndex: number;
  readonly selectedTriggerId: EmbeddedDataId | null;
  readonly onSelectTriggerId: (triggerId: EmbeddedDataId | null) => void;
  readonly onSelectObject: (objectId: EmbeddedDataId) => void;
  readonly onClose: () => void;
  readonly activeDraftBounds: CreativeSceneStageBounds | null;
  readonly renderRichPreview: (blocks: readonly PortableSceneRichBlockNodeV1[]) => ReactNode;
  readonly onUndoRedoShortcut?: (event: KeyboardEvent<HTMLElement>) => boolean;
  readonly onOpenImagePicker: (targetImageId?: EmbeddedDataId) => void;
  readonly onRemoveImage: (imageObjectId: EmbeddedDataId) => CreativeSceneCommitResult;
  readonly onUpdateObjectLabel: (
    objectId: EmbeddedDataId,
    patch: {
      readonly accessibleName?: string | undefined;
      readonly badgeText?: string | undefined;
      readonly alt?: string | undefined;
    },
  ) => CreativeSceneCommitResult;
  readonly onUpdateHotspotDetails: (
    objectId: EmbeddedDataId,
    patch: {
      readonly accessibleName?: string | undefined;
      readonly badgeText?: string | undefined;
      readonly accessibleHint?: string | undefined;
    },
  ) => CreativeSceneCommitResult;
  readonly onUpdateContentText: (
    contentNodeId: EmbeddedNodeId,
    nextContent: { readonly heading?: string | undefined; readonly body?: string | undefined },
  ) => CreativeSceneCommitResult;
  readonly onUpdateImageFit: (
    objectId: EmbeddedDataId,
    fit: PortableSceneImageMediaObjectV1["fit"],
  ) => CreativeSceneCommitResult;
  readonly onUpdateInitialVisibility: (
    objectId: EmbeddedDataId,
    visibility: PortableSceneVisibilityV1,
  ) => CreativeSceneCommitResult;
  readonly onSetBounds: (
    objectId: EmbeddedDataId,
    patch: {
      readonly x?: number | undefined;
      readonly y?: number | undefined;
      readonly width?: number | undefined;
      readonly height?: number | undefined;
    },
  ) => CreativeSceneCommitResult;
  readonly onReorderLayer: (
    objectId: EmbeddedDataId,
    direction: "forward" | "backward",
  ) => CreativeSceneCommitResult;
  readonly onReorderReadingOrder: (
    objectId: EmbeddedDataId,
    direction: "earlier" | "later",
  ) => CreativeSceneCommitResult;
  readonly onUpdateTrigger: (
    triggerId: EmbeddedDataId,
    patch: {
      readonly eventKind?: PortableSceneTriggerEventKind | undefined;
      readonly revealTargetId?: EmbeddedDataId | undefined;
      readonly revealMode?: CreativeSceneRevealMode | undefined;
      readonly announceMessage?: string | undefined;
    },
  ) => CreativeSceneCommitResult;
  readonly onCreateRevealTrigger: (
    sourceObjectId: EmbeddedDataId,
    targetObjectId: EmbeddedDataId,
  ) => CreativeSceneCommitResult;
}

export function CreativeSceneAuthoringInspector({
  sessionKey,
  sceneVersion = 0,
  getSceneVersion,
  scene,
  selectedObject,
  selectedObjectIndex,
  selectedTriggerId,
  onSelectTriggerId,
  onSelectObject,
  onClose,
  activeDraftBounds,
  renderRichPreview,
  onUndoRedoShortcut,
  onOpenImagePicker,
  onRemoveImage,
  onUpdateObjectLabel,
  onUpdateHotspotDetails,
  onUpdateContentText,
  onUpdateImageFit,
  onUpdateInitialVisibility,
  onSetBounds,
  onReorderLayer,
  onReorderReadingOrder,
  onUpdateTrigger,
  onCreateRevealTrigger,
}: CreativeSceneAuthoringInspectorProps) {
  const idPrefix = useId();
  const fieldKeyPrefix = `${sessionKey ?? "none"}-${selectedObject.id}`;
  const sendBackwardBtnRef = useRef<HTMLButtonElement | null>(null);
  const bringForwardBtnRef = useRef<HTMLButtonElement | null>(null);
  const moveEarlierBtnRef = useRef<HTMLButtonElement | null>(null);
  const moveLaterBtnRef = useRef<HTMLButtonElement | null>(null);

  const displayLabel = getSceneObjectDisplayLabel(selectedObject, selectedObjectIndex);
  const kindLabel = getSceneObjectKindLabel(selectedObject);
  const committedBounds = useMemo(() => getSceneObjectBounds(selectedObject), [selectedObject]);
  const shownBounds = activeDraftBounds ?? committedBounds;
  const movable = isSceneObjectMovable(selectedObject);
  const resizable = isSceneObjectResizable(selectedObject);

  const readingIndex = scene.readingOrder.indexOf(selectedObject.id);
  const inReadingOrder = readingIndex !== -1;

  const contentNode = useMemo(() => {
    if (selectedObject.kind !== "content") return null;
    return scene.contentNodes.find((node) => node.id === selectedObject.contentNodeId) ?? null;
  }, [scene.contentNodes, selectedObject]);

  const contentInspection = useMemo(
    () => (contentNode ? inspectCreativeSceneContentDocument(contentNode.document) : null),
    [contentNode],
  );

  const { owned: ownedTriggers, targeting: targetingTriggers } = useMemo(
    () => findTriggersForObject(scene, selectedObject.id),
    [scene, selectedObject.id],
  );

  const availableTriggers = ownedTriggers.length > 0 ? ownedTriggers : targetingTriggers;
  const activeTrigger = useMemo(() => {
    if (availableTriggers.length === 0) return null;
    if (selectedTriggerId) {
      const matched = availableTriggers.find((trigger) => trigger.id === selectedTriggerId);
      if (matched) return matched;
    }
    return availableTriggers[0] ?? null;
  }, [availableTriggers, selectedTriggerId]);

  const activeTriggerSummary = useMemo(
    () => (activeTrigger ? inspectCreativeSceneTriggerReveal(activeTrigger) : null),
    [activeTrigger],
  );

  const activeTriggerSourceObject = useMemo(() => {
    if (!activeTrigger) return null;
    return scene.objects.find((obj) => obj.id === activeTrigger.when.sourceObjectId) ?? null;
  }, [activeTrigger, scene.objects]);

  const activeTriggerEditable =
    activeTriggerSourceObject !== null &&
    isCreativeSceneTriggerSourceSupported(activeTriggerSourceObject);

  const activeTriggerSourceLabel = useMemo(() => {
    if (!activeTrigger) return null;
    const sourceIndex = scene.objects.findIndex(
      (obj) => obj.id === activeTrigger.when.sourceObjectId,
    );
    const object = scene.objects[sourceIndex];
    return object ? getSceneObjectDisplayLabel(object, sourceIndex) : null;
  }, [activeTrigger, scene.objects]);

  const activeTriggerTargetLabel = useMemo(() => {
    if (!activeTriggerSummary?.revealTargetId) return null;
    const targetIndex = scene.objects.findIndex(
      (obj) => obj.id === activeTriggerSummary.revealTargetId,
    );
    const object = scene.objects[targetIndex];
    return object ? getSceneObjectDisplayLabel(object, targetIndex) : null;
  }, [activeTriggerSummary, scene.objects]);

  const canCreateTrigger = isCreativeSceneTriggerSourceSupported(selectedObject);

  const defaultNewRevealTargetId = useMemo(() => {
    const contentCandidate = scene.objects.find(
      (obj) => obj.kind === "content" && obj.id !== selectedObject.id,
    );
    if (contentCandidate) return contentCandidate.id;
    const anyOther = scene.objects.find((obj) => obj.id !== selectedObject.id);
    return anyOther?.id ?? null;
  }, [scene.objects, selectedObject.id]);

  const [triggerError, setTriggerError] = useState<string | null>(null);
  const [orderError, setOrderError] = useState<string | null>(null);

  const errorScope = JSON.stringify([
    sessionKey,
    sceneVersion,
    selectedObject.id,
    activeTrigger?.id,
  ]);
  const [previousErrorScope, setPreviousErrorScope] = useState(errorScope);
  if (previousErrorScope !== errorScope) {
    setPreviousErrorScope(errorScope);
    setTriggerError(null);
    setOrderError(null);
  }

  const mediaPort = useMediaPort();
  const focusScope = useMemo(
    () => ({ sessionKey, sceneVersion, selectedObjectId: selectedObject.id, mediaPort }),
    [sessionKey, sceneVersion, selectedObject.id, mediaPort],
  );
  const { cancel: cancelDeferredFocus, schedule: scheduleFocus } =
    useCreativeSceneDeferredFocus(focusScope);

  const handleLayerReorder = (direction: "forward" | "backward") => {
    cancelDeferredFocus();
    const result = onReorderLayer(selectedObject.id, direction);
    if (!result.ok) {
      setOrderError(result.message);
      return;
    }
    setOrderError(null);
    const nextIndex = result.scene.objects.findIndex((obj) => obj.id === selectedObject.id);
    if (direction === "backward" && nextIndex <= 0) {
      scheduleFocus(() => bringForwardBtnRef.current);
    } else if (direction === "forward" && nextIndex >= result.scene.objects.length - 1) {
      scheduleFocus(() => sendBackwardBtnRef.current);
    }
  };

  const handleReadingOrderReorder = (direction: "earlier" | "later") => {
    cancelDeferredFocus();
    const result = onReorderReadingOrder(selectedObject.id, direction);
    if (!result.ok) {
      setOrderError(result.message);
      return;
    }
    setOrderError(null);
    const nextIndex = result.scene.readingOrder.indexOf(selectedObject.id);
    if (direction === "earlier" && nextIndex <= 0) {
      scheduleFocus(() => moveLaterBtnRef.current);
    } else if (direction === "later" && nextIndex >= result.scene.readingOrder.length - 1) {
      scheduleFocus(() => moveEarlierBtnRef.current);
    }
  };

  const handleInspectorKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    event.stopPropagation();
    if (onUndoRedoShortcut?.(event)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <section
      className="sc-app-creative-scene__inspector"
      data-creative-scene-inspector=""
      data-selected-object-id={selectedObject.id}
      data-selected-object-kind={selectedObject.kind}
      aria-label={`Selected item settings: ${displayLabel}`}
      onKeyDown={handleInspectorKeyDown}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="sc-app-creative-scene__inspector-header">
        <div className="sc-app-creative-scene__inspector-title-group">
          <span className="sc-app-creative-scene__badge">{kindLabel}</span>
          <h4 className="sc-app-creative-scene__inspector-title">{displayLabel}</h4>
        </div>
        <button
          type="button"
          className="sc-app-creative-scene__action sc-app-creative-scene__action--compact"
          onClick={onClose}
          aria-label="Close item inspector"
        >
          <CloseIcon size={iconSm} weight="bold" aria-hidden />
          Done
        </button>
      </div>

      {/* Group 1: Copy, Media & Accessibility */}
      <div className="sc-app-creative-scene__inspector-section" data-inspector-section="content">
        <p className="sc-app-creative-scene__inspector-section-title">
          {selectedObject.kind === "media" ? "Media & accessibility" : "Text & accessibility"}
        </p>

        {selectedObject.kind === "content" ? (
          <div className="sc-app-creative-scene__inspector-grid">
            <InspectorTextField
              key={`${fieldKeyPrefix}-name`}
              id={`${idPrefix}-selected-name`}
              label="Selected accessible name"
              value={selectedObject.accessibleName}
              sceneVersion={sceneVersion}
              getSceneVersion={getSceneVersion}
              onCommit={(nextValue) =>
                onUpdateObjectLabel(selectedObject.id, { accessibleName: nextValue })
              }
            />

            <InspectorSelectField
              key={`${fieldKeyPrefix}-visibility`}
              id={`${idPrefix}-visibility`}
              label="Initial visibility"
              value={selectedObject.initialVisibility}
              sceneVersion={sceneVersion}
              options={VISIBILITY_OPTIONS}
              onCommit={(nextVisibility) =>
                onUpdateInitialVisibility(selectedObject.id, nextVisibility)
              }
            />

            {contentNode && contentInspection ? (
              <>
                {contentInspection.heading.editable ? (
                  <InspectorTextField
                    key={`${fieldKeyPrefix}-${contentNode.id}-heading`}
                    id={`${idPrefix}-selected-heading`}
                    label="Selected heading"
                    tag={
                      contentInspection.heading.level !== null
                        ? `H${contentInspection.heading.level}`
                        : undefined
                    }
                    value={contentInspection.heading.text}
                    sceneVersion={sceneVersion}
                    getSceneVersion={getSceneVersion}
                    onCommit={(nextHeading) =>
                      onUpdateContentText(contentNode.id, { heading: nextHeading })
                    }
                  />
                ) : (
                  <div
                    className="sc-app-creative-scene__readonly"
                    data-inspector-readonly-heading=""
                  >
                    <div className="sc-app-creative-scene__readonly-header">
                      <span>Selected heading</span>
                      <span className="sc-app-creative-scene__readonly-badge">
                        {`H${contentInspection.heading.level} · Read-only`}
                      </span>
                    </div>
                    {contentNode.document.content[0]?.type === "heading"
                      ? renderRichPreview([contentNode.document.content[0]])
                      : null}
                    <p className="sc-app-creative-scene__readonly-notice">
                      Formatted heading is preserved as read-only here.
                    </p>
                  </div>
                )}

                {contentInspection.body.editable ? (
                  <InspectorTextField
                    key={`${fieldKeyPrefix}-${contentNode.id}-copy`}
                    id={`${idPrefix}-selected-copy`}
                    label="Selected copy"
                    value={contentInspection.body.text}
                    sceneVersion={sceneVersion}
                    getSceneVersion={getSceneVersion}
                    onCommit={(nextBody) => onUpdateContentText(contentNode.id, { body: nextBody })}
                  />
                ) : (
                  <div className="sc-app-creative-scene__readonly" data-inspector-readonly-body="">
                    <div className="sc-app-creative-scene__readonly-header">
                      <span>Selected copy</span>
                      <span className="sc-app-creative-scene__readonly-badge">
                        Rich content · Read-only
                      </span>
                    </div>
                    {renderRichPreview(
                      contentNode.document.content[0]?.type === "heading"
                        ? contentNode.document.content.slice(1)
                        : contentNode.document.content,
                    )}
                    <p className="sc-app-creative-scene__readonly-notice">
                      {`Rich content (${describeRichFeatures(contentInspection.body.features)}) is preserved without flattening.`}
                    </p>
                  </div>
                )}
              </>
            ) : null}
          </div>
        ) : null}

        {selectedObject.kind === "hotspot" ? (
          <div className="sc-app-creative-scene__inspector-grid">
            <InspectorTextField
              key={`${fieldKeyPrefix}-hotspot-name`}
              id={`${idPrefix}-selected-hotspot-name`}
              label="Selected accessible name"
              value={selectedObject.accessibleName}
              sceneVersion={sceneVersion}
              getSceneVersion={getSceneVersion}
              onCommit={(nextValue) =>
                onUpdateHotspotDetails(selectedObject.id, { accessibleName: nextValue })
              }
            />
            <InspectorTextField
              key={`${fieldKeyPrefix}-hotspot-badge`}
              id={`${idPrefix}-selected-hotspot-badge`}
              label="Selected badge"
              value={selectedObject.badgeText ?? ""}
              sceneVersion={sceneVersion}
              getSceneVersion={getSceneVersion}
              onCommit={(nextValue) =>
                onUpdateHotspotDetails(selectedObject.id, { badgeText: nextValue })
              }
            />
            <InspectorTextField
              key={`${fieldKeyPrefix}-hotspot-hint`}
              id={`${idPrefix}-selected-hotspot-hint`}
              label="Selected hint"
              value={selectedObject.accessibleHint ?? ""}
              sceneVersion={sceneVersion}
              getSceneVersion={getSceneVersion}
              onCommit={(nextValue) =>
                onUpdateHotspotDetails(selectedObject.id, { accessibleHint: nextValue })
              }
            />
            <InspectorSelectField
              key={`${fieldKeyPrefix}-hotspot-visibility`}
              id={`${idPrefix}-hotspot-visibility`}
              label="Initial visibility"
              value={selectedObject.initialVisibility}
              sceneVersion={sceneVersion}
              options={VISIBILITY_OPTIONS}
              onCommit={(nextVisibility) =>
                onUpdateInitialVisibility(selectedObject.id, nextVisibility)
              }
            />
          </div>
        ) : null}

        {selectedObject.kind === "media" && selectedObject.mediaType === "image" ? (
          <div className="sc-app-creative-scene__inspector-stack">
            <div className="sc-app-creative-scene__inspector-actions">
              <button
                type="button"
                className="sc-app-creative-scene__action"
                onClick={() => onOpenImagePicker(selectedObject.id)}
              >
                <ImagePlaceholder size={iconSm} weight="bold" aria-hidden />
                Replace selected image
              </button>
              <button
                type="button"
                className="sc-app-creative-scene__action sc-app-creative-scene__action--danger"
                onClick={() => onRemoveImage(selectedObject.id)}
              >
                <Trash size={iconSm} weight="bold" aria-hidden />
                Remove selected image
              </button>
            </div>
            <div className="sc-app-creative-scene__inspector-grid">
              <InspectorTextField
                key={`${fieldKeyPrefix}-alt`}
                id={`${idPrefix}-selected-image-alt`}
                label="Selected image alt"
                value={selectedObject.alt ?? ""}
                sceneVersion={sceneVersion}
                getSceneVersion={getSceneVersion}
                onCommit={(nextAlt) => onUpdateObjectLabel(selectedObject.id, { alt: nextAlt })}
              />
              {!selectedObject.decorative || selectedObject.accessibleName !== undefined ? (
                <InspectorTextField
                  key={`${fieldKeyPrefix}-img-name`}
                  id={`${idPrefix}-selected-image-name`}
                  label="Selected image accessible name"
                  value={selectedObject.accessibleName ?? ""}
                  sceneVersion={sceneVersion}
                  getSceneVersion={getSceneVersion}
                  onCommit={(nextName) =>
                    onUpdateObjectLabel(selectedObject.id, { accessibleName: nextName })
                  }
                />
              ) : null}
              <InspectorSelectField
                key={`${fieldKeyPrefix}-image-fit`}
                id={`${idPrefix}-selected-image-fit`}
                label="Selected image fit"
                value={selectedObject.fit}
                sceneVersion={sceneVersion}
                options={IMAGE_FIT_OPTIONS}
                onCommit={(nextFit) => onUpdateImageFit(selectedObject.id, nextFit)}
              />
              <InspectorSelectField
                key={`${fieldKeyPrefix}-image-visibility`}
                id={`${idPrefix}-selected-image-visibility`}
                label="Initial visibility"
                value={selectedObject.initialVisibility}
                sceneVersion={sceneVersion}
                options={VISIBILITY_OPTIONS}
                onCommit={(nextVisibility) =>
                  onUpdateInitialVisibility(selectedObject.id, nextVisibility)
                }
              />
            </div>
          </div>
        ) : null}

        {selectedObject.kind === "media" && selectedObject.mediaType === "audio" ? (
          <div className="sc-app-creative-scene__inspector-grid">
            <InspectorTextField
              key={`${fieldKeyPrefix}-audio-name`}
              id={`${idPrefix}-selected-audio-name`}
              label="Selected accessible name"
              value={selectedObject.accessibleName}
              sceneVersion={sceneVersion}
              getSceneVersion={getSceneVersion}
              onCommit={(nextName) =>
                onUpdateObjectLabel(selectedObject.id, { accessibleName: nextName })
              }
            />
            <InspectorSelectField
              key={`${fieldKeyPrefix}-audio-visibility`}
              id={`${idPrefix}-selected-audio-visibility`}
              label="Initial visibility"
              value={selectedObject.initialVisibility}
              sceneVersion={sceneVersion}
              options={VISIBILITY_OPTIONS}
              onCommit={(nextVisibility) =>
                onUpdateInitialVisibility(selectedObject.id, nextVisibility)
              }
            />
          </div>
        ) : null}

        {selectedObject.kind === "path" ? (
          <div className="sc-app-creative-scene__inspector-grid">
            {!selectedObject.decorative ? (
              <InspectorTextField
                key={`${fieldKeyPrefix}-path-name`}
                id={`${idPrefix}-selected-path-name`}
                label="Selected accessible name"
                value={selectedObject.accessibleName ?? ""}
                sceneVersion={sceneVersion}
                getSceneVersion={getSceneVersion}
                onCommit={(nextName) =>
                  onUpdateObjectLabel(selectedObject.id, { accessibleName: nextName })
                }
              />
            ) : (
              <p className="sc-app-creative-scene__readonly-notice">
                Decorative connector path (excluded from learner reading order).
              </p>
            )}
            <InspectorSelectField
              key={`${fieldKeyPrefix}-path-visibility`}
              id={`${idPrefix}-path-visibility`}
              label="Initial visibility"
              value={selectedObject.initialVisibility}
              sceneVersion={sceneVersion}
              options={VISIBILITY_OPTIONS}
              onCommit={(nextVisibility) =>
                onUpdateInitialVisibility(selectedObject.id, nextVisibility)
              }
            />
          </div>
        ) : null}

        {selectedObject.kind === "group" ? (
          <div className="sc-app-creative-scene__inspector-grid">
            {!selectedObject.decorative ? (
              <InspectorTextField
                key={`${fieldKeyPrefix}-group-name`}
                id={`${idPrefix}-selected-group-name`}
                label="Selected accessible name"
                value={selectedObject.accessibleName ?? ""}
                sceneVersion={sceneVersion}
                getSceneVersion={getSceneVersion}
                onCommit={(nextName) =>
                  onUpdateObjectLabel(selectedObject.id, { accessibleName: nextName })
                }
              />
            ) : (
              <p className="sc-app-creative-scene__readonly-notice" data-inspector-group-notice="">
                Decorative group (excluded from learner reading order).
              </p>
            )}
            <InspectorSelectField
              key={`${fieldKeyPrefix}-group-visibility`}
              id={`${idPrefix}-group-visibility`}
              label="Initial visibility"
              value={selectedObject.initialVisibility}
              sceneVersion={sceneVersion}
              options={VISIBILITY_OPTIONS}
              onCommit={(nextVisibility) =>
                onUpdateInitialVisibility(selectedObject.id, nextVisibility)
              }
            />
            <p className="sc-app-creative-scene__readonly-notice" data-inspector-group-members="">
              {selectedObject.childIds.length === 0
                ? "This group has no member items yet."
                : `Contains ${selectedObject.childIds.length} member ${selectedObject.childIds.length === 1 ? "item" : "items"}.`}
            </p>
          </div>
        ) : null}
      </div>

      {/* Group 2: Position & Size */}
      {movable && shownBounds ? (
        <div className="sc-app-creative-scene__inspector-section" data-inspector-section="geometry">
          <div className="sc-app-creative-scene__inspector-section-header">
            <p className="sc-app-creative-scene__inspector-section-title">Position & size</p>
            <span className="sc-app-creative-scene__stage-size">
              Stage {scene.stage.width} × {scene.stage.height}
            </span>
          </div>
          <div className="sc-app-creative-scene__geometry-grid">
            <InspectorNumberField
              key={`${fieldKeyPrefix}-x`}
              id={`${idPrefix}-pos-x`}
              label="Position X"
              value={shownBounds.x}
              min={0}
              max={scene.stage.width}
              sceneVersion={sceneVersion}
              getSceneVersion={getSceneVersion}
              onCommit={(nextX) => onSetBounds(selectedObject.id, { x: nextX })}
            />
            <InspectorNumberField
              key={`${fieldKeyPrefix}-y`}
              id={`${idPrefix}-pos-y`}
              label="Position Y"
              value={shownBounds.y}
              min={0}
              max={scene.stage.height}
              sceneVersion={sceneVersion}
              getSceneVersion={getSceneVersion}
              onCommit={(nextY) => onSetBounds(selectedObject.id, { y: nextY })}
            />
            {resizable ? (
              <>
                <InspectorNumberField
                  key={`${fieldKeyPrefix}-w`}
                  id={`${idPrefix}-size-w`}
                  label="Width"
                  value={shownBounds.width}
                  min={1}
                  max={scene.stage.width}
                  sceneVersion={sceneVersion}
                  getSceneVersion={getSceneVersion}
                  onCommit={(nextWidth) => onSetBounds(selectedObject.id, { width: nextWidth })}
                />
                <InspectorNumberField
                  key={`${fieldKeyPrefix}-h`}
                  id={`${idPrefix}-size-h`}
                  label="Height"
                  value={shownBounds.height}
                  min={1}
                  max={scene.stage.height}
                  sceneVersion={sceneVersion}
                  getSceneVersion={getSceneVersion}
                  onCommit={(nextHeight) => onSetBounds(selectedObject.id, { height: nextHeight })}
                />
              </>
            ) : null}
          </div>
          <p className="sc-app-creative-scene__hint">
            Use Arrow keys on the stage item to nudge position (Shift for 24px), or Space to grab
            and Escape to cancel.
          </p>
        </div>
      ) : null}

      {/* Group 3: Ordering (Visual layer & Reading order) */}
      <div className="sc-app-creative-scene__inspector-section" data-inspector-section="ordering">
        <p className="sc-app-creative-scene__inspector-section-title">Ordering</p>
        <div className="sc-app-creative-scene__ordering-rows">
          <div className="sc-app-creative-scene__ordering-row">
            <span
              className="sc-app-creative-scene__ordering-label"
              data-creative-scene-layer-pos=""
            >
              {`Layer ${selectedObjectIndex + 1} of ${scene.objects.length}`}
            </span>
            <div className="sc-app-creative-scene__ordering-actions">
              <button
                ref={sendBackwardBtnRef}
                type="button"
                className="sc-app-creative-scene__action sc-app-creative-scene__action--compact"
                disabled={selectedObjectIndex <= 0}
                onClick={() => handleLayerReorder("backward")}
                aria-label="Send backward"
              >
                <ArrowDown size={iconSm} weight="bold" aria-hidden />
                Send backward
              </button>
              <button
                ref={bringForwardBtnRef}
                type="button"
                className="sc-app-creative-scene__action sc-app-creative-scene__action--compact"
                disabled={selectedObjectIndex >= scene.objects.length - 1}
                onClick={() => handleLayerReorder("forward")}
                aria-label="Bring forward"
              >
                <ArrowUp size={iconSm} weight="bold" aria-hidden />
                Bring forward
              </button>
            </div>
          </div>

          {inReadingOrder ? (
            <div className="sc-app-creative-scene__ordering-row">
              <span
                className="sc-app-creative-scene__ordering-label"
                data-creative-scene-reading-pos=""
              >
                {`Reading order ${readingIndex + 1} of ${scene.readingOrder.length}`}
              </span>
              <div className="sc-app-creative-scene__ordering-actions">
                <button
                  ref={moveEarlierBtnRef}
                  type="button"
                  className="sc-app-creative-scene__action sc-app-creative-scene__action--compact"
                  disabled={readingIndex <= 0}
                  onClick={() => handleReadingOrderReorder("earlier")}
                  aria-label="Move earlier in reading order"
                >
                  <ArrowUp size={iconSm} weight="bold" aria-hidden />
                  Earlier
                </button>
                <button
                  ref={moveLaterBtnRef}
                  type="button"
                  className="sc-app-creative-scene__action sc-app-creative-scene__action--compact"
                  disabled={readingIndex >= scene.readingOrder.length - 1}
                  onClick={() => handleReadingOrderReorder("later")}
                  aria-label="Move later in reading order"
                >
                  <ArrowDown size={iconSm} weight="bold" aria-hidden />
                  Later
                </button>
              </div>
            </div>
          ) : null}
        </div>
        {orderError ? (
          <p className="sc-app-creative-scene__field-error" role="alert">
            {orderError}
          </p>
        ) : null}
      </div>

      {/* Group 4: Selected Trigger & Reveal */}
      <div className="sc-app-creative-scene__inspector-section" data-inspector-section="trigger">
        <div className="sc-app-creative-scene__inspector-section-header">
          <p className="sc-app-creative-scene__inspector-section-title">
            <Lightning size={iconSm} weight="bold" aria-hidden />
            Selected trigger & reveal
          </p>
          {activeTrigger && ownedTriggers.length === 0 && activeTriggerSourceLabel ? (
            <button
              type="button"
              className="sc-app-creative-scene__action sc-app-creative-scene__action--compact"
              onClick={() => onSelectObject(activeTrigger.when.sourceObjectId)}
            >
              {`Select trigger source (${activeTriggerSourceLabel})`}
            </button>
          ) : null}
        </div>

        {activeTrigger && activeTriggerSummary ? (
          <div
            className="sc-app-creative-scene__inspector-stack"
            data-creative-scene-trigger-editor={
              activeTriggerEditable ? activeTrigger.id : undefined
            }
            data-creative-scene-trigger-readonly={
              !activeTriggerEditable ? activeTrigger.id : undefined
            }
          >
            {availableTriggers.length > 1 ? (
              <div className="sc-app-creative-scene__field">
                <div className="sc-app-creative-scene__field-label">
                  <label htmlFor={`${idPrefix}-trigger-select`}>Selected trigger</label>
                </div>
                <select
                  id={`${idPrefix}-trigger-select`}
                  className="sc-app-creative-scene__select"
                  value={activeTrigger.id}
                  onChange={(event) => {
                    const trigger = availableTriggers.find(
                      ({ id }) => id === event.currentTarget.value,
                    );
                    if (trigger) onSelectTriggerId(trigger.id);
                  }}
                >
                  {availableTriggers.map((trigger, idx) => {
                    const sum = inspectCreativeSceneTriggerReveal(trigger);
                    const targetIdx = scene.objects.findIndex((o) => o.id === sum.revealTargetId);
                    const targetObject = scene.objects[targetIdx];
                    const targetName = targetObject
                      ? getSceneObjectDisplayLabel(targetObject, targetIdx)
                      : "Scene action";
                    return (
                      <option key={trigger.id} value={trigger.id}>
                        {`Trigger ${idx + 1}: ${trigger.when.kind} → ${targetName}`}
                      </option>
                    );
                  })}
                </select>
              </div>
            ) : null}

            {activeTriggerEditable ? (
              <div className="sc-app-creative-scene__inspector-grid">
                <InspectorSelectField
                  key={`${sessionKey ?? "none"}-${activeTrigger.id}-event`}
                  id={`${idPrefix}-trigger-event`}
                  label="Trigger event"
                  value={activeTriggerSummary.eventKind}
                  sceneVersion={sceneVersion}
                  options={TRIGGER_EVENT_OPTIONS}
                  onCommit={(nextKind) =>
                    onUpdateTrigger(activeTrigger.id, {
                      eventKind: nextKind,
                    })
                  }
                />

                <InspectorSelectField
                  key={`${sessionKey ?? "none"}-${activeTrigger.id}-reveal-action`}
                  id={`${idPrefix}-reveal-action`}
                  label="Reveal action"
                  value={activeTriggerSummary.revealMode}
                  sceneVersion={sceneVersion}
                  options={REVEAL_ACTION_OPTIONS}
                  onCommit={(nextMode) =>
                    onUpdateTrigger(activeTrigger.id, {
                      revealMode: nextMode,
                    })
                  }
                />

                <InspectorSelectField
                  key={`${sessionKey ?? "none"}-${activeTrigger.id}-reveal-target`}
                  id={`${idPrefix}-reveal-target`}
                  label="Reveal target"
                  value={activeTriggerSummary.revealTargetId ?? ""}
                  sceneVersion={sceneVersion}
                  options={[
                    ...(activeTriggerSummary.revealTargetId === null
                      ? [{ value: "", label: "Select target to reveal…" }]
                      : []),
                    ...scene.objects.map((candidate, idx) => ({
                      value: candidate.id,
                      label: `${getSceneObjectDisplayLabel(candidate, idx)} (${getSceneObjectKindLabel(candidate)})`,
                    })),
                  ]}
                  onCommit={(nextTarget) => {
                    const target = scene.objects.find(({ id }) => id === nextTarget);
                    if (!target) {
                      return { ok: true, scene, changed: false };
                    }
                    return onUpdateTrigger(activeTrigger.id, {
                      revealTargetId: target.id,
                    });
                  }}
                />

                <InspectorTextField
                  key={`${sessionKey ?? "none"}-${activeTrigger.id}-announce`}
                  id={`${idPrefix}-reveal-announcement`}
                  label="Reveal announcement"
                  value={activeTriggerSummary.announceMessage}
                  sceneVersion={sceneVersion}
                  getSceneVersion={getSceneVersion}
                  onCommit={(nextMessage) =>
                    onUpdateTrigger(activeTrigger.id, { announceMessage: nextMessage })
                  }
                />
              </div>
            ) : (
              <div className="sc-app-creative-scene__readonly">
                <div className="sc-app-creative-scene__readonly-header">
                  <span>{`Existing trigger (${activeTriggerSummary.eventKind})`}</span>
                  <span className="sc-app-creative-scene__readonly-badge">Read-only</span>
                </div>
                <p className="sc-app-creative-scene__readonly-notice">
                  {activeTriggerTargetLabel
                    ? `Action: ${activeTriggerSummary.revealMode} → ${activeTriggerTargetLabel}.`
                    : `Action: ${activeTriggerSummary.revealMode}.`}{" "}
                  Only hotspots currently support learner activation, inspect, and focus. Existing
                  trigger data on this item is preserved as read-only.
                </p>
              </div>
            )}

            {triggerError ? (
              <p className="sc-app-creative-scene__field-error" role="alert">
                {triggerError}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="sc-app-creative-scene__inspector-empty-trigger">
            <p className="sc-app-creative-scene__readonly-notice">
              {canCreateTrigger
                ? "No reveal trigger is linked to this hotspot yet."
                : "No reveal trigger is linked to this item. Only hotspots currently support learner reveal triggers."}
            </p>
            {canCreateTrigger && defaultNewRevealTargetId ? (
              <button
                type="button"
                className="sc-app-creative-scene__action sc-app-creative-scene__action--compact"
                onClick={() => {
                  const result = onCreateRevealTrigger(selectedObject.id, defaultNewRevealTargetId);
                  setTriggerError(result.ok ? null : result.message);
                }}
              >
                <Lightning size={iconSm} weight="bold" aria-hidden />
                Add reveal trigger
              </button>
            ) : null}
            {triggerError ? (
              <p className="sc-app-creative-scene__field-error" role="alert">
                {triggerError}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}

function InspectorSelectField<Value extends string>({
  id,
  label,
  value,
  sceneVersion,
  options,
  onCommit,
}: Readonly<{
  id: string;
  label: string;
  value: string;
  sceneVersion: number;
  options: ReadonlyArray<{ readonly value: Value; readonly label: string }>;
  onCommit: (nextValue: NoInfer<Value>) => CreativeSceneCommitResult;
}>) {
  const [fieldError, setFieldError] = useState<string | null>(null);
  const errorId = `${id}-error`;

  const [previousSource, setPreviousSource] = useState({ value, sceneVersion });
  if (previousSource.value !== value || previousSource.sceneVersion !== sceneVersion) {
    setPreviousSource({ value, sceneVersion });
    setFieldError(null);
  }

  return (
    <div className="sc-app-creative-scene__field">
      <div className="sc-app-creative-scene__field-label">
        <label htmlFor={id}>{label}</label>
      </div>
      <select
        id={id}
        className={
          fieldError
            ? "sc-app-creative-scene__select sc-app-creative-scene__input--invalid"
            : "sc-app-creative-scene__select"
        }
        value={value}
        aria-invalid={fieldError ? "true" : undefined}
        aria-describedby={fieldError ? errorId : undefined}
        onChange={(event) => {
          const option = options.find(({ value }) => value === event.currentTarget.value);
          if (!option) {
            setFieldError(`Select a valid option for ${label}.`);
            return;
          }
          const result = onCommit(option.value);
          if (result.ok) {
            setFieldError(null);
          } else {
            setFieldError(result.message);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && fieldError !== null) {
            event.preventDefault();
            event.stopPropagation();
            setFieldError(null);
          }
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {fieldError ? (
        <p
          id={errorId}
          className="sc-app-creative-scene__field-error"
          data-creative-scene-field-error=""
          role="alert"
        >
          {fieldError}
        </p>
      ) : null}
    </div>
  );
}

function InspectorTextField({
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
            if (draft !== lastCommittedRef.current || fieldError !== null) {
              event.preventDefault();
              event.stopPropagation();
              isDirtyRef.current = false;
              setDraft(lastCommittedRef.current);
              setFieldError(null);
            }
          }
        }}
      />
      {fieldError ? (
        <p
          id={errorId}
          className="sc-app-creative-scene__field-error"
          data-creative-scene-field-error=""
          role="alert"
        >
          {fieldError}
        </p>
      ) : null}
    </div>
  );
}

function InspectorNumberField({
  id,
  label,
  value,
  min,
  max,
  sceneVersion,
  getSceneVersion,
  onCommit,
}: Readonly<{
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  sceneVersion: number;
  getSceneVersion?: (() => number) | undefined;
  onCommit: (nextValue: number) => CreativeSceneCommitResult;
}>) {
  const formatted = String(value);
  const [draft, setDraft] = useState(formatted);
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
    setDraft(String(value));
    setFieldError(null);
  }, [value, sceneVersion]);

  const commitIfChanged = () => {
    if (getSceneVersion && getSceneVersion() !== draftVersionRef.current) {
      draftVersionRef.current = getSceneVersion();
      isDirtyRef.current = false;
      setDraft(String(lastCommittedRef.current));
      setFieldError(null);
      return;
    }
    const trimmed = draft.trim();
    if (trimmed === String(lastCommittedRef.current)) {
      isDirtyRef.current = false;
      setFieldError(null);
      return;
    }
    if (trimmed.length === 0) {
      setFieldError(`${label} is required (enter a number between ${min} and ${max}).`);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setFieldError(`${label} must be a valid number between ${min} and ${max}.`);
      return;
    }
    const rounded = roundStageCoord(parsed);
    if (rounded === roundStageCoord(lastCommittedRef.current)) {
      isDirtyRef.current = false;
      setDraft(String(lastCommittedRef.current));
      setFieldError(null);
      return;
    }
    const result = onCommit(rounded);
    if (result.ok) {
      if (result.changed === false) {
        lastCommittedRef.current = value;
        setDraft(String(value));
      } else {
        lastCommittedRef.current = rounded;
        setDraft(String(rounded));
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
      </div>
      <input
        id={id}
        type="text"
        inputMode="decimal"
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
            if (draft !== String(lastCommittedRef.current) || fieldError !== null) {
              event.preventDefault();
              event.stopPropagation();
              isDirtyRef.current = false;
              setDraft(String(lastCommittedRef.current));
              setFieldError(null);
            }
          }
        }}
      />
      {fieldError ? (
        <p
          id={errorId}
          className="sc-app-creative-scene__field-error"
          data-creative-scene-field-error=""
          role="alert"
        >
          {fieldError}
        </p>
      ) : null}
    </div>
  );
}
