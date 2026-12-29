import { PAGE_ACTIVITY_SURFACE_VARIANT } from "@/editor/surfaces/model/templates/page-activity";
import type { ScaffoldArtifactCreationMode } from "@/host/ports";
import type { OverflowMode, SurfaceSize } from "@/schemas/course-document";

export type SavedDocumentCreationMode = ScaffoldArtifactCreationMode;

export type AlwaysAvailableDocumentCreationIntent = "flow" | "slides";
export type CapabilityGatedDocumentCreationIntent = "activity";
export type DocumentCreationIntent =
  | AlwaysAvailableDocumentCreationIntent
  | CapabilityGatedDocumentCreationIntent;

export type DocumentCreationCapabilityKey = "activityCreation";

export interface DocumentCreationCapabilities {
  readonly activityCreation: boolean;
}

export type ActivityCreationPresetId = "flashcards" | "mcq";

export const MAX_ACTIVITY_RECIPE_BLOCKS = 4;

export interface ActivityCreationStarter {
  readonly id: ActivityCreationPresetId;
  readonly label: string;
  readonly actionLabel: string;
  readonly description: string;
  /** Ordered insert action IDs from the mounted in-document catalogue. */
  readonly blockActionIds: readonly [string, ...string[]];
}

export interface DocumentCreationPersistenceSpec {
  readonly mode: SavedDocumentCreationMode;
  readonly surfaceSize: SurfaceSize;
  readonly overflowMode: OverflowMode;
  readonly surfaceVariant: "page-default" | "slide-cover" | typeof PAGE_ACTIVITY_SURFACE_VARIANT;
}

export interface AlwaysAvailableDocumentCreationRecipe {
  readonly intent: AlwaysAvailableDocumentCreationIntent;
  readonly status: "available";
  readonly label: string;
  readonly actionLabel: string;
  readonly description: string;
  readonly badge?: string;
  readonly note?: string;
  readonly persistence: DocumentCreationPersistenceSpec;
}

export interface CapabilityGatedDocumentCreationRecipe {
  readonly intent: CapabilityGatedDocumentCreationIntent;
  readonly status: "capability-gated";
  readonly requiredCapability: DocumentCreationCapabilityKey;
  readonly label: string;
  readonly actionLabel: string;
  readonly description: string;
  readonly unavailableLabel: string;
  readonly unavailableMessage: string;
  readonly persistence: DocumentCreationPersistenceSpec & {
    readonly mode: "page";
    readonly surfaceSize: "fluid";
    readonly overflowMode: "grow";
    readonly surfaceVariant: typeof PAGE_ACTIVITY_SURFACE_VARIANT;
  };
  readonly starters: readonly ActivityCreationStarter[];
}

export type DocumentCreationRecipe =
  | AlwaysAvailableDocumentCreationRecipe
  | CapabilityGatedDocumentCreationRecipe;

export type AvailableDocumentCreationRecipe =
  | AlwaysAvailableDocumentCreationRecipe
  | CapabilityGatedDocumentCreationRecipe;

export type DocumentCreationRequest =
  | { readonly intent: "flow" }
  | { readonly intent: "slides" }
  | {
      readonly intent: "activity";
      readonly presetId?: ActivityCreationPresetId;
      readonly blockActionIds?: readonly [string, ...string[]];
    };

export interface DocumentCreationCatalogSupport {
  readonly availableActionIds?: ReadonlySet<string>;
  readonly supportsActivitySurface?: boolean;
}

export type ActivityStarterChoice =
  | {
      readonly status: "available";
      readonly starter: ActivityCreationStarter;
    }
  | {
      readonly status: "unavailable";
      readonly starter: ActivityCreationStarter;
      readonly missingActionIds: readonly string[];
    };

export type DocumentCreationChoice =
  | {
      readonly status: "available";
      readonly recipe: AlwaysAvailableDocumentCreationRecipe;
    }
  | {
      readonly status: "available";
      readonly recipe: CapabilityGatedDocumentCreationRecipe;
      readonly starters: readonly ActivityStarterChoice[];
    }
  | {
      readonly status: "unavailable";
      readonly recipe: CapabilityGatedDocumentCreationRecipe;
      readonly reason:
        | "host-unsupported"
        | "activity-surface-unavailable"
        | "activity-blocks-unavailable";
      readonly requiredCapability: DocumentCreationCapabilityKey;
      readonly message: string;
      readonly missingActionIds?: readonly string[];
    };

export const DEFAULT_DOCUMENT_CREATION_CAPABILITIES: DocumentCreationCapabilities = Object.freeze({
  activityCreation: false,
});

export const ACTIVITY_CREATION_STARTERS: readonly ActivityCreationStarter[] = Object.freeze([
  Object.freeze({
    id: "flashcards",
    label: "Flashcards",
    actionLabel: "Create Flashcards activity",
    description: "A deck of two-sided study cards.",
    blockActionIds: Object.freeze(["flashcard"]) as readonly [string, ...string[]],
  }),
  Object.freeze({
    id: "mcq",
    label: "Multiple choice",
    actionLabel: "Create Multiple choice activity",
    description: "A focused single-answer question.",
    blockActionIds: Object.freeze(["mcq"]) as readonly [string, ...string[]],
  }),
]);

export const DOCUMENT_CREATION_RECIPES: readonly DocumentCreationRecipe[] = Object.freeze([
  Object.freeze({
    intent: "flow",
    status: "available",
    label: "Flow",
    actionLabel: "Create Flow",
    description: "Create a scrolling lesson with text, media, and assessments.",
    persistence: Object.freeze({
      mode: "page",
      surfaceSize: "fluid",
      overflowMode: "grow",
      surfaceVariant: "page-default",
    }),
  }),
  Object.freeze({
    intent: "slides",
    status: "available",
    label: "Slides",
    actionLabel: "Create Slides (beta)",
    description: "Create a presentation with a sequence of slides.",
    badge: "Beta",
    note: "Slides is currently in beta. You can use it now, but features and layouts may change.",
    persistence: Object.freeze({
      mode: "slideshow",
      surfaceSize: "16x9",
      overflowMode: "clip",
      surfaceVariant: "slide-cover",
    }),
  }),
  Object.freeze({
    intent: "activity",
    status: "capability-gated",
    requiredCapability: "activityCreation",
    label: "Activity",
    actionLabel: "Create Activity",
    description: "Start a standalone interactive activity with a ready-to-edit block.",
    unavailableLabel: "Unavailable",
    unavailableMessage: "Activity creation is not available in this host.",
    persistence: Object.freeze({
      mode: "page",
      surfaceSize: "fluid",
      overflowMode: "grow",
      surfaceVariant: PAGE_ACTIVITY_SURFACE_VARIANT,
    }),
    starters: ACTIVITY_CREATION_STARTERS,
  }),
]);

export function getActivityCreationStarter(
  presetId: ActivityCreationPresetId,
): ActivityCreationStarter {
  const starter = ACTIVITY_CREATION_STARTERS.find((candidate) => candidate.id === presetId);
  if (!starter) {
    throw new Error(`Unknown Activity creation preset "${String(presetId)}".`);
  }
  return starter;
}

export function resolveActivityBlockActionIds(input: {
  readonly presetId?: ActivityCreationPresetId | undefined;
  readonly blockActionIds?: readonly string[] | undefined;
}): readonly [string, ...string[]] {
  if (input.blockActionIds !== undefined) {
    if (
      !Array.isArray(input.blockActionIds) ||
      input.blockActionIds.length === 0 ||
      input.blockActionIds.length > MAX_ACTIVITY_RECIPE_BLOCKS
    ) {
      throw new Error(
        `Activity creation requires between 1 and ${MAX_ACTIVITY_RECIPE_BLOCKS} mounted block action IDs.`,
      );
    }
    const normalized: string[] = [];
    for (const actionId of input.blockActionIds) {
      if (typeof actionId !== "string" || actionId.trim().length === 0) {
        throw new Error("Activity creation block action IDs must be non-empty strings.");
      }
      normalized.push(actionId);
    }
    const [first, ...remaining] = normalized;
    if (first === undefined) throw new Error("Expected a validated Activity block action ID.");
    return Object.freeze([first, ...remaining]);
  }

  return getActivityCreationStarter(input.presetId ?? "flashcards").blockActionIds;
}

export function isDocumentCreationRecipeAvailable(
  recipe: DocumentCreationRecipe,
  capabilities: Partial<DocumentCreationCapabilities> = DEFAULT_DOCUMENT_CREATION_CAPABILITIES,
): boolean {
  if (recipe.status === "available") {
    return true;
  }
  return Boolean(capabilities[recipe.requiredCapability]);
}

export function listAvailableDocumentCreationRecipes(
  capabilities: Partial<DocumentCreationCapabilities> = DEFAULT_DOCUMENT_CREATION_CAPABILITIES,
): readonly AvailableDocumentCreationRecipe[] {
  return DOCUMENT_CREATION_RECIPES.filter((recipe) =>
    isDocumentCreationRecipeAvailable(recipe, capabilities),
  );
}

export function listDocumentCreationChoices(
  capabilities: Partial<DocumentCreationCapabilities> = DEFAULT_DOCUMENT_CREATION_CAPABILITIES,
  support?: DocumentCreationCatalogSupport,
): readonly DocumentCreationChoice[] {
  return Object.freeze(
    DOCUMENT_CREATION_RECIPES.map((recipe): DocumentCreationChoice => {
      if (recipe.status === "available") {
        return Object.freeze({ status: "available", recipe });
      }
      if (!capabilities[recipe.requiredCapability]) {
        return Object.freeze({
          status: "unavailable",
          recipe,
          reason: "host-unsupported",
          requiredCapability: recipe.requiredCapability,
          message: recipe.unavailableMessage,
        });
      }
      if (support?.supportsActivitySurface === false) {
        return Object.freeze({
          status: "unavailable",
          recipe,
          reason: "activity-surface-unavailable",
          requiredCapability: recipe.requiredCapability,
          message: "Activity surface support is not mounted in this host.",
        });
      }

      const starters: readonly ActivityStarterChoice[] = Object.freeze(
        recipe.starters.map((starter): ActivityStarterChoice => {
          if (!support?.availableActionIds) {
            return Object.freeze({ status: "available", starter });
          }
          const missingActionIds = starter.blockActionIds.filter(
            (actionId) => !support.availableActionIds?.has(actionId),
          );
          if (missingActionIds.length > 0) {
            return Object.freeze({
              status: "unavailable",
              starter,
              missingActionIds: Object.freeze(missingActionIds),
            });
          }
          return Object.freeze({ status: "available", starter });
        }),
      );

      if (starters.every((choice) => choice.status === "unavailable")) {
        const missingActionIds = [
          ...new Set(
            starters.flatMap((choice) =>
              choice.status === "unavailable" ? choice.missingActionIds : [],
            ),
          ),
        ];
        return Object.freeze({
          status: "unavailable",
          recipe,
          reason: "activity-blocks-unavailable",
          requiredCapability: recipe.requiredCapability,
          message: "Activity blocks are not mounted in this host.",
          missingActionIds: Object.freeze(missingActionIds),
        });
      }

      return Object.freeze({
        status: "available",
        recipe,
        starters,
      });
    }),
  );
}

export function getDocumentCreationRecipe(intent: DocumentCreationIntent): DocumentCreationRecipe {
  const recipe = DOCUMENT_CREATION_RECIPES.find((candidate) => candidate.intent === intent);
  if (!recipe) {
    throw new Error(`Unknown document creation intent "${String(intent)}".`);
  }
  return recipe;
}

export function resolveDocumentCreationRecipe(
  intent: DocumentCreationIntent,
  capabilities: Partial<DocumentCreationCapabilities> = DEFAULT_DOCUMENT_CREATION_CAPABILITIES,
): AvailableDocumentCreationRecipe {
  const recipe = getDocumentCreationRecipe(intent);
  if (recipe.status === "capability-gated" && !capabilities[recipe.requiredCapability]) {
    throw new Error(
      `Document creation intent "${recipe.intent}" requires capability "${recipe.requiredCapability}" and is not available in this host.`,
    );
  }
  return recipe;
}
