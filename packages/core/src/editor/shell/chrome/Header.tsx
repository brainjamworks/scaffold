import { useState, type ReactNode, type Ref } from "react";

import { Wordmark } from "@/ui/components/app/Mark/Mark";
import { Pill, type PillVariant } from "@/ui/components/app/Pill/Pill";
import "./Header.css";

interface HeaderProps {
  /** Document title — editable. Persistence is adapter-side via port. */
  title: string;
  onTitleChange: (next: string) => void;
  titleInputRef?: Ref<HTMLInputElement> | undefined;
  /** Optional left slot (brand mark / logo lockup). */
  brand?: ReactNode;
  /** Application surface beneath the default Scaffold brand lockup. */
  brandSurface?: "light" | "dark";
  /** Optional right-aligned slot (share, present, settings, account). */
  actions?: ReactNode;
  /** Save controller identity. A replacement clears status from the previous session. */
  saveOwner?: object | null;
  saveFailureMessage?: string | undefined;
  /** Save state indicator — renders as a JetBrains Mono pill. */
  saveState?: "idle" | "saving" | "saved" | "error";
}

const SAVE_LABEL: Record<NonNullable<HeaderProps["saveState"]>, string> = {
  idle: "",
  saving: "Saving",
  saved: "Saved",
  error: "Save failed",
};

/* Triple-in-reserve mapping: saving stays neutral, saved uses the
 * affirmation teal pair, error uses the destructive coral pair. */
const SAVE_VARIANT: Record<NonNullable<HeaderProps["saveState"]>, PillVariant> = {
  idle: "neutral",
  saving: "neutral",
  saved: "success",
  error: "error",
};

export function canonicalizeDocumentTitle(title: string): string {
  return title.trim() || "Untitled";
}

export function Header({
  title,
  onTitleChange,
  titleInputRef,
  brand,
  brandSurface = "light",
  actions,
  saveOwner,
  saveState = "idle",
  saveFailureMessage,
}: HeaderProps) {
  const saveLabel = SAVE_LABEL[saveState];
  const failureMessage = saveState === "error" ? saveFailureMessage : undefined;
  const [announcement, setAnnouncement] = useState({
    owner: saveOwner,
    state: saveState,
    message: failureMessage ?? "",
    failureMessage,
  });
  if (
    announcement.owner !== saveOwner ||
    announcement.state !== saveState ||
    announcement.failureMessage !== failureMessage
  ) {
    const message =
      announcement.owner !== saveOwner
        ? (failureMessage ?? "")
        : (failureMessage ??
          (saveState === "error" ? "Save failed. Try saving again." : saveLabel));
    setAnnouncement({ owner: saveOwner, state: saveState, message, failureMessage });
  }

  return (
    <header className="sc-editor-header">
      <div className="sc-editor-header-inner">
        <div className="sc-editor-header-brand">
          {brand ?? <Wordmark surface={brandSurface} markSize={24} />}
        </div>

        <span aria-hidden="true" className="sc-editor-header-divider" />

        <input
          id="scaffold-document-title"
          name="scaffold-document-title"
          type="text"
          ref={titleInputRef}
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          onBlur={(e) => {
            const canonicalTitle = canonicalizeDocumentTitle(e.currentTarget.value);
            if (canonicalTitle !== e.currentTarget.value) onTitleChange(canonicalTitle);
          }}
          placeholder="Untitled"
          aria-label="Document title"
          className="sc-editor-header-title"
        />

        {saveLabel && (
          <Pill
            variant={SAVE_VARIANT[saveState]}
            size="md"
            tabular
            case="upper"
            className="sc-editor-header-save-pill"
          >
            {saveState === "saving" && (
              <span aria-hidden="true" className="sc-editor-header-save-dot" />
            )}
            {saveLabel}
          </Pill>
        )}

        <span
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className={failureMessage ? undefined : "sc-sr-only"}
        >
          {announcement.message}
        </span>

        {actions && <div className="sc-editor-header-actions">{actions}</div>}
      </div>
    </header>
  );
}
