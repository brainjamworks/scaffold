import { PlayIcon as Play } from "@phosphor-icons/react";
import { useId, type MouseEvent } from "react";

import {
  AuthoringChromeKind,
  authoringChromeAttributes,
} from "@/editor/interactions/dom/authoring-chrome";
import { cn } from "@/lib/cn";
import { iconSm } from "@/ui/tokens/icon-sizes";

interface FlowAppearancePreviewButtonProps {
  className?: string;
  isPreviewing: boolean;
  onPreview: () => void;
  prefersReducedMotion?: boolean;
  reducedMotionNotice?: string | null;
}

export function FlowAppearancePreviewButton({
  className,
  isPreviewing,
  onPreview,
  prefersReducedMotion = false,
  reducedMotionNotice = null,
}: FlowAppearancePreviewButtonProps) {
  const noticeId = useId();
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    onPreview();
  };

  return (
    <>
      <button
        type="button"
        contentEditable={false}
        {...authoringChromeAttributes(AuthoringChromeKind.Trigger)}
        data-flow-appearance-preview-trigger=""
        aria-label="Preview appearance"
        aria-pressed={isPreviewing}
        aria-describedby={reducedMotionNotice ? noticeId : undefined}
        title={
          prefersReducedMotion
            ? "Preview appearance (skipped while reduced motion is enabled)"
            : undefined
        }
        onMouseDown={(event) => event.preventDefault()}
        onClick={handleClick}
        className={cn("sc-app-flow-appearance-preview", className)}
      >
        <Play size={iconSm} aria-hidden />
        <span>Preview appearance</span>
      </button>
      {reducedMotionNotice ? (
        <span
          id={noticeId}
          role="status"
          aria-live="polite"
          contentEditable={false}
          data-flow-appearance-preview-notice=""
          className="sc-app-flow-appearance-preview-notice"
        >
          {reducedMotionNotice}
        </span>
      ) : null}
    </>
  );
}
