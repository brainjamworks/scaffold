import { createArtifactSavePayload } from "@/authoring/publication/artifact-save-bundle";
import { Result, type Result as ResultType } from "better-result";
import type { CourseDocumentAuthoringEnvironment } from "@/composition/authoring/create-authoring-composition";
import { prepareScaffoldArtifactForAuthoring } from "@/document/authoring/prepare-scaffold-artifact-for-authoring";
import { createDefaultCourseSectionTitle } from "@/document/model/course-structure";
import { createScaffoldArtifact } from "@/format/artifact";
import type { ArtifactRevision } from "@/host/ports/learner-publication";
import type { ArtifactPersistenceFailure } from "@/host/ports";
import type {
  ScaffoldAuthoringArtifact,
  ScaffoldAuthoringEntryHostServices,
} from "@/host/contracts";

import {
  createActivityDocumentContent,
  validateActivityDocumentSupport,
  type CreateActivityDocumentFailure,
} from "./create-activity-document";
import {
  getDocumentCreationRecipe,
  isDocumentCreationRecipeAvailable,
  resolveActivityBlockActionIds,
  resolveDocumentCreationRecipe,
  type ActivityCreationPresetId,
  type DocumentCreationCapabilities,
  type DocumentCreationCapabilityKey,
  type DocumentCreationIntent,
} from "./document-creation-recipes";

const DEFAULT_CREATED_ARTIFACT_TITLE = "Untitled";

export interface AuthoringArtifactCreationResult {
  readonly artifact: ScaffoldAuthoringArtifact;
  readonly artifactRevision: ArtifactRevision;
}

export type AuthoringArtifactCreationFailure =
  | ArtifactPersistenceFailure
  | { readonly reason: "cancelled" }
  | {
      readonly reason: "activity-creation-unavailable";
      readonly requiredCapability: DocumentCreationCapabilityKey;
    }
  | CreateActivityDocumentFailure;

export type AuthoringArtifactCreationOutcome = ResultType<
  AuthoringArtifactCreationResult,
  AuthoringArtifactCreationFailure
>;

export interface CreateAndPersistAuthoringArtifactInput {
  readonly intent: DocumentCreationIntent;
  readonly presetId?: ActivityCreationPresetId;
  readonly blockActionIds?: readonly [string, ...string[]];
  readonly capabilities?: Partial<DocumentCreationCapabilities>;
  readonly services: ScaffoldAuthoringEntryHostServices;
  readonly authoringEnvironment: CourseDocumentAuthoringEnvironment;
  readonly signal?: AbortSignal;
  /** The host save is irreversible once dispatched. */
  readonly onSaving?: () => void;
}

export async function createAndPersistAuthoringArtifact(
  input: CreateAndPersistAuthoringArtifactInput,
): Promise<AuthoringArtifactCreationOutcome> {
  const { intent, capabilities, services, authoringEnvironment, signal } = input;
  let activityBlockActionIds: readonly [string, ...string[]] | null = null;

  if (intent === "activity") {
    const activityRecipe = getDocumentCreationRecipe("activity");
    if (!isDocumentCreationRecipeAvailable(activityRecipe, capabilities)) {
      return Result.err(
        Object.freeze({
          reason: "activity-creation-unavailable" as const,
          requiredCapability: "activityCreation" as const,
        }),
      );
    }
    activityBlockActionIds = resolveActivityBlockActionIds({
      presetId: input.presetId,
      blockActionIds: input.blockActionIds,
    });
    const support = validateActivityDocumentSupport(authoringEnvironment, activityBlockActionIds);
    if (support.isErr()) {
      return Result.err(support.error);
    }
  }

  const recipe = resolveDocumentCreationRecipe(intent, capabilities);
  if (signal?.aborted) {
    return Result.err({ reason: "cancelled" });
  }

  const { mode, surfaceSize, overflowMode } = recipe.persistence;
  const metadata = await services.artifactCreation.createArtifactMetadata({ mode });
  if (signal?.aborted) {
    return Result.err({ reason: "cancelled" });
  }

  let artifact: ScaffoldAuthoringArtifact;
  if (intent === "activity") {
    if (!activityBlockActionIds) {
      throw new Error("Activity creation did not resolve its block action IDs.");
    }
    const contentResult = createActivityDocumentContent({
      authoringEnvironment,
      blockActionIds: activityBlockActionIds,
    });
    if (contentResult.isErr()) {
      return Result.err(contentResult.error);
    }
    artifact = {
      id: metadata.id,
      title: metadata.title ?? DEFAULT_CREATED_ARTIFACT_TITLE,
      mode: "page",
      content: contentResult.value,
    };
  } else {
    artifact = createScaffoldArtifact({
      id: metadata.id,
      title: metadata.title ?? DEFAULT_CREATED_ARTIFACT_TITLE,
      ...(mode === "slideshow"
        ? { mode, initialCourseSectionTitle: createDefaultCourseSectionTitle(1) }
        : { mode }),
      surfaceSize,
      overflowMode,
    });
  }

  const prepared = prepareScaffoldArtifactForAuthoring(artifact, authoringEnvironment);
  if (prepared.status !== "supported") {
    throw new Error("A newly created Scaffold artifact did not establish as supported content.");
  }
  if (signal?.aborted) {
    return Result.err({ reason: "cancelled" });
  }

  const establishedArtifact = prepared.artifact;
  const payload = createArtifactSavePayload({ artifact: establishedArtifact });
  input.onSaving?.();
  const result = await services.artifactPersistence.saveArtifact(payload);
  if (result.isErr()) return Result.err(result.error);
  const hostTitle = result.value.artifact?.title;
  return Result.ok({
    artifact:
      typeof hostTitle === "string" && hostTitle
        ? { ...establishedArtifact, title: hostTitle }
        : establishedArtifact,
    artifactRevision: result.value.artifactRevision,
  });
}
