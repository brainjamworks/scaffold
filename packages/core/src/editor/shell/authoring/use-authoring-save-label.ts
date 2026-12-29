import { useEffect, useState } from "react";

import type { ScaffoldAuthoringSaveState } from "./AuthoringHeaderActions";
import type { AuthoringSaveController, AuthoringSaveSnapshot } from "./authoring-save-controller";
import type { AuthoringSaveBinding } from "./use-authoring-save";

export function authoringSaveFailureMessage(binding: AuthoringSaveBinding): string | undefined {
  const failure = binding.status === "ready" ? binding.snapshot.lastFailure : null;
  if (failure?.reason !== "persistence-failed") return undefined;

  switch (failure.failure.reason) {
    case "forbidden":
      return "Save denied. Ask your course administrator for editing access.";
    case "invalid-payload":
      return "The platform rejected this draft. Check your recent changes and save again.";
    case "storage-unavailable":
    case "quota-exceeded":
    case "write-aborted":
      return undefined;
  }
}

const SAVE_OK_DISPLAY_MS = 2_000;

interface SaveLabelState {
  readonly controller: AuthoringSaveController | null;
  readonly snapshot: AuthoringSaveSnapshot | null;
  readonly showSuccess: boolean;
}

export function useAuthoringSaveLabel(binding: AuthoringSaveBinding): ScaffoldAuthoringSaveState {
  const controller = binding.status === "ready" ? binding.controller : null;
  const snapshot = binding.status === "ready" ? binding.snapshot : null;
  const [previous, setPrevious] = useState<SaveLabelState>({
    controller,
    snapshot,
    showSuccess: false,
  });
  let showSuccess = previous.showSuccess;
  if (controller !== previous.controller || snapshot !== previous.snapshot) {
    showSuccess = Boolean(
      controller &&
      controller === previous.controller &&
      previous.snapshot?.activity === "saving" &&
      snapshot?.activity === "idle" &&
      snapshot.lastSaved &&
      !snapshot.lastFailure &&
      snapshot.documentStatus !== "invalid",
    );
    setPrevious({ controller, snapshot, showSuccess });
  }

  useEffect(() => {
    if (!showSuccess) return;
    const timeout = window.setTimeout(() => {
      setPrevious((current) =>
        current.controller === controller && current.snapshot === snapshot
          ? { ...current, showSuccess: false }
          : current,
      );
    }, SAVE_OK_DISPLAY_MS);
    return () => window.clearTimeout(timeout);
  }, [controller, snapshot, showSuccess]);

  if (!controller || !snapshot) return "idle";
  if (snapshot.documentStatus === "invalid" || snapshot.lastFailure) return "error";
  if (snapshot.activity !== "idle") return "saving";
  return showSuccess ? "saved" : "idle";
}
