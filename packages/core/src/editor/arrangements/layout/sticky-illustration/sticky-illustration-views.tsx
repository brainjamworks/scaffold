import { NodeViewContent } from "@tiptap/react";
import { useCallback, useMemo, useRef } from "react";

import { getScaffoldCapabilitiesForEditor } from "@/composition/extensions/scaffold-capabilities-storage";
import {
  MoveContainedAfterTarget,
  MoveContainedBeforeTarget,
  type AnyMovementIntent,
} from "@/editor/movement/model/movement-intents";
import {
  canTargetContainedMovement,
  type MovementNodeContext,
} from "@/editor/movement/model/movement-policy";
import {
  createAuthoringContainedReorderProjection,
  resolveAuthoringNodeViewSiblingElements,
} from "@/editor/movement/view/authoring-contained-reorder-projection";
import type {
  AuthoringContainedMovementProjection,
  AuthoringContainedMovementStrategy,
} from "@/editor/movement/view/authoring-movement-presentation";
import { ContainedMovementHandle } from "@/editor/movement/view/ContainedMovementHandle";
import { containedMovementTargetAttributes } from "@/editor/movement/view/movement-dom";

import { FlowAppearancePreviewButton } from "../authoring/FlowAppearancePreviewButton";
import { useFlowAppearancePreview } from "../authoring/flow-appearance-preview";
import {
  LayoutAddGhost,
  resolveSectionPresentationElement,
  SectionActionTrigger,
} from "../authoring/layout-chrome";
import type {
  LayoutComponentProps,
  SectionComponentProps,
  SectionFrameProps,
} from "../authoring/layout-view-definition";
import {
  reorderLayoutSectionAt,
  reorderLayoutSectionInTransaction,
} from "../model/layout-commands";
import { isFlowRevealAppearance } from "../shared/model/flow-appearance";
import {
  StickyIllustrationSectionSurface,
  StickyIllustrationShell,
} from "./sticky-illustration-components";
import {
  canReorderStickyIllustrationSection,
  findPrimaryMediaSectionId,
  formatStickyIllustrationHighlightLabel,
  isStickyIllustrationExplanationSection,
  readStickyIllustrationOptions,
  readStickyIllustrationSectionOptions,
  readStickyIllustrationSectionRole,
  readStickyIllustrationSteps,
} from "./sticky-illustration-options";

import "./sticky-illustration.css";

const STICKY_ILLUSTRATION_AUTHORING_SECTION_SELECTOR =
  '[data-authoring-frame="section"][data-layout-kind="sticky-illustration"]';
const STICKY_ILLUSTRATION_EXPLANATION_SURFACE_SELECTOR =
  '[data-sticky-illustration-role="explanation"]';

export function StickyIllustrationLayoutView(props: LayoutComponentProps) {
  const options = readStickyIllustrationOptions(props.node.attrs["options"]);
  const steps = readStickyIllustrationSteps(props.node);
  const addLabel = props.definition?.section?.addLabel ?? "Add explanation";
  const layoutId =
    typeof props.node.attrs["id"] === "string" && props.node.attrs["id"].length > 0
      ? props.node.attrs["id"]
      : null;
  const shellRef = useRef<HTMLDivElement | null>(null);
  const { isPreviewing, prefersReducedMotion, previewState, reducedMotionNotice, triggerPreview } =
    useFlowAppearancePreview({
      editorRoot: props.editor.view.dom,
      appearance: options.appearance,
      containerRef: shellRef,
      layoutId,
    });
  const showAddGhost = Boolean(props.editable && props.definition?.section);
  const showPreviewAction = Boolean(props.editable && isFlowRevealAppearance(options.appearance));

  return (
    <StickyIllustrationShell
      shellRef={shellRef}
      className="sc-course-sticky-illustration--authoring"
      explanationCount={steps.length}
      options={options}
      previewState={previewState}
      sectionCount={props.node.childCount}
      stickyMode="linear"
      footer={
        showAddGhost || showPreviewAction ? (
          <>
            {showAddGhost ? (
              <LayoutAddGhost
                editor={props.editor}
                getPos={props.getPos}
                label={addLabel}
                layoutId={props.node.attrs["id"]}
                presentation="inline"
                className="sc-app-sticky-illustration-add"
              />
            ) : null}
            {showPreviewAction ? (
              <FlowAppearancePreviewButton
                isPreviewing={isPreviewing}
                prefersReducedMotion={prefersReducedMotion}
                reducedMotionNotice={reducedMotionNotice}
                onPreview={triggerPreview}
              />
            ) : null}
          </>
        ) : null
      }
    >
      <NodeViewContent className="sc-course-sticky-illustration__sections" />
    </StickyIllustrationShell>
  );
}

export function StickyIllustrationSectionView(props: SectionComponentProps) {
  const { editor, getPos } = props;
  const sectionId = props.node.attrs["id"];
  const role = readStickyIllustrationSectionRole(props.node.attrs["role"]);
  const sectionOptions = readStickyIllustrationSectionOptions(props.node.attrs["options"]);
  const primaryMediaSectionId = findPrimaryMediaSectionId(props.layoutNode);
  const isPrimaryMedia =
    role === "media" && typeof sectionId === "string" && sectionId === primaryMediaSectionId;
  const isExplanation = role === "explanation";
  const highlightBadge = isExplanation
    ? sectionOptions.highlightLabel.trim()
      ? `${formatStickyIllustrationHighlightLabel(sectionOptions.highlight)} · ${sectionOptions.highlightLabel.trim()}`
      : formatStickyIllustrationHighlightLabel(sectionOptions.highlight)
    : null;

  const getPresentationElement = useCallback(
    () =>
      resolveStickyIllustrationAuthoringSectionElement(
        resolveSectionPresentationElement({
          editor,
          getPos,
        }),
      ),
    [editor, getPos],
  );
  const getSourcePos = useCallback(() => {
    try {
      const pos = getPos();
      return typeof pos === "number" && Number.isFinite(pos) ? pos : null;
    } catch {
      return null;
    }
  }, [getPos]);
  const sourcePos = getSourcePos();
  const reorderProjection = useMemo(
    () => createStickyIllustrationAuthoringReorderProjection(getPresentationElement),
    [getPresentationElement],
  );

  return (
    <StickyIllustrationSectionSurface
      authoringHighlightBadge={highlightBadge}
      highlight={isExplanation ? sectionOptions.highlight : null}
      isPrimaryMedia={isPrimaryMedia}
      role={role}
      stickyMode="linear"
      {...(props.editable && isExplanation
        ? { surfaceAttributes: containedMovementTargetAttributes("vertical") }
        : {})}
      controls={
        props.editable && isExplanation ? (
          <>
            <ContainedMovementHandle
              axis="vertical"
              getPresentationElement={getPresentationElement}
              getSourcePos={getSourcePos}
              label="explanation"
              projection={reorderProjection}
              sourceKey={
                typeof sectionId === "string" && sectionId.length > 0 ? sectionId : sourcePos
              }
              sourcePos={sourcePos}
              strategy={STICKY_ILLUSTRATION_EXPLANATION_MOVEMENT_STRATEGY}
              className="sc-app-sticky-illustration-handle"
            />
            <SectionActionTrigger
              blockDefinitions={props.blockDefinitions}
              editor={props.editor}
              getPos={props.getPos}
              sectionId={sectionId}
              className="sc-app-sticky-illustration-action"
            />
          </>
        ) : null
      }
    >
      <NodeViewContent className="sc-layout-section__content sc-course-sticky-illustration__section-content" />
    </StickyIllustrationSectionSurface>
  );
}

export function stickyIllustrationSectionFrame(_props: SectionComponentProps): SectionFrameProps {
  return {
    className: "sc-course-sticky-illustration__section",
  };
}

const STICKY_ILLUSTRATION_EXPLANATION_MOVEMENT_STRATEGY: AuthoringContainedMovementStrategy = {
  canTarget(source, target) {
    return (
      canTargetContainedMovement(source, target) &&
      isStickyExplanationContext(source) &&
      isStickyExplanationContext(target)
    );
  },
  canApply(editor, source, intent) {
    const resolved = resolveExplanationReorderTarget(source, intent);
    if (!resolved) return false;
    return (
      reorderLayoutSectionInTransaction(
        editor.state.tr,
        source.pos,
        resolved.layoutPos,
        resolved.targetIndex,
        getScaffoldCapabilitiesForEditor(editor).layouts.registry,
      ) !== null
    );
  },
  apply(editor, source, intent) {
    const resolved = resolveExplanationReorderTarget(source, intent);
    if (!resolved) return false;
    return reorderLayoutSectionAt(
      editor,
      source.pos,
      resolved.layoutPos,
      resolved.targetIndex,
      getScaffoldCapabilitiesForEditor(editor).layouts.registry,
    );
  },
  describeDestination(_editor, source, intent) {
    const resolved = resolveExplanationReorderTarget(source, intent);
    const { parent } = source;
    if (!resolved || !parent) return null;
    const sections = Array.from({ length: parent.childCount }, (_, index) => parent.child(index));
    const [moved] = sections.splice(source.index, 1);
    if (!moved) return null;
    sections.splice(resolved.targetIndex, 0, moved);
    const explanationIndices: number[] = [];
    sections.forEach((section, index) => {
      if (isStickyIllustrationExplanationSection(section)) explanationIndices.push(index);
    });
    const stepPos = explanationIndices.indexOf(resolved.targetIndex);
    if (stepPos < 0) return null;
    return `position ${stepPos + 1} of ${explanationIndices.length}`;
  },
};

function isStickyExplanationContext(context: MovementNodeContext): boolean {
  return isStickyIllustrationExplanationSection(context.node);
}

function resolveExplanationReorderTarget(
  source: MovementNodeContext,
  intent: AnyMovementIntent,
): { readonly layoutPos: number; readonly targetIndex: number } | null {
  if (
    !(intent instanceof MoveContainedBeforeTarget) &&
    !(intent instanceof MoveContainedAfterTarget)
  ) {
    return null;
  }
  const target = intent.target.context;
  if (!isStickyExplanationContext(source) || !isStickyExplanationContext(target)) return null;
  if (source.parentPos === null || source.parentPos !== target.parentPos) return null;
  if (!source.parent) return null;

  let targetIndex = target.index;
  if (source.index < target.index) targetIndex -= 1;
  if (intent instanceof MoveContainedAfterTarget) targetIndex += 1;

  if (
    !canReorderStickyIllustrationSection({
      layout: source.parent,
      section: source.node,
      sourceIndex: source.index,
      targetIndex,
    })
  ) {
    return null;
  }

  return {
    layoutPos: source.parentPos,
    targetIndex,
  };
}

function createStickyIllustrationAuthoringReorderProjection(
  getSourceElement: () => HTMLElement | null,
): AuthoringContainedMovementProjection {
  let parentToExplanationIndex = new Map<number, number>();
  let activeSourceExplanationIndex = 0;
  const inner = createAuthoringContainedReorderProjection({
    axis: "vertical",
    getSiblingElements: stickyIllustrationExplanationSiblingElements,
    getSourceElement,
  });

  return {
    clear() {
      parentToExplanationIndex = new Map();
      inner.clear();
    },
    project(destinationParentIndex) {
      const mapped =
        parentToExplanationIndex.get(destinationParentIndex) ?? activeSourceExplanationIndex;
      inner.project(mapped);
    },
    start(sourceParentIndex) {
      const sourceElement = getSourceElement();
      if (!sourceElement) return false;
      const allSiblings = stickyIllustrationAllSiblingElements(sourceElement);
      const mapping = new Map<number, number>();
      let explanationIndex = 0;
      allSiblings.forEach((element, parentIndex) => {
        if (isStickyIllustrationExplanationElement(element)) {
          mapping.set(parentIndex, explanationIndex);
          explanationIndex += 1;
        }
      });
      const mappedSource = mapping.get(sourceParentIndex);
      if (mappedSource === undefined) return false;
      parentToExplanationIndex = mapping;
      activeSourceExplanationIndex = mappedSource;
      return inner.start(mappedSource);
    },
  };
}

function stickyIllustrationAllSiblingElements(sourceElement: HTMLElement): HTMLElement[] {
  return resolveAuthoringNodeViewSiblingElements(sourceElement, (element) =>
    element.matches(STICKY_ILLUSTRATION_AUTHORING_SECTION_SELECTOR),
  );
}

function stickyIllustrationExplanationSiblingElements(sourceElement: HTMLElement): HTMLElement[] {
  return stickyIllustrationAllSiblingElements(sourceElement).filter(
    isStickyIllustrationExplanationElement,
  );
}

function isStickyIllustrationExplanationElement(element: HTMLElement): boolean {
  return element.querySelector(STICKY_ILLUSTRATION_EXPLANATION_SURFACE_SELECTOR) !== null;
}

function resolveStickyIllustrationAuthoringSectionElement(
  nodeViewElement: HTMLElement | null,
): HTMLElement | null {
  if (!nodeViewElement) return null;
  if (nodeViewElement.matches(STICKY_ILLUSTRATION_AUTHORING_SECTION_SELECTOR)) {
    return nodeViewElement;
  }
  return nodeViewElement.querySelector<HTMLElement>(
    `:scope > ${STICKY_ILLUSTRATION_AUTHORING_SECTION_SELECTOR}`,
  );
}
