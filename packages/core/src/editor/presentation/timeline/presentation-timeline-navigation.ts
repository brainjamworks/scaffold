import type { EmbeddedNodeId } from "@scaffold/contracts";

import type {
  EditorNavigationController,
  EditorNavigationResult,
} from "@/document/authoring/editor-navigation";

export type PresentationTimelineEditorNavigation = Pick<EditorNavigationController, "showTarget">;

export type PresentationTimelineNavigationOutcome =
  | { readonly kind: "ignored" }
  | { readonly kind: "settled"; readonly result: EditorNavigationResult };

export class PresentationTimelineNavigationSession {
  #navigation: PresentationTimelineEditorNavigation | null;
  #requestToken = 0;
  #activeAbortController: AbortController | null = null;
  #disposed = false;

  constructor(navigation: PresentationTimelineEditorNavigation | null = null) {
    this.#navigation = navigation;
  }

  cancel(): void {
    this.#requestToken += 1;
    const abortController = this.#activeAbortController;
    this.#activeAbortController = null;
    abortController?.abort();
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.cancel();
    this.#navigation = null;
  }

  async navigateToTarget(targetId: EmbeddedNodeId): Promise<PresentationTimelineNavigationOutcome> {
    if (this.#disposed || !this.#navigation) return { kind: "ignored" };

    this.cancel();
    const token = this.#requestToken;
    const abortController = new AbortController();
    this.#activeAbortController = abortController;
    const navigation = this.#navigation;

    try {
      const result = await navigation.showTarget(targetId, {
        origin: "presentation-timeline",
        focusEditor: false,
        signal: abortController.signal,
      });
      if (this.#disposed || token !== this.#requestToken) {
        return { kind: "ignored" };
      }
      return { kind: "settled", result };
    } finally {
      if (this.#activeAbortController === abortController) {
        this.#activeAbortController = null;
      }
    }
  }
}

export function presentPresentationTimelineNavigationResult(
  result: EditorNavigationResult,
  resolveLabel: (id: EmbeddedNodeId) => string | null,
): string | null {
  switch (result.kind) {
    case "reached":
      return null;
    case "missing":
      return "This item is no longer available.";
    case "interrupted":
      return "Navigation was interrupted. Try again.";
    case "reached-owner": {
      const ownerLabel = resolveLabel(result.ownerId);
      return ownerLabel
        ? `Opened the nearest available item, ${ownerLabel}.`
        : "Opened the nearest available item.";
    }
  }
  const unreachable: never = result;
  return unreachable;
}
