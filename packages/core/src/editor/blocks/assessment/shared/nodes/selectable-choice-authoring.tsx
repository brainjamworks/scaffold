import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditorState,
  type NodeViewProps,
} from "@tiptap/react";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";
import {
  ArrowsClockwiseIcon as ArrowsClockwise,
  InfoIcon as Info,
  TextAaIcon as TextAa,
  XIcon as X,
} from "@phosphor-icons/react";
import type { ImageBlockAttrs, McqChoiceLayout } from "@scaffold/contracts";
import { useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";

import { resolveStableNode } from "@/document/model/identity/resolve-stable-node";
import { richTextDocumentToAssessmentFeedback } from "../model/private-assessment-attrs";
import { deleteAssessmentChoice } from "../model/delete-assessment-choice";
import { SelectableChoiceMedia } from "@/editor/assessment/shared/runtime/SelectableChoiceMedia";
import {
  FilePickerModal,
  type FilePickerResult,
} from "@/editor/media/authoring/picker/LazyFilePickerModal";
import { containedMovementTargetAttributes } from "@/editor/movement/view/movement-dom";
import { ContainedMovementHandle } from "@/editor/movement/view/ContainedMovementHandle";
import {
  createAuthoringContainedReorderProjection,
  resolveAuthoringNodeViewSiblingElements,
} from "@/editor/movement/view/authoring-contained-reorder-projection";
import { authoringMovementSnapshotChromeAttributes } from "@/editor/movement/view/authoring-movement-presentation";
import { Placeholder } from "@/editor/prosemirror/placeholder/Placeholder";
import { createFieldContentEditorExtensions } from "@/editor/rich-text/authoring/field-content-extensions";
import { EditableOverlayPopover } from "@/editor/rich-text/authoring/nested-overlay/EditableOverlayPopoverShell";
import { useScaffoldArtifactIdentity } from "@/host/providers/ScaffoldArtifactIdentityProvider";
import {
  isScaffoldRichTextDocumentEmpty,
  toTiptapRichTextDocument,
  type ScaffoldRichTextDocument,
} from "@/schemas/rich-text";
import {
  parseSelectableChoiceMedia,
  SelectableChoiceAttrsSchema,
  type SelectableChoiceAttrs,
} from "@/schemas/shared";
import { Button } from "@/ui/components/Button/Button";
import { Input, Label } from "@/ui/components/Input/Input";
import { MediaEmptyAction } from "@/ui/components/app/MediaEmptyAction/MediaEmptyAction";
import { iconSm } from "@/ui/tokens/icon-sizes";
import {
  AssessmentChoiceAuthoringAction,
  AssessmentChoiceAuthoringRow,
} from "@/ui/components/course/AssessmentChoiceAuthoringRow/AssessmentChoiceAuthoringRow";
import "@/editor/assessment/shared/chrome/assessment-feedback-popover.css";

import {
  createSelectableChoiceNode,
  choiceCorrectnessUnavailableReason,
  emptyPrivateChoiceState,
  readPrivateChoiceState,
  resolveChoiceAssessmentParent,
  resolveChoiceLayout,
  setPrivateChoiceFeedback,
  setSelectableChoiceMedia,
  toggleChoiceCorrect,
} from "./selectable-choice";
import { isValidEditorDocPos } from "@/editor/prosemirror/position/document-position";
import { safeGetPos } from "@/editor/prosemirror/position/node-view-position";

export const SelectableChoiceAuthoringNode = createSelectableChoiceNode({
  addNodeView: () => ReactNodeViewRenderer(SelectableChoiceAuthoringNodeView),
});

interface ChoiceMediaPickerSession {
  readonly token: number;
  readonly editor: NodeViewProps["editor"];
  readonly artifactId: string | null;
  readonly docRootKey: string;
  readonly parentAssessmentId: string | null;
  readonly choiceId: string;
  readonly choiceLayout: McqChoiceLayout;
}

interface ChoiceAltEditorSession {
  readonly token: number;
  readonly editor: NodeViewProps["editor"];
  readonly artifactId: string | null;
  readonly docRootKey: string;
  readonly parentAssessmentId: string | null;
  readonly choiceId: string;
}

function SelectableChoiceAuthoringNodeView(props: NodeViewProps) {
  const [presentationElement, setPresentationElement] = useState<HTMLDivElement | null>(null);
  const reorderProjection = useMemo(
    () =>
      createAuthoringContainedReorderProjection({
        axis: "vertical",
        getSiblingElements: (sourceElement) =>
          resolveAuthoringNodeViewSiblingElements(
            sourceElement,
            (element) => element.getAttribute("data-node") === "selectable-choice",
          ),
        getSourceElement: () => presentationElement,
      }),
    [presentationElement],
  );
  const { artifactId } = useScaffoldArtifactIdentity();
  const parsed = SelectableChoiceAttrsSchema.safeParse(props.node.attrs);
  const attrs: SelectableChoiceAttrs = parsed.success ? parsed.data : { id: "" };
  const media = parseSelectableChoiceMedia(props.node.attrs["media"]);
  const pickerTriggerRef = useRef<HTMLButtonElement>(null);
  const altTriggerRef = useRef<HTMLButtonElement>(null);
  const altInputRef = useRef<HTMLInputElement>(null);
  const pickerTokenCounterRef = useRef(0);
  const pickerSessionRef = useRef<ChoiceMediaPickerSession | null>(null);
  const [activePickerSession, setActivePickerSession] = useState<ChoiceMediaPickerSession | null>(
    null,
  );
  const altTokenCounterRef = useRef(0);
  const altSessionRef = useRef<ChoiceAltEditorSession | null>(null);
  const [activeAltSession, setActiveAltSession] = useState<ChoiceAltEditorSession | null>(null);
  const [altDraft, setAltDraft] = useState("");
  const popoverId = useId();
  const altInputId = useId();
  const richTextPluginKey = useMemo(
    () => `assessment-choice-feedback-rich-text-${popoverId.replace(/[^A-Za-z0-9_-]/g, "")}`,
    [popoverId],
  );
  const extensions = useMemo(
    () => [
      ...createFieldContentEditorExtensions(),
      Placeholder.configure({
        includeChildren: false,
        placeholder: "Feedback for this choice",
        showOnlyCurrent: false,
        showOnlyWhenEditable: true,
      }),
    ],
    [],
  );
  const latestTargetContext = useRef({
    artifactId,
    choiceId: attrs.id,
    editor: props.editor,
    getPos: props.getPos,
  });

  const currentChoicePos = (editor = props.editor) => {
    return resolveSelectableChoicePos(editor, props.getPos);
  };

  const privateChoiceState = useEditorState({
    editor: props.editor,
    selector: ({ editor }) => {
      const currentPos = currentChoicePos();
      return currentPos !== null
        ? readPrivateChoiceState(editor, currentPos, attrs.id)
        : emptyPrivateChoiceState;
    },
  });
  const choicePosition = useEditorState({
    editor: props.editor,
    selector: ({ editor }) => {
      const currentPos = currentChoicePos(editor);
      return currentPos !== null
        ? readSiblingPosition(editor, currentPos, "selectable_choice")
        : { count: 1, index: 1 };
    },
  });
  const choiceLayout = useEditorState({
    editor: props.editor,
    selector: ({ editor }) => {
      const currentPos = currentChoicePos(editor);
      return currentPos !== null ? resolveChoiceLayout(editor, currentPos) : "list";
    },
  });
  const correctnessUnavailableReason = useEditorState({
    editor: props.editor,
    selector: ({ editor }) => {
      const currentPos = currentChoicePos(editor);
      return currentPos === null
        ? undefined
        : choiceCorrectnessUnavailableReason(editor, currentPos);
    },
  });

  const sessionIdentityKey = `${artifactId ?? ""}\0${attrs.id}\0${choiceLayout}`;
  const [lastSessionIdentityKey, setLastSessionIdentityKey] = useState(sessionIdentityKey);
  if (lastSessionIdentityKey !== sessionIdentityKey) {
    setLastSessionIdentityKey(sessionIdentityKey);
    setActivePickerSession(null);
    setActiveAltSession(null);
  }

  const pos = safeGetPos(props.getPos);
  const hasFeedback = !isScaffoldRichTextDocumentEmpty(privateChoiceState.feedback?.document);
  const choiceText = props.node.textContent.trim();
  const mediaAlt = media?.alt?.trim() ?? "";
  const choiceLabel = choiceText || mediaAlt || `choice ${choicePosition.index}`;
  const fieldKey = `assessment:${attrs.id}:feedback`;

  const invalidatePickerSession = () => {
    pickerTokenCounterRef.current += 1;
    pickerSessionRef.current = null;
    setActivePickerSession(null);
  };

  const invalidateAltSession = () => {
    altTokenCounterRef.current += 1;
    altSessionRef.current = null;
    setActiveAltSession(null);
  };

  useEffect(() => {
    latestTargetContext.current = {
      artifactId,
      choiceId: attrs.id,
      editor: props.editor,
      getPos: props.getPos,
    };
  }, [artifactId, attrs.id, props.editor, props.getPos]);

  useEffect(() => {
    const pickerSession = pickerSessionRef.current;
    if (
      pickerSession &&
      (pickerSession.editor !== props.editor ||
        pickerSession.artifactId !== artifactId ||
        pickerSession.choiceId !== attrs.id ||
        pickerSession.choiceLayout !== choiceLayout)
    ) {
      pickerTokenCounterRef.current += 1;
      pickerSessionRef.current = null;
    }

    const altSession = altSessionRef.current;
    if (
      altSession &&
      (media === null ||
        altSession.editor !== props.editor ||
        altSession.artifactId !== artifactId ||
        altSession.choiceId !== attrs.id)
    ) {
      altTokenCounterRef.current += 1;
      altSessionRef.current = null;
    }
  }, [artifactId, attrs.id, choiceLayout, media, props.editor]);

  const invalidatePickerFromSubscription = useEffectEvent(invalidatePickerSession);
  const invalidateAltFromSubscription = useEffectEvent(invalidateAltSession);

  useEffect(() => {
    const handleTransaction = ({ transaction }: { transaction: Transaction }) => {
      if (!transaction.docChanged) return;
      const fullDocReplace = isFullDocumentReplaceTransaction(transaction);
      const currentDocRootKey = readDocumentRootKey(props.editor);

      const pickerSession = pickerSessionRef.current;
      if (pickerSession) {
        const liveTarget = fullDocReplace
          ? null
          : resolveLiveChoiceTarget(props.editor, pickerSession.choiceId);
        const stillValid =
          liveTarget !== null &&
          pickerSession.editor === props.editor &&
          pickerSession.docRootKey === currentDocRootKey &&
          liveTarget.parentAssessmentId === pickerSession.parentAssessmentId &&
          liveTarget.choiceLayout === pickerSession.choiceLayout;
        if (!stillValid) {
          invalidatePickerFromSubscription();
        }
      }

      const altSession = altSessionRef.current;
      if (altSession) {
        const liveTarget = fullDocReplace
          ? null
          : resolveLiveChoiceTarget(props.editor, altSession.choiceId);
        const liveMedia = liveTarget
          ? parseSelectableChoiceMedia(liveTarget.node.attrs["media"])
          : null;
        const stillValid =
          liveTarget !== null &&
          liveMedia !== null &&
          altSession.editor === props.editor &&
          altSession.docRootKey === currentDocRootKey &&
          liveTarget.parentAssessmentId === altSession.parentAssessmentId;
        if (!stillValid) {
          invalidateAltFromSubscription();
        }
      }
    };

    const handleDestroy = () => {
      invalidatePickerFromSubscription();
      invalidateAltFromSubscription();
    };

    props.editor.on("transaction", handleTransaction);
    props.editor.on("destroy", handleDestroy);
    return () => {
      props.editor.off("transaction", handleTransaction);
      props.editor.off("destroy", handleDestroy);
    };
  }, [props.editor]);

  useEffect(() => {
    return () => {
      pickerTokenCounterRef.current += 1;
      pickerSessionRef.current = null;
      altTokenCounterRef.current += 1;
      altSessionRef.current = null;
    };
  }, []);

  const feedbackTarget = useMemo(
    () => ({
      kind: "attr" as const,
      read: () => {
        const latest = latestTargetContext.current;
        const currentPos = resolveSelectableChoicePos(latest.editor, latest.getPos);
        return currentPos !== null
          ? toTiptapRichTextDocument(
              readPrivateChoiceState(latest.editor, currentPos, attrs.id).feedback?.document,
            )
          : null;
      },
      write: (
        nextDocument: ScaffoldRichTextDocument,
        dispatch: (transaction: Transaction) => void,
      ) => {
        const latest = latestTargetContext.current;
        const currentPos = resolveSelectableChoicePos(latest.editor, latest.getPos);
        if (currentPos === null) return;
        setPrivateChoiceFeedback(
          latest.editor,
          currentPos,
          attrs.id,
          richTextDocumentToAssessmentFeedback(nextDocument),
          dispatch,
        );
      },
    }),
    [attrs.id],
  );

  const toggleCorrect = () => {
    const currentPos = currentChoicePos();
    if (currentPos === null) return;
    toggleChoiceCorrect(props.editor, currentPos);
  };

  const deleteChoice = () => {
    invalidatePickerSession();
    invalidateAltSession();
    const currentPos = currentChoicePos();
    if (currentPos === null) return;
    deleteAssessmentChoice(props.editor, currentPos);
  };

  const restorePickerTriggerFocus = useCallback(() => {
    window.requestAnimationFrame(() => {
      const target = pickerTriggerRef.current;
      if (target?.isConnected) {
        target.focus({ preventScroll: true });
      }
    });
  }, []);

  const openMediaPicker = () => {
    if (!attrs.id || props.editor.isDestroyed) return;
    const liveTarget = resolveLiveChoiceTarget(props.editor, attrs.id);
    if (!liveTarget) return;
    invalidateAltSession();
    const token = pickerTokenCounterRef.current + 1;
    pickerTokenCounterRef.current = token;
    const nextSession: ChoiceMediaPickerSession = {
      token,
      editor: props.editor,
      artifactId,
      docRootKey: readDocumentRootKey(props.editor),
      parentAssessmentId: liveTarget.parentAssessmentId,
      choiceId: attrs.id,
      choiceLayout: liveTarget.choiceLayout,
    };
    pickerSessionRef.current = nextSession;
    setActivePickerSession(nextSession);
  };

  const handlePickerOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      openMediaPicker();
      return;
    }
    const hadSession = pickerSessionRef.current !== null;
    invalidatePickerSession();
    if (hadSession) {
      restorePickerTriggerFocus();
    }
  };

  const handleMediaPickerResolved = (result: FilePickerResult, expectedToken: number | null) => {
    const session = pickerSessionRef.current;
    const latest = latestTargetContext.current;
    if (!session || expectedToken === null || session.token !== expectedToken) {
      return false;
    }
    if (
      session.editor !== latest.editor ||
      session.editor.isDestroyed ||
      session.artifactId !== latest.artifactId ||
      session.choiceId !== latest.choiceId ||
      session.docRootKey !== readDocumentRootKey(session.editor)
    ) {
      invalidatePickerSession();
      return false;
    }
    const liveTarget = resolveLiveChoiceTarget(session.editor, session.choiceId);
    if (
      !liveTarget ||
      liveTarget.parentAssessmentId !== session.parentAssessmentId ||
      liveTarget.choiceLayout !== session.choiceLayout
    ) {
      invalidatePickerSession();
      return false;
    }
    const liveMedia = parseSelectableChoiceMedia(liveTarget.node.attrs["media"]);
    const nextMedia = applyChoiceMediaPickerResult(result, liveMedia);
    if (!nextMedia) {
      return false;
    }
    invalidatePickerSession();
    const committed = setSelectableChoiceMedia(session.editor, liveTarget.pos, nextMedia, {
      expectedChoiceId: session.choiceId,
    });
    if (committed) {
      restorePickerTriggerFocus();
    }
    return committed;
  };

  const openAltEditor = () => {
    if (!attrs.id || props.editor.isDestroyed) return;
    const liveTarget = resolveLiveChoiceTarget(props.editor, attrs.id);
    if (!liveTarget) return;
    const liveMedia = parseSelectableChoiceMedia(liveTarget.node.attrs["media"]);
    if (!liveMedia) return;
    invalidatePickerSession();
    const token = altTokenCounterRef.current + 1;
    altTokenCounterRef.current = token;
    const nextSession: ChoiceAltEditorSession = {
      token,
      editor: props.editor,
      artifactId,
      docRootKey: readDocumentRootKey(props.editor),
      parentAssessmentId: liveTarget.parentAssessmentId,
      choiceId: attrs.id,
    };
    altSessionRef.current = nextSession;
    setAltDraft(liveMedia.alt ?? "");
    setActiveAltSession(nextSession);
  };

  const handleAltOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      openAltEditor();
      return;
    }
    invalidateAltSession();
  };

  const commitAltText = (nextAltValue: string, expectedToken: number | null) => {
    const session = altSessionRef.current;
    const latest = latestTargetContext.current;
    if (!session || expectedToken === null || session.token !== expectedToken) {
      return false;
    }
    if (
      session.editor !== latest.editor ||
      session.editor.isDestroyed ||
      session.artifactId !== latest.artifactId ||
      session.choiceId !== latest.choiceId ||
      session.docRootKey !== readDocumentRootKey(session.editor)
    ) {
      invalidateAltSession();
      return false;
    }
    const liveTarget = resolveLiveChoiceTarget(session.editor, session.choiceId);
    if (!liveTarget || liveTarget.parentAssessmentId !== session.parentAssessmentId) {
      invalidateAltSession();
      return false;
    }
    const liveMedia = parseSelectableChoiceMedia(liveTarget.node.attrs["media"]);
    if (!liveMedia) {
      invalidateAltSession();
      return false;
    }
    const trimmedAlt = nextAltValue.trim();
    const currentAlt = (liveMedia.alt ?? "").trim();
    invalidateAltSession();
    window.requestAnimationFrame(() => {
      if (altTriggerRef.current?.isConnected) {
        altTriggerRef.current.focus({ preventScroll: true });
      }
    });
    if (
      trimmedAlt === currentAlt &&
      (liveMedia.alt === undefined ? trimmedAlt === "" : liveMedia.alt === trimmedAlt)
    ) {
      return true;
    }
    const nextMedia: ImageBlockAttrs =
      liveMedia.mode === "managed"
        ? trimmedAlt
          ? { mode: "managed", mediaId: liveMedia.mediaId, alt: trimmedAlt }
          : { mode: "managed", mediaId: liveMedia.mediaId }
        : trimmedAlt
          ? { mode: "external", src: liveMedia.src, alt: trimmedAlt }
          : { mode: "external", src: liveMedia.src };
    return setSelectableChoiceMedia(session.editor, liveTarget.pos, nextMedia, {
      expectedChoiceId: session.choiceId,
    });
  };

  const removeMedia = () => {
    invalidatePickerSession();
    invalidateAltSession();
    const liveTarget = resolveLiveChoiceTarget(props.editor, attrs.id);
    if (!liveTarget) return;
    const removed = setSelectableChoiceMedia(props.editor, liveTarget.pos, null, {
      expectedChoiceId: attrs.id,
    });
    if (removed) {
      restorePickerTriggerFocus();
    }
  };

  const livePickerSession =
    activePickerSession !== null &&
    activePickerSession.editor === props.editor &&
    activePickerSession.artifactId === artifactId &&
    activePickerSession.choiceId === attrs.id &&
    activePickerSession.choiceLayout === choiceLayout
      ? activePickerSession
      : null;

  const liveAltSession =
    activeAltSession !== null &&
    media !== null &&
    activeAltSession.editor === props.editor &&
    activeAltSession.artifactId === artifactId &&
    activeAltSession.choiceId === attrs.id
      ? activeAltSession
      : null;

  const showMediaSlot = choiceLayout === "visual-cards" || media !== null;
  const mediaSlot = showMediaSlot ? (
    <SelectableChoiceMedia
      media={media}
      variant="authoring"
      emptyAction={
        <MediaEmptyAction
          ref={pickerTriggerRef}
          {...authoringMovementSnapshotChromeAttributes()}
          onClick={(event) => {
            event.stopPropagation();
            openMediaPicker();
          }}
          aria-label={`Add image for ${choiceLabel}`}
          label="Add image"
          className="sc-app-assessment-choice__media-empty-action"
        />
      }
      overlayActions={
        media ? (
          <>
            <EditableOverlayPopover.Root
              open={liveAltSession !== null}
              onOpenChange={handleAltOpenChange}
            >
              <EditableOverlayPopover.Trigger asChild>
                <AssessmentChoiceAuthoringAction
                  ref={altTriggerRef}
                  {...authoringMovementSnapshotChromeAttributes()}
                  active={Boolean(mediaAlt)}
                  intent="options"
                  label={`Edit alt text for ${choiceLabel}`}
                  owner="app"
                  className="sc-app-assessment-choice__media-action"
                >
                  <TextAa size={iconSm} aria-hidden />
                </AssessmentChoiceAuthoringAction>
              </EditableOverlayPopover.Trigger>
              <EditableOverlayPopover.Portal>
                <EditableOverlayPopover.Content
                  align="end"
                  description="Describe this image for screen readers. Leave blank if decorative."
                  icon={<TextAa size={iconSm} />}
                  side="bottom"
                  title="Alt text"
                  tone="neutral"
                  onOpenAutoFocus={(event) => {
                    event.preventDefault();
                    const focusInput = () => {
                      const input = altInputRef.current;
                      if (!input?.isConnected) return;
                      input.focus({ preventScroll: true });
                      input.select();
                    };
                    focusInput();
                    window.requestAnimationFrame(focusInput);
                  }}
                  onCloseAutoFocus={(event) => {
                    if (altTriggerRef.current?.isConnected) {
                      event.preventDefault();
                      altTriggerRef.current.focus({ preventScroll: true });
                    }
                  }}
                  footerStart={
                    mediaAlt ? (
                      <EditableOverlayPopover.TextAction
                        tone="danger"
                        onClick={() => {
                          commitAltText("", liveAltSession?.token ?? null);
                        }}
                      >
                        Clear alt text
                      </EditableOverlayPopover.TextAction>
                    ) : undefined
                  }
                  footerEnd={
                    <div className="sc-app-assessment-choice__alt-actions">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => handleAltOpenChange(false)}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        onClick={() => {
                          commitAltText(altDraft, liveAltSession?.token ?? null);
                        }}
                      >
                        Save
                      </Button>
                    </div>
                  }
                >
                  <form
                    className="sc-app-assessment-choice__alt-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      commitAltText(altDraft, liveAltSession?.token ?? null);
                    }}
                  >
                    <Label htmlFor={altInputId}>Image alt text</Label>
                    <Input
                      ref={altInputRef}
                      id={altInputId}
                      type="text"
                      placeholder="Describe for screen readers"
                      value={altDraft}
                      onChange={(event) => setAltDraft(event.target.value)}
                    />
                  </form>
                </EditableOverlayPopover.Content>
              </EditableOverlayPopover.Portal>
            </EditableOverlayPopover.Root>
            <AssessmentChoiceAuthoringAction
              ref={pickerTriggerRef}
              {...authoringMovementSnapshotChromeAttributes()}
              intent="options"
              label={`Replace image for ${choiceLabel}`}
              onClick={openMediaPicker}
              owner="app"
              className="sc-app-assessment-choice__media-action"
            >
              <ArrowsClockwise size={iconSm} aria-hidden />
            </AssessmentChoiceAuthoringAction>
            <AssessmentChoiceAuthoringAction
              {...authoringMovementSnapshotChromeAttributes()}
              intent="delete"
              label={`Remove image for ${choiceLabel}`}
              onClick={removeMedia}
              owner="app"
              className="sc-app-assessment-choice__media-action"
            >
              <X size={iconSm} aria-hidden />
            </AssessmentChoiceAuthoringAction>
          </>
        ) : undefined
      }
    />
  ) : undefined;

  const feedbackControl = (
    <EditableOverlayPopover.Root>
      <EditableOverlayPopover.Trigger asChild>
        <AssessmentChoiceAuthoringAction
          {...authoringMovementSnapshotChromeAttributes()}
          active={hasFeedback}
          intent="feedback"
          label={hasFeedback ? "Edit feedback" : "Add feedback"}
          owner="app"
        >
          <Info size={iconSm} weight={hasFeedback ? "fill" : "regular"} />
        </AssessmentChoiceAuthoringAction>
      </EditableOverlayPopover.Trigger>
      <EditableOverlayPopover.Portal>
        <EditableOverlayPopover.Content
          align="start"
          description="Shown to learners after they answer."
          icon={<Info size={iconSm} weight="fill" />}
          side="bottom"
          title="Feedback"
          tone="feedback"
          editor={{
            ariaLabel: "Feedback editor",
            bubbleMenuPluginKey: richTextPluginKey,
            className:
              "sc-course-assessment-feedback-editor-field sc-course-assessment-feedback-rich-text",
            extensions,
            fieldKey,
            outerEditor: props.editor,
            placeholder: "Feedback for this choice",
            syncKey: privateChoiceState.feedback?.document,
            target: feedbackTarget,
          }}
        />
      </EditableOverlayPopover.Portal>
    </EditableOverlayPopover.Root>
  );

  return (
    <NodeViewWrapper
      ref={setPresentationElement}
      {...props.HTMLAttributes}
      data-node="selectable-choice"
      data-choice-id={attrs.id}
      {...containedMovementTargetAttributes()}
    >
      <AssessmentChoiceAuthoringRow
        correct={privateChoiceState.isCorrect}
        correctnessLabel={`Toggle whether ${choiceLabel} is correct`}
        {...(correctnessUnavailableReason ? { correctnessUnavailableReason } : {})}
        feedbackControl={feedbackControl}
        layout={choiceLayout}
        {...(mediaSlot ? { media: mediaSlot } : {})}
        onToggleCorrect={toggleCorrect}
        deleteAction={{
          label: `Delete choice ${choicePosition.index}`,
          onAction: deleteChoice,
          ...(choicePosition.count <= 1
            ? { unavailableReason: "An assessment must contain at least one choice." }
            : {}),
        }}
        movementControl={
          <ContainedMovementHandle
            getPresentationElement={() => presentationElement}
            getSourcePos={() => safeGetPos(props.getPos)}
            label="choice"
            projection={reorderProjection}
            sourceKey={attrs.id}
            sourcePos={pos}
            className="sc-app-contained-movement-handle--row-offset"
          />
        }
      >
        <NodeViewContent />
      </AssessmentChoiceAuthoringRow>
      {showMediaSlot ? (
        <FilePickerModal
          open={livePickerSession !== null}
          onOpenChange={handlePickerOpenChange}
          kind="media"
          allowedMediaTypes={["image"]}
          defaultMediaType="image"
          title={media ? "Replace choice image" : "Add choice image"}
          onResolved={(result) =>
            handleMediaPickerResolved(result, livePickerSession?.token ?? null)
          }
          returnFocusRef={pickerTriggerRef}
        />
      ) : null}
    </NodeViewWrapper>
  );
}

function applyChoiceMediaPickerResult(
  result: FilePickerResult,
  previousMedia: ImageBlockAttrs | null = null,
): ImageBlockAttrs | null {
  const pickedAlt = result.alt?.trim();
  const preservedAlt = previousMedia?.alt?.trim();
  const nextAlt = pickedAlt ? pickedAlt : preservedAlt ? preservedAlt : undefined;

  if (result.source === "upload" && result.upload) {
    return {
      mode: "managed",
      mediaId: result.upload.id,
      ...(nextAlt ? { alt: nextAlt } : {}),
    };
  }
  if (result.source === "browse" && result.browse) {
    return {
      mode: "managed",
      mediaId: result.browse.id,
      ...(nextAlt ? { alt: nextAlt } : {}),
    };
  }
  if (result.source === "url" && result.url) {
    return {
      mode: "external",
      src: result.url,
      ...(nextAlt ? { alt: nextAlt } : {}),
    };
  }
  return null;
}

function resolveLiveChoiceTarget(
  editor: NodeViewProps["editor"],
  choiceId: string,
): {
  pos: number;
  node: ProseMirrorNode;
  parentAssessmentId: string | null;
  choiceLayout: McqChoiceLayout;
} | null {
  if (editor.isDestroyed || !choiceId) return null;
  const resolved = resolveStableNode(editor.state.doc, {
    id: choiceId,
    nodeType: "selectable_choice",
  });
  if (resolved.status !== "ready") return null;
  const parent = resolveChoiceAssessmentParent(editor, resolved.pos);
  const parentAssessmentId =
    parent && typeof parent.node.attrs["id"] === "string" ? parent.node.attrs["id"] : null;
  return {
    pos: resolved.pos,
    node: resolved.node,
    parentAssessmentId,
    choiceLayout: resolveChoiceLayout(editor, resolved.pos),
  };
}

function readDocumentRootKey(editor: NodeViewProps["editor"]): string {
  const firstChild = editor.state.doc.firstChild;
  if (!firstChild) return "";
  const rootId = typeof firstChild.attrs["id"] === "string" ? firstChild.attrs["id"] : "";
  const nestedChild = firstChild.firstChild;
  const nestedId =
    nestedChild && typeof nestedChild.attrs["id"] === "string" ? nestedChild.attrs["id"] : "";
  return `${firstChild.type.name}:${rootId}:${nestedChild?.type.name ?? ""}:${nestedId}`;
}

function isFullDocumentReplaceTransaction(transaction: Transaction): boolean {
  return transaction.steps.some((step, index) => {
    if (!(step instanceof ReplaceStep)) return false;
    const beforeDoc = transaction.docs[index];
    return beforeDoc !== undefined && step.from === 0 && step.to === beforeDoc.content.size;
  });
}

function resolveSelectableChoicePos(
  editor: NodeViewProps["editor"],
  getPos: NodeViewProps["getPos"],
): number | null {
  const currentPos = safeGetPos(getPos);
  if (!isValidEditorDocPos(editor, currentPos)) return null;
  const currentNode = editor.state.doc.nodeAt(currentPos);
  return currentNode?.type.name === "selectable_choice" ? currentPos : null;
}

function readSiblingPosition(
  editor: NodeViewProps["editor"],
  pos: number,
  typeName: string,
): { count: number; index: number } {
  const $pos = editor.state.doc.resolve(pos);
  const parent = $pos.parent;
  const parentStart = $pos.start();
  let count = 0;
  let index = 1;

  parent.forEach((child, offset) => {
    if (child.type.name !== typeName) return;
    count += 1;
    if (parentStart + offset <= pos) {
      index = count;
    }
  });

  return { count, index };
}
