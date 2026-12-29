import {
  PresentationConfigurationV1Schema,
  PresentationNarrationLanguageSchema,
  PresentationTranscriptCueV1Schema,
  SurfacePresentationNarrationV1Schema,
  SurfaceTransitionV1Schema,
  TimelineActionV1Schema,
  type EmbeddedDataId,
  type EmbeddedNodeId,
  type PresentationConfigurationV1,
  type PresentationTranscriptCueV1,
  type SurfacePresentationTimelineV1,
  type SurfacePresentationNarrationV1,
  type SurfaceTransitionV1,
  type TimelineActionV1,
} from "@scaffold/contracts";
import type { Editor } from "@tiptap/core";
import { Result, type Result as ResultType } from "better-result";

import { projectAuthoringCourseStructure } from "@/document/authoring/course-structure/project-authoring-course-structure";
import { getDocumentTreeForEditor } from "@/document/authoring/document-tree/document-tree-storage";
import { createEmbeddedDataId } from "@/document/model/identity/stable-ids";
import type { ProjectedSlideshowCourseStructure } from "@/document/model/course-structure";
import {
  compilePresentation,
  omittedActionIds,
  preparePresentationConfiguration,
  type PresentationCompilationDiagnostic,
  type PresentationCompilationError,
} from "@/presentation/model";

type PresentationAuthoringCompilationError = Exclude<
  PresentationCompilationError,
  { readonly reason: "surface-coverage-missing" }
>;

export type PresentationAuthoringCommandError =
  | { readonly reason: "editor-destroyed" }
  | { readonly reason: "editor-read-only" }
  | {
      readonly reason: "surface-not-current";
      readonly surfaceId: EmbeddedNodeId;
      readonly currentSurfaceIds: readonly EmbeddedNodeId[];
    }
  | {
      readonly reason: "invalid-surface-duration";
      readonly surfaceId: EmbeddedNodeId;
      readonly durationMs: number;
    }
  | {
      readonly reason: "surface-duration-before-action-end";
      readonly surfaceId: EmbeddedNodeId;
      readonly durationMs: number;
      readonly blockingActionId: EmbeddedDataId;
      readonly requiredDurationMs: number;
    }
  | {
      readonly reason: "surface-duration-before-layer-switch";
      readonly surfaceId: EmbeddedNodeId;
      readonly durationMs: number;
      readonly ownerId: EmbeddedNodeId;
      readonly switchId: EmbeddedDataId;
      readonly switchAtMs: number;
      readonly requiredDurationMs: number;
    }
  | {
      readonly reason: "surface-duration-before-transcript-cue-end";
      readonly surfaceId: EmbeddedNodeId;
      readonly durationMs: number;
      readonly blockingCueId: EmbeddedDataId;
      readonly requiredDurationMs: number;
    }
  | {
      readonly reason: "surface-narration-missing";
      readonly surfaceId: EmbeddedNodeId;
    }
  | {
      readonly reason: "narration-transcript-missing";
      readonly surfaceId: EmbeddedNodeId;
    }
  | {
      readonly reason: "invalid-transcript-language";
      readonly surfaceId: EmbeddedNodeId;
      readonly language: string;
    }
  | {
      readonly reason: "invalid-transcript-cue";
      readonly surfaceId: EmbeddedNodeId;
      readonly cueId: EmbeddedDataId;
      readonly issues: readonly PresentationAuthoringInputIssue[];
    }
  | {
      readonly reason: "transcript-cue-outside-surface-duration";
      readonly surfaceId: EmbeddedNodeId;
      readonly cueId: EmbeddedDataId;
      readonly startMs: number;
      readonly endMs: number;
      readonly surfaceDurationMs: number;
    }
  | {
      readonly reason: "transcript-cue-overlap";
      readonly surfaceId: EmbeddedNodeId;
      readonly cueId: EmbeddedDataId;
      readonly conflictingCueId: EmbeddedDataId;
      readonly startMs: number;
      readonly endMs: number;
      readonly conflictingStartMs: number;
      readonly conflictingEndMs: number;
    }
  | {
      readonly reason: "transcript-cue-not-current";
      readonly surfaceId: EmbeddedNodeId;
      readonly cueId: EmbeddedDataId;
    }
  | {
      readonly reason: "invalid-surface-narration";
      readonly surfaceId: EmbeddedNodeId;
      readonly issues: readonly PresentationAuthoringInputIssue[];
    }
  | {
      readonly reason: "invalid-surface-transition";
      readonly surfaceId: EmbeddedNodeId;
      readonly issues: readonly PresentationAuthoringInputIssue[];
    }
  | {
      readonly reason: "invalid-new-action";
      readonly surfaceId: EmbeddedNodeId;
      readonly actionId: EmbeddedDataId;
      readonly issues: readonly PresentationAuthoringInputIssue[];
    }
  | {
      readonly reason: "invalid-action-update";
      readonly surfaceId: EmbeddedNodeId;
      readonly actionId: EmbeddedDataId;
      readonly issues: readonly PresentationAuthoringInputIssue[];
    }
  | {
      readonly reason: "action-outside-surface-duration";
      readonly surfaceId: EmbeddedNodeId;
      readonly actionId: EmbeddedDataId;
      readonly atMs: number;
      readonly endMs: number;
      readonly surfaceDurationMs: number;
    }
  | {
      readonly reason: "wait-time-occupied";
      readonly surfaceId: EmbeddedNodeId;
      readonly actionId: EmbeddedDataId;
      readonly blockingActionId: EmbeddedDataId;
      readonly atMs: number;
    }
  | {
      readonly reason: "action-not-current";
      readonly surfaceId: EmbeddedNodeId;
      readonly actionId: EmbeddedDataId;
    }
  | {
      readonly reason: "action-belongs-to-another-surface";
      readonly surfaceId: EmbeddedNodeId;
      readonly currentSurfaceId: EmbeddedNodeId;
      readonly actionId: EmbeddedDataId;
    }
  | {
      readonly reason: "action-reorder-boundary";
      readonly surfaceId: EmbeddedNodeId;
      readonly actionId: EmbeddedDataId;
      readonly atMs: number;
      readonly direction: "earlier" | "later";
    }
  | {
      readonly reason: "action-compilation-invalid";
      readonly surfaceId: EmbeddedNodeId;
      readonly actionId: EmbeddedDataId;
      readonly diagnostics: readonly PresentationCompilationDiagnostic[];
    }
  | PresentationAuthoringCompilationError;

export interface PresentationAuthoringInputIssue {
  readonly path: readonly (string | number)[];
  readonly message: string;
}

export type PresentationAuthoringCommandResult<T = void> = ResultType<
  T,
  PresentationAuthoringCommandError
>;

type WithoutId<T> = T extends { readonly id: EmbeddedDataId } ? Omit<T, "id"> : never;
export type NewPresentationTimelineAction = WithoutId<TimelineActionV1>;

export interface PresentationTranscriptCueInput {
  readonly startMs: number;
  readonly endMs: number;
  readonly text: string;
}

export interface ReplacePresentationNarrationTranscriptInput {
  readonly language: string;
  readonly cues: readonly (PresentationTranscriptCueInput & { readonly id?: EmbeddedDataId })[];
}

interface ActionCommandInput {
  readonly editor: Editor;
  readonly surfaceId: EmbeddedNodeId;
  readonly actionId: EmbeddedDataId;
}

export function createPresentationAction({
  editor,
  surfaceId,
  action,
}: {
  readonly editor: Editor;
  readonly surfaceId: EmbeddedNodeId;
  readonly action: NewPresentationTimelineAction;
}): PresentationAuthoringCommandResult<EmbeddedDataId> {
  const created = createPresentationActions({ editor, surfaceId, actions: [action] });
  if (created.isErr()) return Result.err(created.error);
  const [id] = created.value;
  if (!id) throw new Error("Creating a Presentation action returned no ID.");
  return Result.ok(id);
}

// Visual controls supply untrusted form values. Only the command schema can
// turn them into a Timeline action, after resolving the Surface and action ID.
export type PresentationActionDraft =
  | NewPresentationTimelineAction
  | (Omit<Extract<NewPresentationTimelineAction, { kind: "animate" }>, "visual"> & {
      readonly visual: unknown;
    });

export function createPresentationActions(input: {
  readonly editor: Editor;
  readonly surfaceId: EmbeddedNodeId;
  readonly actions: readonly [NewPresentationTimelineAction, ...NewPresentationTimelineAction[]];
}): PresentationAuthoringCommandResult<readonly EmbeddedDataId[]> {
  return createPresentationActionDrafts(input);
}

export function createPresentationActionDrafts({
  editor,
  surfaceId,
  actions,
}: {
  readonly editor: Editor;
  readonly surfaceId: EmbeddedNodeId;
  readonly actions: readonly [PresentationActionDraft, ...PresentationActionDraft[]];
}): PresentationAuthoringCommandResult<readonly EmbeddedDataId[]> {
  const prepared = prepareSurfaceMutation(editor, surfaceId);
  if (prepared.isErr()) return Result.err(prepared.error);

  const ids: EmbeddedDataId[] = [];
  const created: TimelineActionV1[] = [];
  let timeline = prepared.value.timeline;
  for (const action of actions) {
    const id = createUnusedActionId(prepared.value.configuration, ids);
    const parsed = TimelineActionV1Schema.safeParse({ ...action, id });
    if (!parsed.success) {
      return Result.err(
        Object.freeze({
          reason: "invalid-new-action",
          surfaceId,
          actionId: id,
          issues: freezeInputIssues(parsed.error.issues),
        }),
      );
    }
    const schedule = validateActionSchedule(timeline, parsed.data);
    if (schedule.isErr()) return Result.err(schedule.error);
    ids.push(id);
    created.push(parsed.data);
    timeline = { ...timeline, actions: [...timeline.actions, parsed.data] };
  }

  const next = replaceTimeline(
    prepared.value.configuration,
    prepared.value.timeline,
    stableTimeOrder([...prepared.value.timeline.actions, ...created]),
  );
  const written = validateAndDispatch(editor, next, prepared.value.courseStructure, ids);
  return written.isErr() ? Result.err(written.error) : Result.ok(Object.freeze(ids));
}

export function updatePresentationAction(
  input: ActionCommandInput & {
    readonly action: NewPresentationTimelineAction;
  },
): PresentationAuthoringCommandResult {
  return updatePresentationActionDraft(input);
}

export function updatePresentationActionDraft({
  editor,
  surfaceId,
  actionId,
  action,
}: ActionCommandInput & {
  readonly action: PresentationActionDraft;
}): PresentationAuthoringCommandResult {
  const prepared = prepareActionMutation(editor, surfaceId, actionId);
  if (prepared.isErr()) return Result.err(prepared.error);
  const parsed = TimelineActionV1Schema.safeParse({ ...action, id: actionId });
  if (!parsed.success) {
    return Result.err(
      Object.freeze({
        reason: "invalid-action-update",
        surfaceId,
        actionId,
        issues: freezeInputIssues(parsed.error.issues),
      }),
    );
  }
  const replacement = parsed.data;
  const schedule = validateActionSchedule(prepared.value.timeline, replacement, actionId);
  if (schedule.isErr()) return Result.err(schedule.error);
  const actions = [...prepared.value.timeline.actions];
  actions[prepared.value.actionIndex] = replacement;
  return validateAndDispatch(
    editor,
    replaceTimeline(
      prepared.value.configuration,
      prepared.value.timeline,
      stableTimeOrder(actions),
    ),
    prepared.value.courseStructure,
    [actionId],
  );
}

export function removePresentationAction(
  input: ActionCommandInput,
): PresentationAuthoringCommandResult {
  const prepared = prepareActionMutation(input.editor, input.surfaceId, input.actionId);
  if (prepared.isErr()) return Result.err(prepared.error);
  const actions = prepared.value.timeline.actions.filter(({ id }) => id !== input.actionId);
  return validateAndDispatch(
    input.editor,
    replaceTimeline(prepared.value.configuration, prepared.value.timeline, actions),
    prepared.value.courseStructure,
  );
}

export function setPresentationActionEnabled({
  editor,
  surfaceId,
  actionId,
  isEnabled,
}: ActionCommandInput & { readonly isEnabled: boolean }): PresentationAuthoringCommandResult {
  const prepared = prepareActionMutation(editor, surfaceId, actionId);
  if (prepared.isErr()) return Result.err(prepared.error);
  const action = prepared.value.action;
  const replacement = { ...action, isEnabled };
  const schedule = validateActionSchedule(prepared.value.timeline, replacement, actionId);
  if (schedule.isErr()) return Result.err(schedule.error);
  const actions = [...prepared.value.timeline.actions];
  actions[prepared.value.actionIndex] = replacement;
  return validateAndDispatch(
    editor,
    replaceTimeline(prepared.value.configuration, prepared.value.timeline, actions),
    prepared.value.courseStructure,
    isEnabled ? [actionId] : undefined,
  );
}

export function reorderPresentationAction({
  editor,
  surfaceId,
  actionId,
  direction,
}: ActionCommandInput & {
  readonly direction: "earlier" | "later";
}): PresentationAuthoringCommandResult {
  const prepared = prepareActionMutation(editor, surfaceId, actionId);
  if (prepared.isErr()) return Result.err(prepared.error);
  const action = prepared.value.action;
  const adjacentIndex = prepared.value.actionIndex + (direction === "earlier" ? -1 : 1);
  const adjacent = prepared.value.timeline.actions[adjacentIndex];
  if (!adjacent || adjacent.atMs !== action.atMs) {
    return Result.err(
      Object.freeze({
        reason: "action-reorder-boundary",
        surfaceId,
        actionId,
        atMs: action.atMs,
        direction,
      }),
    );
  }

  const actions = [...prepared.value.timeline.actions];
  actions[prepared.value.actionIndex] = adjacent;
  actions[adjacentIndex] = action;
  return validateAndDispatch(
    editor,
    replaceTimeline(prepared.value.configuration, prepared.value.timeline, actions),
    prepared.value.courseStructure,
  );
}

export function setPresentationSurfaceDuration({
  editor,
  surfaceId,
  durationMs,
}: {
  readonly editor: Editor;
  readonly surfaceId: EmbeddedNodeId;
  readonly durationMs: number;
}): PresentationAuthoringCommandResult {
  const available = requireAvailableEditor(editor);
  if (available.isErr()) return Result.err(available.error);
  if (!Number.isSafeInteger(durationMs) || durationMs < 0) {
    return Result.err(Object.freeze({ reason: "invalid-surface-duration", surfaceId, durationMs }));
  }

  const source = readPresentationSource(editor);
  if (!source.currentSurfaceIds.includes(surfaceId)) {
    return Result.err(
      Object.freeze({
        reason: "surface-not-current",
        surfaceId,
        currentSurfaceIds: source.currentSurfaceIds,
      }),
    );
  }

  const preparedConfiguration = preparePresentationConfiguration(
    source.configuration,
    source.currentSurfaceIds,
  );
  if (preparedConfiguration.isErr()) return Result.err(preparedConfiguration.error);
  const configuration = preparedConfiguration.value;
  const timeline = configuration.surfaces.find((surface) => surface.surfaceId === surfaceId);
  if (!timeline) {
    throw new Error(`Presentation configuration has no Timeline for Surface "${surfaceId}".`);
  }
  const blockingSwitch = timeline.layerTracks
    .flatMap(({ ownerId, switches }) => switches.map((entry) => ({ ownerId, entry })))
    .filter(({ entry }) => entry.atMs >= durationMs)
    .sort((left, right) => right.entry.atMs - left.entry.atMs)[0];
  if (blockingSwitch) {
    return Result.err(
      Object.freeze({
        reason: "surface-duration-before-layer-switch",
        surfaceId,
        durationMs,
        ownerId: blockingSwitch.ownerId,
        switchId: blockingSwitch.entry.id,
        switchAtMs: blockingSwitch.entry.atMs,
        requiredDurationMs: blockingSwitch.entry.atMs + 1,
      }),
    );
  }
  const blockingAction = timeline.actions
    .map((action) => ({ action, endMs: action.atMs + actionDuration(action) }))
    .filter(({ endMs }) => endMs > durationMs)
    .sort((left, right) => right.endMs - left.endMs)[0];
  if (blockingAction) {
    return Result.err(
      Object.freeze({
        reason: "surface-duration-before-action-end",
        surfaceId,
        durationMs,
        blockingActionId: blockingAction.action.id,
        requiredDurationMs: blockingAction.endMs,
      }),
    );
  }
  const blockingCue = (timeline.narration?.transcript?.cues ?? [])
    .filter((cue) => cue.endMs > durationMs)
    .sort((left, right) => right.endMs - left.endMs)[0];
  if (blockingCue) {
    return Result.err(
      Object.freeze({
        reason: "surface-duration-before-transcript-cue-end",
        surfaceId,
        durationMs,
        blockingCueId: blockingCue.id,
        requiredDurationMs: blockingCue.endMs,
      }),
    );
  }
  const next = PresentationConfigurationV1Schema.parse({
    ...configuration,
    surfaces: configuration.surfaces.map((surface) =>
      surface.surfaceId === surfaceId ? { ...surface, durationMs } : surface,
    ),
  });
  return validateAndDispatch(editor, next, source.courseStructure);
}

export function setPresentationSurfaceNarration({
  editor,
  surfaceId,
  narration,
}: {
  readonly editor: Editor;
  readonly surfaceId: EmbeddedNodeId;
  readonly narration: SurfacePresentationNarrationV1 | null;
}): PresentationAuthoringCommandResult {
  const prepared = prepareSurfaceMutation(editor, surfaceId);
  if (prepared.isErr()) return Result.err(prepared.error);
  const { narration: _currentNarration, ...timeline } = prepared.value.timeline;
  const parsed = narration ? SurfacePresentationNarrationV1Schema.safeParse(narration) : null;
  if (parsed && !parsed.success) {
    return Result.err(
      Object.freeze({
        reason: "invalid-surface-narration",
        surfaceId,
        issues: freezeInputIssues(parsed.error.issues),
      }),
    );
  }
  if (parsed?.data.transcript) {
    const outOfBounds = parsed.data.transcript.cues.find(
      (cue) => cue.endMs > prepared.value.timeline.durationMs,
    );
    if (outOfBounds) {
      return Result.err(
        Object.freeze({
          reason: "transcript-cue-outside-surface-duration",
          surfaceId,
          cueId: outOfBounds.id,
          startMs: outOfBounds.startMs,
          endMs: outOfBounds.endMs,
          surfaceDurationMs: prepared.value.timeline.durationMs,
        }),
      );
    }
    const existingIds = collectPresentationDataIdsExcludingSurfaceTranscript(
      prepared.value.configuration,
      surfaceId,
    );
    const collidingCue = parsed.data.transcript.cues.find((cue) => existingIds.has(cue.id));
    if (collidingCue) {
      return Result.err(
        Object.freeze({
          reason: "invalid-surface-narration",
          surfaceId,
          issues: Object.freeze([
            Object.freeze({
              path: Object.freeze(["transcript", "cues"]),
              message: "Presentation data IDs must be unique.",
            }),
          ]),
        }),
      );
    }
  }
  const nextTimeline = parsed ? { ...timeline, narration: parsed.data } : timeline;
  return validateAndDispatch(
    editor,
    replaceSurfaceTimeline(prepared.value.configuration, nextTimeline),
    prepared.value.courseStructure,
  );
}

export function setPresentationNarrationTranscript({
  editor,
  surfaceId,
  transcript,
}: {
  readonly editor: Editor;
  readonly surfaceId: EmbeddedNodeId;
  readonly transcript: ReplacePresentationNarrationTranscriptInput | null;
}): PresentationAuthoringCommandResult<readonly EmbeddedDataId[]> {
  const prepared = prepareSurfaceMutation(editor, surfaceId);
  if (prepared.isErr()) return Result.err(prepared.error);
  const currentNarration = prepared.value.timeline.narration;
  if (!currentNarration) {
    return Result.err(Object.freeze({ reason: "surface-narration-missing", surfaceId }));
  }
  if (transcript === null) {
    const { transcript: _removed, ...restNarration } = currentNarration;
    const dispatched = validateAndDispatch(
      editor,
      replaceSurfaceTimeline(prepared.value.configuration, {
        ...prepared.value.timeline,
        narration: restNarration,
      }),
      prepared.value.courseStructure,
    );
    return dispatched.isErr() ? Result.err(dispatched.error) : Result.ok(Object.freeze([]));
  }
  const parsedLanguage = PresentationNarrationLanguageSchema.safeParse(transcript.language);
  if (!parsedLanguage.success) {
    return Result.err(
      Object.freeze({
        reason: "invalid-transcript-language",
        surfaceId,
        language: transcript.language,
      }),
    );
  }
  const reservedIds = collectPresentationDataIdsExcludingSurfaceTranscript(
    prepared.value.configuration,
    surfaceId,
  );
  const cues: PresentationTranscriptCueV1[] = [];
  for (const cueInput of transcript.cues) {
    const cueId =
      cueInput.id !== undefined && !reservedIds.has(cueInput.id)
        ? cueInput.id
        : createUnusedDataIdFromSet(reservedIds);
    const parsedCue = PresentationTranscriptCueV1Schema.safeParse({
      id: cueId,
      startMs: cueInput.startMs,
      endMs: cueInput.endMs,
      text: cueInput.text,
    });
    if (!parsedCue.success) {
      return Result.err(
        Object.freeze({
          reason: "invalid-transcript-cue",
          surfaceId,
          cueId,
          issues: freezeInputIssues(parsedCue.error.issues),
        }),
      );
    }
    if (parsedCue.data.endMs > prepared.value.timeline.durationMs) {
      return Result.err(
        Object.freeze({
          reason: "transcript-cue-outside-surface-duration",
          surfaceId,
          cueId: parsedCue.data.id,
          startMs: parsedCue.data.startMs,
          endMs: parsedCue.data.endMs,
          surfaceDurationMs: prepared.value.timeline.durationMs,
        }),
      );
    }
    reservedIds.add(parsedCue.data.id);
    cues.push(parsedCue.data);
  }
  const ordered = orderAndValidateTranscriptCues(surfaceId, cues);
  if (ordered.isErr()) return Result.err(ordered.error);
  const nextTimeline: SurfacePresentationTimelineV1 = {
    ...prepared.value.timeline,
    narration: {
      source: currentNarration.source,
      transcript: {
        source: currentNarration.source,
        language: parsedLanguage.data,
        cues: [...ordered.value],
      },
    },
  };
  const dispatched = validateAndDispatch(
    editor,
    replaceSurfaceTimeline(prepared.value.configuration, nextTimeline),
    prepared.value.courseStructure,
  );
  return dispatched.isErr()
    ? Result.err(dispatched.error)
    : Result.ok(Object.freeze(ordered.value.map(({ id }) => id)));
}

export function setPresentationNarrationTranscriptLanguage({
  editor,
  surfaceId,
  language,
}: {
  readonly editor: Editor;
  readonly surfaceId: EmbeddedNodeId;
  readonly language: string;
}): PresentationAuthoringCommandResult {
  const prepared = prepareSurfaceMutation(editor, surfaceId);
  if (prepared.isErr()) return Result.err(prepared.error);
  const currentNarration = prepared.value.timeline.narration;
  if (!currentNarration) {
    return Result.err(Object.freeze({ reason: "surface-narration-missing", surfaceId }));
  }
  const parsedLanguage = PresentationNarrationLanguageSchema.safeParse(language);
  if (!parsedLanguage.success) {
    return Result.err(
      Object.freeze({ reason: "invalid-transcript-language", surfaceId, language }),
    );
  }
  const existingTranscript = currentNarration.transcript;
  const nextTimeline: SurfacePresentationTimelineV1 = {
    ...prepared.value.timeline,
    narration: {
      ...currentNarration,
      transcript: existingTranscript
        ? { ...existingTranscript, language: parsedLanguage.data }
        : {
            source: currentNarration.source,
            language: parsedLanguage.data,
            cues: [],
          },
    },
  };
  return validateAndDispatch(
    editor,
    replaceSurfaceTimeline(prepared.value.configuration, nextTimeline),
    prepared.value.courseStructure,
  );
}

export function addPresentationTranscriptCue({
  editor,
  surfaceId,
  cue,
  language,
}: {
  readonly editor: Editor;
  readonly surfaceId: EmbeddedNodeId;
  readonly cue: PresentationTranscriptCueInput;
  readonly language?: string;
}): PresentationAuthoringCommandResult<EmbeddedDataId> {
  const prepared = prepareSurfaceMutation(editor, surfaceId);
  if (prepared.isErr()) return Result.err(prepared.error);
  const currentNarration = prepared.value.timeline.narration;
  if (!currentNarration) {
    return Result.err(Object.freeze({ reason: "surface-narration-missing", surfaceId }));
  }
  const targetLanguage = language ?? currentNarration.transcript?.language ?? "en";
  const parsedLanguage = PresentationNarrationLanguageSchema.safeParse(targetLanguage);
  if (!parsedLanguage.success) {
    return Result.err(
      Object.freeze({
        reason: "invalid-transcript-language",
        surfaceId,
        language: targetLanguage,
      }),
    );
  }
  const cueId = createUnusedActionId(prepared.value.configuration);
  const parsedCue = PresentationTranscriptCueV1Schema.safeParse({
    id: cueId,
    startMs: cue.startMs,
    endMs: cue.endMs,
    text: cue.text,
  });
  if (!parsedCue.success) {
    return Result.err(
      Object.freeze({
        reason: "invalid-transcript-cue",
        surfaceId,
        cueId,
        issues: freezeInputIssues(parsedCue.error.issues),
      }),
    );
  }
  if (parsedCue.data.endMs > prepared.value.timeline.durationMs) {
    return Result.err(
      Object.freeze({
        reason: "transcript-cue-outside-surface-duration",
        surfaceId,
        cueId,
        startMs: parsedCue.data.startMs,
        endMs: parsedCue.data.endMs,
        surfaceDurationMs: prepared.value.timeline.durationMs,
      }),
    );
  }
  const existingTranscript = currentNarration.transcript;
  const ordered = orderAndValidateTranscriptCues(
    surfaceId,
    [...(existingTranscript?.cues ?? []), parsedCue.data],
    cueId,
  );
  if (ordered.isErr()) return Result.err(ordered.error);
  const nextTimeline: SurfacePresentationTimelineV1 = {
    ...prepared.value.timeline,
    narration: {
      ...currentNarration,
      transcript: {
        source: existingTranscript?.source ?? currentNarration.source,
        language: parsedLanguage.data,
        cues: [...ordered.value],
      },
    },
  };
  const dispatched = validateAndDispatch(
    editor,
    replaceSurfaceTimeline(prepared.value.configuration, nextTimeline),
    prepared.value.courseStructure,
  );
  return dispatched.isErr() ? Result.err(dispatched.error) : Result.ok(cueId);
}

export function updatePresentationTranscriptCue({
  editor,
  surfaceId,
  cueId,
  cue,
}: {
  readonly editor: Editor;
  readonly surfaceId: EmbeddedNodeId;
  readonly cueId: EmbeddedDataId;
  readonly cue: PresentationTranscriptCueInput;
}): PresentationAuthoringCommandResult {
  const prepared = prepareSurfaceMutation(editor, surfaceId);
  if (prepared.isErr()) return Result.err(prepared.error);
  const currentNarration = prepared.value.timeline.narration;
  if (!currentNarration) {
    return Result.err(Object.freeze({ reason: "surface-narration-missing", surfaceId }));
  }
  const existingTranscript = currentNarration.transcript;
  if (!existingTranscript) {
    return Result.err(Object.freeze({ reason: "narration-transcript-missing", surfaceId }));
  }
  const cueIndex = existingTranscript.cues.findIndex(({ id }) => id === cueId);
  if (cueIndex < 0) {
    return Result.err(Object.freeze({ reason: "transcript-cue-not-current", surfaceId, cueId }));
  }
  const parsedCue = PresentationTranscriptCueV1Schema.safeParse({
    id: cueId,
    startMs: cue.startMs,
    endMs: cue.endMs,
    text: cue.text,
  });
  if (!parsedCue.success) {
    return Result.err(
      Object.freeze({
        reason: "invalid-transcript-cue",
        surfaceId,
        cueId,
        issues: freezeInputIssues(parsedCue.error.issues),
      }),
    );
  }
  if (parsedCue.data.endMs > prepared.value.timeline.durationMs) {
    return Result.err(
      Object.freeze({
        reason: "transcript-cue-outside-surface-duration",
        surfaceId,
        cueId,
        startMs: parsedCue.data.startMs,
        endMs: parsedCue.data.endMs,
        surfaceDurationMs: prepared.value.timeline.durationMs,
      }),
    );
  }
  const nextCues = [...existingTranscript.cues];
  nextCues[cueIndex] = parsedCue.data;
  const ordered = orderAndValidateTranscriptCues(surfaceId, nextCues, cueId);
  if (ordered.isErr()) return Result.err(ordered.error);
  const nextTimeline: SurfacePresentationTimelineV1 = {
    ...prepared.value.timeline,
    narration: {
      ...currentNarration,
      transcript: {
        ...existingTranscript,
        cues: [...ordered.value],
      },
    },
  };
  return validateAndDispatch(
    editor,
    replaceSurfaceTimeline(prepared.value.configuration, nextTimeline),
    prepared.value.courseStructure,
  );
}

export function removePresentationTranscriptCue({
  editor,
  surfaceId,
  cueId,
}: {
  readonly editor: Editor;
  readonly surfaceId: EmbeddedNodeId;
  readonly cueId: EmbeddedDataId;
}): PresentationAuthoringCommandResult {
  const prepared = prepareSurfaceMutation(editor, surfaceId);
  if (prepared.isErr()) return Result.err(prepared.error);
  const currentNarration = prepared.value.timeline.narration;
  if (!currentNarration) {
    return Result.err(Object.freeze({ reason: "surface-narration-missing", surfaceId }));
  }
  const existingTranscript = currentNarration.transcript;
  if (!existingTranscript) {
    return Result.err(Object.freeze({ reason: "narration-transcript-missing", surfaceId }));
  }
  if (!existingTranscript.cues.some(({ id }) => id === cueId)) {
    return Result.err(Object.freeze({ reason: "transcript-cue-not-current", surfaceId, cueId }));
  }
  const nextTimeline: SurfacePresentationTimelineV1 = {
    ...prepared.value.timeline,
    narration: {
      ...currentNarration,
      transcript: {
        ...existingTranscript,
        cues: existingTranscript.cues.filter(({ id }) => id !== cueId),
      },
    },
  };
  return validateAndDispatch(
    editor,
    replaceSurfaceTimeline(prepared.value.configuration, nextTimeline),
    prepared.value.courseStructure,
  );
}

export function confirmPresentationNarrationTranscriptForCurrentSource({
  editor,
  surfaceId,
}: {
  readonly editor: Editor;
  readonly surfaceId: EmbeddedNodeId;
}): PresentationAuthoringCommandResult {
  const prepared = prepareSurfaceMutation(editor, surfaceId);
  if (prepared.isErr()) return Result.err(prepared.error);
  const currentNarration = prepared.value.timeline.narration;
  if (!currentNarration) {
    return Result.err(Object.freeze({ reason: "surface-narration-missing", surfaceId }));
  }
  const existingTranscript = currentNarration.transcript;
  if (!existingTranscript) {
    return Result.err(Object.freeze({ reason: "narration-transcript-missing", surfaceId }));
  }
  const nextTimeline: SurfacePresentationTimelineV1 = {
    ...prepared.value.timeline,
    narration: {
      ...currentNarration,
      transcript: {
        ...existingTranscript,
        source: currentNarration.source,
      },
    },
  };
  return validateAndDispatch(
    editor,
    replaceSurfaceTimeline(prepared.value.configuration, nextTimeline),
    prepared.value.courseStructure,
  );
}

export function setPresentationSurfaceTransition({
  editor,
  surfaceId,
  transition,
}: {
  readonly editor: Editor;
  readonly surfaceId: EmbeddedNodeId;
  readonly transition: SurfaceTransitionV1 | null;
}): PresentationAuthoringCommandResult {
  const prepared = prepareSurfaceMutation(editor, surfaceId);
  if (prepared.isErr()) return Result.err(prepared.error);
  const { transition: _currentTransition, ...timeline } = prepared.value.timeline;
  const parsed = transition ? SurfaceTransitionV1Schema.safeParse(transition) : null;
  if (parsed && !parsed.success) {
    return Result.err(
      Object.freeze({
        reason: "invalid-surface-transition",
        surfaceId,
        issues: freezeInputIssues(parsed.error.issues),
      }),
    );
  }
  const nextTimeline = parsed ? { ...timeline, transition: parsed.data } : timeline;
  return validateAndDispatch(
    editor,
    replaceSurfaceTimeline(prepared.value.configuration, nextTimeline),
    prepared.value.courseStructure,
  );
}

function requireAvailableEditor(editor: Editor): PresentationAuthoringCommandResult {
  if (editor.isDestroyed) return Result.err(Object.freeze({ reason: "editor-destroyed" }));
  if (!editor.isEditable) return Result.err(Object.freeze({ reason: "editor-read-only" }));
  return Result.ok();
}

function prepareSurfaceMutation(
  editor: Editor,
  surfaceId: EmbeddedNodeId,
): PresentationAuthoringCommandResult<{
  readonly configuration: PresentationConfigurationV1;
  readonly courseStructure: ProjectedSlideshowCourseStructure;
  readonly timeline: SurfacePresentationTimelineV1;
}> {
  const available = requireAvailableEditor(editor);
  if (available.isErr()) return Result.err(available.error);
  const source = readPresentationSource(editor);
  if (!source.currentSurfaceIds.includes(surfaceId)) {
    return Result.err(
      Object.freeze({
        reason: "surface-not-current",
        surfaceId,
        currentSurfaceIds: source.currentSurfaceIds,
      }),
    );
  }
  const preparedConfiguration = preparePresentationConfiguration(
    source.configuration,
    source.currentSurfaceIds,
  );
  if (preparedConfiguration.isErr()) return Result.err(preparedConfiguration.error);
  const configuration = preparedConfiguration.value;
  const timeline = configuration.surfaces.find((candidate) => candidate.surfaceId === surfaceId);
  if (!timeline) {
    throw new Error(`Presentation configuration has no Timeline for Surface "${surfaceId}".`);
  }
  return Result.ok({ configuration, courseStructure: source.courseStructure, timeline });
}

function prepareActionMutation(
  editor: Editor,
  surfaceId: EmbeddedNodeId,
  actionId: EmbeddedDataId,
): PresentationAuthoringCommandResult<{
  readonly actionIndex: number;
  readonly action: TimelineActionV1;
  readonly configuration: PresentationConfigurationV1;
  readonly courseStructure: ProjectedSlideshowCourseStructure;
  readonly timeline: SurfacePresentationTimelineV1;
}> {
  const prepared = prepareSurfaceMutation(editor, surfaceId);
  if (prepared.isErr()) return Result.err(prepared.error);
  const actionIndex = prepared.value.timeline.actions.findIndex(({ id }) => id === actionId);
  const action = prepared.value.timeline.actions[actionIndex];
  if (action) return Result.ok({ ...prepared.value, actionIndex, action });

  const currentSurface = prepared.value.configuration.surfaces.find((timeline) =>
    timeline.actions.some(({ id }) => id === actionId),
  );
  if (currentSurface) {
    return Result.err(
      Object.freeze({
        reason: "action-belongs-to-another-surface",
        surfaceId,
        currentSurfaceId: currentSurface.surfaceId,
        actionId,
      }),
    );
  }
  return Result.err(Object.freeze({ reason: "action-not-current", surfaceId, actionId }));
}

function readPresentationSource(editor: Editor): {
  readonly configuration: PresentationConfigurationV1 | null;
  readonly courseStructure: ProjectedSlideshowCourseStructure;
  readonly currentSurfaceIds: readonly EmbeddedNodeId[];
} {
  const courseStructure = projectAuthoringCourseStructure(editor.state.doc);
  if (!courseStructure || courseStructure.kind !== "slideshow") {
    throw new Error("Presentation authoring requires a valid Slideshow Course Document.");
  }
  const courseDocument = editor.state.doc.firstChild;
  if (!courseDocument) throw new Error("Missing Slideshow Course Document.");
  const value = courseDocument.attrs["presentation"];
  return {
    configuration:
      value === null || value === undefined ? null : PresentationConfigurationV1Schema.parse(value),
    courseStructure,
    currentSurfaceIds: courseStructure.surfaceIds,
  };
}

function collectPresentationDataIdsExcludingSurfaceTranscript(
  configuration: PresentationConfigurationV1,
  excludedSurfaceId?: EmbeddedNodeId,
): Set<EmbeddedDataId> {
  const used = new Set<EmbeddedDataId>();
  for (const surface of configuration.surfaces) {
    for (const action of surface.actions) used.add(action.id);
    for (const track of surface.layerTracks) {
      for (const entry of track.switches) used.add(entry.id);
    }
    if (surface.surfaceId !== excludedSurfaceId) {
      for (const cue of surface.narration?.transcript?.cues ?? []) used.add(cue.id);
    }
  }
  return used;
}

function createUnusedDataIdFromSet(used: ReadonlySet<EmbeddedDataId>): EmbeddedDataId {
  let id = createEmbeddedDataId();
  while (used.has(id)) id = createEmbeddedDataId();
  return id;
}

function createUnusedActionId(
  configuration: PresentationConfigurationV1,
  reserved: readonly EmbeddedDataId[] = [],
): EmbeddedDataId {
  const used = collectPresentationDataIdsExcludingSurfaceTranscript(configuration);
  for (const id of reserved) used.add(id);
  return createUnusedDataIdFromSet(used);
}

function orderAndValidateTranscriptCues(
  surfaceId: EmbeddedNodeId,
  cues: readonly PresentationTranscriptCueV1[],
  focusedCueId?: EmbeddedDataId,
): PresentationAuthoringCommandResult<readonly PresentationTranscriptCueV1[]> {
  const ordered = [...cues].sort(
    (left, right) => left.startMs - right.startMs || left.endMs - right.endMs,
  );
  let previous: PresentationTranscriptCueV1 | undefined;
  for (const current of ordered) {
    if (previous && current.startMs < previous.endMs) {
      const blamedIsPrevious = focusedCueId !== undefined && previous.id === focusedCueId;
      const cue = blamedIsPrevious ? previous : current;
      const conflicting = blamedIsPrevious ? current : previous;
      return Result.err(
        Object.freeze({
          reason: "transcript-cue-overlap",
          surfaceId,
          cueId: cue.id,
          conflictingCueId: conflicting.id,
          startMs: cue.startMs,
          endMs: cue.endMs,
          conflictingStartMs: conflicting.startMs,
          conflictingEndMs: conflicting.endMs,
        }),
      );
    }
    previous = current;
  }
  return Result.ok(Object.freeze(ordered));
}

function stableTimeOrder(actions: readonly TimelineActionV1[]): readonly TimelineActionV1[] {
  return [...actions].sort((left, right) => left.atMs - right.atMs);
}

function actionDuration(action: TimelineActionV1): number {
  if (action.kind !== "animate") return 0;
  if (action.visual.kind === "reveal" || action.visual.kind === "hide") {
    return action.visual.transition.kind === "instant" ? 0 : action.visual.transition.durationMs;
  }
  return action.visual.durationMs;
}

function validateActionSchedule(
  timeline: SurfacePresentationTimelineV1,
  action: TimelineActionV1,
  replacedActionId?: EmbeddedDataId,
): PresentationAuthoringCommandResult {
  const endMs = action.atMs + actionDuration(action);
  if (endMs > timeline.durationMs) {
    return Result.err(
      Object.freeze({
        reason: "action-outside-surface-duration",
        surfaceId: timeline.surfaceId,
        actionId: action.id,
        atMs: action.atMs,
        endMs,
        surfaceDurationMs: timeline.durationMs,
      }),
    );
  }
  if ((action.kind !== "manual-wait" && action.kind !== "learner-wait") || !action.isEnabled) {
    return Result.ok();
  }
  const blocking = timeline.actions.find(
    (candidate) =>
      candidate.id !== replacedActionId &&
      candidate.isEnabled &&
      (candidate.kind === "manual-wait" || candidate.kind === "learner-wait") &&
      candidate.atMs === action.atMs,
  );
  return blocking
    ? Result.err(
        Object.freeze({
          reason: "wait-time-occupied",
          surfaceId: timeline.surfaceId,
          actionId: action.id,
          blockingActionId: blocking.id,
          atMs: action.atMs,
        }),
      )
    : Result.ok();
}

function freezeInputIssues(
  issues: readonly { readonly path: readonly (string | number)[]; readonly message: string }[],
): readonly PresentationAuthoringInputIssue[] {
  return Object.freeze(
    issues.map(({ path, message }) => Object.freeze({ path: Object.freeze([...path]), message })),
  );
}

function replaceTimeline(
  configuration: PresentationConfigurationV1,
  timeline: SurfacePresentationTimelineV1,
  actions: readonly TimelineActionV1[],
): PresentationConfigurationV1 {
  return replaceSurfaceTimeline(configuration, { ...timeline, actions: [...actions] });
}

function replaceSurfaceTimeline(
  configuration: PresentationConfigurationV1,
  timeline: SurfacePresentationTimelineV1,
): PresentationConfigurationV1 {
  return {
    ...configuration,
    surfaces: configuration.surfaces.map((candidate) =>
      candidate.surfaceId === timeline.surfaceId ? timeline : candidate,
    ),
  };
}

function validateAndDispatch(
  editor: Editor,
  candidate: PresentationConfigurationV1,
  courseStructure: ProjectedSlideshowCourseStructure,
  validateActionIds?: readonly EmbeddedDataId[],
): PresentationAuthoringCommandResult {
  const configuration = PresentationConfigurationV1Schema.parse(candidate);
  const documentTree = getDocumentTreeForEditor(editor);
  const semanticSnapshot = documentTree.getSnapshot();
  const controlCapabilities = documentTree.getControlCapabilities();
  const configurations = validateActionIds?.length
    ? validateActionIds.map((actionId) => configurationWithEnabledAction(configuration, actionId))
    : [configuration];
  for (const configurationToCompile of configurations) {
    const compiled = compilePresentation({
      configuration: configurationToCompile,
      courseStructure,
      semanticSnapshot,
      controlCapabilities,
    });
    if (compiled.isErr()) {
      if (compiled.error.reason === "surface-coverage-missing") {
        throw new Error(
          `Semantic Address Book has no current Surface "${compiled.error.surfaceId}".`,
        );
      }
      return Result.err(compiled.error);
    }
    if (validateActionIds?.length) {
      for (const actionId of validateActionIds) {
        const actionDiagnostics = compiled.value.diagnostics.filter((diagnostic) =>
          diagnosticInvolvesCheckedAction(diagnostic, actionId),
        );
        if (actionDiagnostics.length > 0) {
          const surfaceId = configurationToCompile.surfaces.find((timeline) =>
            timeline.actions.some(({ id }) => id === actionId),
          )?.surfaceId;
          if (!surfaceId) {
            throw new Error(
              `Presentation action "${actionId}" lost its Surface during validation.`,
            );
          }
          return Result.err(
            Object.freeze({
              reason: "action-compilation-invalid",
              surfaceId,
              actionId,
              diagnostics: Object.freeze(actionDiagnostics),
            }),
          );
        }
      }
    }
  }
  dispatchPresentation(editor, configuration);
  return Result.ok();
}

function diagnosticInvolvesCheckedAction(
  diagnostic: PresentationCompilationDiagnostic,
  actionId: EmbeddedDataId,
): boolean {
  if (diagnostic.reason === "same-target-timed-overlap") {
    return diagnostic.earlierActionId === actionId || diagnostic.laterActionId === actionId;
  }
  return omittedActionIds(diagnostic).includes(actionId);
}

function configurationWithEnabledAction(
  configuration: PresentationConfigurationV1,
  actionId: EmbeddedDataId,
): PresentationConfigurationV1 {
  let found = false;
  const surfaces = configuration.surfaces.map((timeline) => ({
    ...timeline,
    actions: timeline.actions.map((action) => {
      if (action.id !== actionId) return action;
      found = true;
      return { ...action, isEnabled: true };
    }),
  }));
  if (!found) throw new Error(`Presentation action "${actionId}" is missing after mutation.`);
  return { ...configuration, surfaces };
}

function dispatchPresentation(editor: Editor, presentation: PresentationConfigurationV1): void {
  const courseDocument = editor.state.doc.firstChild;
  if (!courseDocument) throw new Error("The Course Document is missing.");
  const tr = editor.state.tr.setNodeMarkup(0, undefined, {
    ...courseDocument.attrs,
    presentation,
  });
  tr.doc.check();
  editor.view.dispatch(tr);
}
