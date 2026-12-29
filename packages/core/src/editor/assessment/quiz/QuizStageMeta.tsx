import { useEditorState } from "@tiptap/react";
import type { Editor as TiptapEditor } from "@tiptap/core";
import {
  CopyIcon as Copy,
  GearSixIcon as GearSix,
  type Icon,
  TrashIcon as Trash,
} from "@phosphor-icons/react";

import { useUiLocale } from "@/host/providers/UiLocaleProvider";
import { IconButton } from "@/ui/components/IconButton/IconButton";
import * as Tooltip from "@/ui/components/Tooltip/Tooltip";
import { zIndex } from "@/ui/overlays/z-index";
import { iconSm } from "@/ui/tokens/icon-sizes";

import { formatQuizNumber, formatQuizQuestionPosition } from "./quiz-presentation";
import { questionTypeTag } from "./question-type-tags";
import type { ResolvedQuickAction } from "./quick-actions";

/**
 * Row above the active question content. Shows position + type tag on
 * the left, and the question-level actions on the right. Actions are
 * split into two clusters by a thin divider:
 *
 *   - per-question-type authoring actions (e.g. FillBlanks' "Create
 *     blank"), resolved from the active child block's registered
 *     authoringControls. Path-based settings are kept off this row.
 *   - standard authoring actions: settings, duplicate, delete.
 *
 * This metadata and every visible action are author-only App chrome.
 * The owned Tooltip retains Radix behaviour while the portal content
 * remains within the authoring overlay boundary.
 */
export function QuizStageMeta({
  activeIndex,
  editor,
  total,
  type,
  quickActions,
  onSettings,
  onDuplicate,
  onDelete,
}: {
  activeIndex: number;
  editor: TiptapEditor;
  total: number;
  type: string;
  quickActions: ResolvedQuickAction[];
  onSettings: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const locale = useUiLocale();
  return (
    <div className="sc-app-quiz__stage-meta" contentEditable={false} data-testid="quiz-stage-meta">
      <div className="sc-app-quiz__stage-meta-left">
        <span className="sc-app-quiz__stage-meta-position">
          {total > 1
            ? formatQuizQuestionPosition(activeIndex + 1, total, locale)
            : `Question ${formatQuizNumber(activeIndex + 1, locale)}`}
        </span>
        <span className="sc-app-quiz__stage-meta-sep">·</span>
        <span className="sc-app-quiz__stage-meta-type">{questionTypeTag(type)}</span>
      </div>
      <Tooltip.Provider delayDuration={300}>
        <div className="sc-app-quiz__stage-meta-actions">
          {quickActions.map((action) => (
            <QuizQuickActionButton key={action.id} action={action} editor={editor} />
          ))}
          {quickActions.length > 0 ? (
            <span aria-hidden className="sc-app-quiz__stage-meta-divider" />
          ) : null}
          <QuizStageAction icon={GearSix} label="Question settings" onClick={onSettings} />
          <QuizStageAction icon={Copy} label="Duplicate question" onClick={onDuplicate} />
          <QuizStageAction icon={Trash} label="Delete question" tone="danger" onClick={onDelete} />
        </div>
      </Tooltip.Provider>
    </div>
  );
}

/**
 * Subscribes only to the action's own `canRun` boolean. React's
 * `useSyncExternalStore` (via `useEditorState`) only re-renders this
 * button when the boolean flips, not on every cursor move. The rest
 * of the quiz tree stays out of the selection-change render path.
 */
function QuizQuickActionButton({
  action,
  editor,
}: {
  action: ResolvedQuickAction;
  editor: TiptapEditor;
}) {
  const canRun = useEditorState({
    editor,
    selector: ({ editor: liveEditor }) => action.canRun({ editor: liveEditor }),
  });
  if (!action.icon) return null;
  const Icon = action.icon;
  return (
    <QuizStageAction
      icon={Icon}
      label={action.label}
      className="sc-app-quiz__quick-action"
      disabled={!canRun}
      onClick={action.run}
    />
  );
}

function QuizStageAction({
  icon: Icon,
  label,
  className,
  disabled = false,
  tone = "default",
  onClick,
}: {
  icon: Icon;
  label: string;
  className?: string;
  disabled?: boolean;
  tone?: "default" | "danger";
  onClick: () => void;
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <IconButton
          type="button"
          size="lg"
          variant={tone === "danger" ? "danger" : "ghost"}
          className={`sc-app-quiz__stage-action${className ? ` ${className}` : ""}`}
          data-tone={tone}
          aria-label={label}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClick}
        >
          <Icon size={iconSm} aria-hidden />
        </IconButton>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="top"
          sideOffset={7}
          className="sc-app-quiz__action-tooltip"
          presentation="unskinned"
          style={{ zIndex: zIndex.tooltip }}
        >
          {label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
