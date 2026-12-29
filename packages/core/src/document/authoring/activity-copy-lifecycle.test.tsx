// @vitest-environment happy-dom

import { setImmediate as nextTask } from "node:timers/promises";
import { createClipboardEvent } from "./testing/clipboard-events";
import { requirePresent } from "./testing/require-present";
import {
  AssessmentProblemSnapshotSchema,
  EmbeddedNodeIdSchema,
  McqPrivateAssessmentSchema,
  type AssessmentResult,
  type AssessmentTargetContract,
  type EmbeddedNodeId,
  type LearnerActivityRecord,
  ScaffoldDocumentContentSchema,
} from "@scaffold/contracts";
import { Editor, type JSONContent } from "@tiptap/core";
import { UndoRedo } from "@tiptap/extensions";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { cleanup, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createArtifactSavePayload } from "@/authoring/publication/artifact-save-bundle";
import { prepareLearnerContent } from "@/authoring/publication/prepare-learner-content";
import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import {
  createCourseDocumentAuthoringEnvironment,
  createCourseDocumentAuthoringExtensions,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import {
  copyLocalActivityIntoEditor,
  copyLocalActivityIntoEditorSync,
  pasteActivityFromClipboardIntoEditor,
  presentCopyActivityDiagnostic,
} from "@/document/authoring/activity-copy-commands";
import { SCAFFOLD_STRUCTURAL_FRAGMENT_MIME } from "@/document/authoring/structural-clipboard";
import { prepareScaffoldArtifactForAuthoring } from "@/document/authoring/prepare-scaffold-artifact-for-authoring";
import {
  bindClipboardMedia,
  getLastStructuralClipboardDiagnostic,
} from "@/document/authoring/structural-clipboard-policy";
import { canonicalizeAuthoringDocument } from "@/document/model/establishment";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { REGION_NODE_TYPE } from "@/document/model/nodes/structural-node-types";
import { createActivityDocumentContent } from "@/editor/shell/authoring/create-activity-document";
import { createScaffoldDocumentContent } from "@/format/artifact";
import type {
  AssessmentPort,
  AssessmentSubmitRequest,
  LearnerActivityPort,
  LearnerActivitySaveRequest,
  MediaPort,
} from "@/host/ports";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { ContentRuntimeHost } from "@/runtime/app/ContentRuntimeHost";

const application = createScaffoldApplication();
const authoringEnvironment = createCourseDocumentAuthoringEnvironment({
  composition: application.authoring,
});
const envState = getCourseDocumentAuthoringEnvironmentState(authoringEnvironment);

const mountedEditors: Editor[] = [];

afterEach(() => {
  while (mountedEditors.length > 0) {
    const editor = requirePresent(mountedEditors.pop());
    if (!editor.isDestroyed) {
      editor.view.dom.remove();
      editor.destroy();
    }
  }
  cleanup();
  vi.restoreAllMocks();
});

function richFeedback(text: string) {
  return {
    kind: "rich-text" as const,
    document: {
      type: "doc" as const,
      content: [{ type: "paragraph" as const, content: [{ type: "text" as const, text }] }],
    },
  };
}

function createEditor(content: JSONContent): Editor {
  const host = document.createElement("div");
  document.body.append(host);
  const editor = new Editor({
    element: host,
    extensions: [
      ...createCourseDocumentAuthoringExtensions({
        editable: true,
        composition: application.authoring,
      }),
      UndoRedo,
    ],
    content,
  });
  mountedEditors.push(editor);
  return editor;
}

function createSourceActivityDocument(managedMediaId = "diagram-asset-1"): JSONContent {
  const created = createActivityDocumentContent({
    authoringEnvironment,
    blockActionIds: ["flashcard", "mcq"],
  });
  if (created.isErr()) throw new Error(`Activity creation failed: ${created.error.reason}`);

  const doc = structuredClone(created.value);
  const surface = requirePresent(doc.content?.[0]?.content?.[0]);
  const mcq = requirePresent(surface.content?.find((node) => node.type === "mcq"));
  const choices = requirePresent(
    mcq.content?.find((node) => node.type === "assessment_choices_group")?.content,
  );
  const firstChoiceId = String(requirePresent(choices[0]?.attrs)["id"]);
  const secondChoiceId = String(requirePresent(choices[1]?.attrs)["id"]);

  // Populate recognizable prompt & choice labels so runtime DOM can target each copy cleanly.
  const firstBody = requirePresent(choices[0]?.content?.[0]);
  firstBody.content = [
    {
      type: "paragraph",
      attrs: { id: createEmbeddedNodeId() },
      content: [{ type: "text", text: "Correct option" }],
    },
  ];
  const secondBody = requirePresent(choices[1]?.content?.[0]);
  secondBody.content = [
    {
      type: "paragraph",
      attrs: { id: createEmbeddedNodeId() },
      content: [{ type: "text", text: "Distractor option" }],
    },
  ];

  mcq.attrs = {
    ...mcq.attrs,
    assessment: McqPrivateAssessmentSchema.parse({
      correctOptionId: firstChoiceId,
      feedbackByOptionId: {
        [firstChoiceId]: richFeedback("Exact right rationale"),
        [secondChoiceId]: richFeedback("Why this distractor is wrong"),
      },
      summaryFeedback: richFeedback("Key takeaway preserved on copy"),
    }),
  };

  requirePresent(surface.content).push({
    type: "image_block",
    attrs: {
      id: createEmbeddedNodeId(),
      data: {
        mode: "managed",
        mediaId: managedMediaId,
        alt: "Shared diagram",
      },
    },
  });
  return doc;
}

function createFlowContent(surfaceId: string): JSONContent {
  const doc = createScaffoldDocumentContent({ mode: "page", surfaceId });
  assignMissingIds(doc);
  return doc;
}

function createSlideTwoColumnsContent(surfaceId: string): JSONContent {
  const slideDef = envState.capabilities.surfaces.get("slide-two-columns");
  if (!slideDef) throw new Error("Missing slide-two-columns surface.");
  const doc = createScaffoldDocumentContent({
    mode: "slideshow",
    surfaceId,
    initialCourseSectionTitle: "Section 1",
  });
  requirePresent(doc.content?.[0]?.content)[1] = slideDef.createSurface({
    surfaceId: EmbeddedNodeIdSchema.parse(surfaceId),
  });
  assignMissingIds(doc);
  return doc;
}

function assignMissingIds(root: JSONContent): void {
  const stack = [root];
  while (stack.length > 0) {
    const node = requirePresent(stack.pop());
    if (node.type !== "doc" && node.type !== "text") {
      if (!EmbeddedNodeIdSchema.safeParse(node.attrs?.["id"]).success) {
        node.attrs = { ...node.attrs, id: createEmbeddedNodeId() };
      }
    }
    for (const child of node.content ?? []) stack.push(child);
  }
}

function collectAllIds(root: JSONContent): string[] {
  const ids: string[] = [];
  const visit = (node: JSONContent) => {
    if (typeof node.attrs?.["id"] === "string") ids.push(node.attrs["id"]);
    for (const child of node.content ?? []) visit(child);
  };
  visit(root);
  return ids;
}

function findFirstPos(editor: Editor, nodeType: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found === -1 && node.type.name === nodeType) {
      found = pos;
      return false;
    }
    return true;
  });
  if (found < 0) throw new Error(`Missing "${nodeType}" node.`);
  return found;
}

function findRegionIds(editor: Editor): EmbeddedNodeId[] {
  const ids: EmbeddedNodeId[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === REGION_NODE_TYPE) {
      ids.push(EmbeddedNodeIdSchema.parse(node.attrs["id"]));
    }
    return true;
  });
  return ids;
}

function gradeSingleSelectTarget(
  target: AssessmentTargetContract,
  optionId: string | null,
): AssessmentResult {
  if (target.assessment.kind !== "single-select" || target.interaction.kind !== "single-select") {
    throw new Error("Expected single-select target.");
  }
  const isCorrect = optionId !== null && optionId === target.assessment.correctOptionId;
  const items: AssessmentResult["items"] = {};
  for (const option of target.interaction.options) {
    const expected = option.id === target.assessment.correctOptionId;
    const given = option.id === optionId;
    const fb = target.assessment.feedbackByOptionId[option.id];
    items[option.id] = {
      correct: expected && given,
      expected,
      given,
      ...(fb !== undefined ? { feedback: fb } : {}),
    };
  }
  return {
    score: { scaled: isCorrect ? 1 : 0, raw: isCorrect ? 1 : 0, min: 0, max: 1 },
    isCorrect,
    feedback: target.assessment.summaryFeedback ?? null,
    items,
  };
}

describe("RIZ-626 A2 Activity local copy lifecycle", () => {
  it("proves copy, undo, reload, cross-document identity, independent MCQ grading, preserved feedback, no carried responses, media resolution, and distinct learner-activity block IDs", async () => {
    const user = userEvent.setup();
    const sourceActivityDoc = createSourceActivityDocument("diagram-asset-1");
    const sourceIds = new Set(collectAllIds(sourceActivityDoc));

    const mediaPort: MediaPort = {
      resolve: vi.fn(async (mediaId: string) => {
        if (mediaId === "diagram-asset-1") return "https://cdn.example.com/diagram-asset-1.png";
        throw new Error(`Missing media ${mediaId}`);
      }),
      upload: vi.fn(),
    };

    // 1. Copy the SAME local activity TWICE into one Flow document and ONCE into a second Flow document.
    const flowSurfaceId = EmbeddedNodeIdSchema.parse("flowlife0001");
    const flowEditor = createEditor(createFlowContent(flowSurfaceId));
    const beforeCopyJson = flowEditor.getJSON();

    const firstCopy = await copyLocalActivityIntoEditor({
      editor: flowEditor,
      source: {
        kind: "activity-document",
        document: sourceActivityDoc,
      },
      destination: { kind: "flow-surface", surfaceId: flowSurfaceId },
      mediaPort,
    });
    expect(firstCopy.isOk()).toBe(true);
    if (firstCopy.isErr()) throw new Error(firstCopy.error.message);

    // Undo restores exact prior document content, redo restores the copy.
    expect(flowEditor.commands.undo()).toBe(true);
    expect(flowEditor.getJSON()).toEqual(beforeCopyJson);
    expect(flowEditor.commands.redo()).toBe(true);

    // Duplicate source: copy the exact same source Activity a second time into Flow.
    const secondCopy = await copyLocalActivityIntoEditor({
      editor: flowEditor,
      source: {
        kind: "activity-document",
        document: sourceActivityDoc,
      },
      destination: { kind: "flow-surface", surfaceId: flowSurfaceId },
      mediaPort,
    });
    expect(secondCopy.isOk()).toBe(true);
    if (secondCopy.isErr()) throw new Error(secondCopy.error.message);

    // Cross-document copy into a separate Flow document.
    const otherFlowSurfaceId = EmbeddedNodeIdSchema.parse("flowcros0001");
    const otherFlowEditor = createEditor(createFlowContent(otherFlowSurfaceId));
    const crossDocCopy = await copyLocalActivityIntoEditor({
      editor: otherFlowEditor,
      source: {
        kind: "activity-document",
        document: sourceActivityDoc,
      },
      destination: { kind: "flow-surface", surfaceId: otherFlowSurfaceId },
      mediaPort,
    });
    expect(crossDocCopy.isOk()).toBe(true);
    if (crossDocCopy.isErr()) throw new Error(crossDocCopy.error.message);

    // Verify all IDs across source, copy 1, copy 2, and cross-document copy are distinct.
    const copy1Ids = firstCopy.value.insertedNodes.flatMap((n) => collectAllIds(n.toJSON()));
    const copy2Ids = secondCopy.value.insertedNodes.flatMap((n) => collectAllIds(n.toJSON()));
    const crossIds = crossDocCopy.value.insertedNodes.flatMap((n) => collectAllIds(n.toJSON()));
    for (const id of [...copy1Ids, ...copy2Ids, ...crossIds]) {
      expect(sourceIds.has(id)).toBe(false);
    }
    expect(new Set([...copy1Ids, ...copy2Ids, ...crossIds]).size).toBe(
      copy1Ids.length + copy2Ids.length + crossIds.length,
    );

    // 2. Async missing-asset check via MediaPort refuses without mutating the editor.
    const beforeMissingJson = flowEditor.getJSON();
    const missingMediaActivity = createSourceActivityDocument("missing-remote-99");
    const missingResult = await copyLocalActivityIntoEditor({
      editor: flowEditor,
      source: {
        kind: "activity-document",
        document: missingMediaActivity,
      },
      destination: { kind: "flow-surface", surfaceId: flowSurfaceId },
      mediaPort,
    });
    expect(missingResult.isErr()).toBe(true);
    if (missingResult.isOk()) throw new Error("Expected missing-asset refusal.");
    expect(missingResult.error.reason).toBe("missing-asset");
    expect(presentCopyActivityDiagnostic(missingResult.error).title).toBe("Missing media asset");
    expect(flowEditor.getJSON()).toEqual(beforeMissingJson);

    // 3. Save + Reload roundtrip through canonicalization & establishment.
    const canonicalizedFlow = canonicalizeAuthoringDocument({
      workingDocument: flowEditor.getJSON(),
      capabilities: envState.capabilities,
      authoringSchema: envState.schema,
    });
    if (canonicalizedFlow.status !== "ready") {
      throw new Error(`Expected canonicalized Flow document, got ${canonicalizedFlow.status}`);
    }
    const preparedBeforeSave = prepareScaffoldArtifactForAuthoring(
      {
        id: "flow-with-duplicates",
        title: "Flow with duplicated activities",
        mode: "page",
        content: canonicalizedFlow.canonicalDocument,
      },
      authoringEnvironment,
    );
    if (preparedBeforeSave.status !== "supported") {
      throw new Error(
        `Expected supported Flow artifact, got ${preparedBeforeSave.status}: ${preparedBeforeSave.status === "invalid" ? preparedBeforeSave.message : ""}`,
      );
    }

    const serialized = JSON.stringify(
      createArtifactSavePayload({ artifact: preparedBeforeSave.artifact }),
    );
    const reloaded: unknown = JSON.parse(serialized);
    if (reloaded === null || typeof reloaded !== "object" || !("artifact" in reloaded)) {
      throw new Error("Expected a reloaded artifact save payload.");
    }
    const preparedAfterReload = prepareScaffoldArtifactForAuthoring(
      reloaded.artifact,
      authoringEnvironment,
    );
    if (preparedAfterReload.status !== "supported") {
      throw new Error(
        `Expected reloaded Flow artifact to establish, got ${preparedAfterReload.status}`,
      );
    }
    expect(preparedAfterReload.artifact.content).toEqual(preparedBeforeSave.artifact.content);

    // 4. Project reloaded document for learners.
    const projected = prepareLearnerContent(
      ScaffoldDocumentContentSchema.parse(preparedAfterReload.artifact.content),
      {
        capabilities: envState.capabilities,
        authoringSchema: envState.schema,
      },
    );
    if (projected.isErr()) {
      throw new Error(`Expected learner projection to succeed, got ${projected.error.reason}`);
    }

    expect(projected.value.assessmentTargets).toHaveLength(2);
    const [target1, target2] = projected.value.assessmentTargets;
    if (!target1 || !target2) throw new Error("Expected two distinct MCQ targets.");
    expect(target1.targetId).toBe(firstCopy.value.insertedIds[1]);
    expect(target2.targetId).toBe(secondCopy.value.insertedIds[1]);
    expect(target1.targetId).not.toBe(target2.targetId);

    if (
      target1.assessment.kind !== "single-select" ||
      target2.assessment.kind !== "single-select" ||
      target1.interaction.kind !== "single-select" ||
      target2.interaction.kind !== "single-select"
    ) {
      throw new Error("Expected single-select targets.");
    }
    expect(target1.assessment.correctOptionId).not.toBe(target2.assessment.correctOptionId);
    expect(target1.assessment.summaryFeedback).toEqual(
      richFeedback("Key takeaway preserved on copy"),
    );
    expect(target2.assessment.summaryFeedback).toEqual(
      richFeedback("Key takeaway preserved on copy"),
    );
    expect(
      target1.assessment.feedbackByOptionId[requirePresent(target1.assessment.correctOptionId)],
    ).toEqual(richFeedback("Exact right rationale"));
    expect(
      target2.assessment.feedbackByOptionId[requirePresent(target2.assessment.correctOptionId)],
    ).toEqual(richFeedback("Exact right rationale"));

    // 5. Mount learner runtime, verify independent grading, no carried responses, and distinct learner-activity block IDs!
    const targetsById = new Map(
      projected.value.assessmentTargets.map((target) => [target.targetId, target]),
    );
    const submitRequests: AssessmentSubmitRequest[] = [];
    const assessmentPort: AssessmentPort = {
      type: "runtime",
      submit: vi.fn(async (request: AssessmentSubmitRequest) => {
        submitRequests.push(request);
        const target = targetsById.get(request.targetId);
        if (!target) throw new Error(`Unknown target ${request.targetId}`);
        const optionId =
          request.response.kind === "single-select" ? request.response.optionId : null;
        return {
          problem: AssessmentProblemSnapshotSchema.parse({
            response: request.response,
            attemptNumber: request.expectedAttemptNumber + 1,
            hintsShown: 0,
            checkResult: null,
            submitted: true,
            submissionResult: gradeSingleSelectTarget(target, optionId),
          }),
        };
      }),
    };

    const learnerActivitySaves: LearnerActivitySaveRequest[] = [];
    const learnerActivityPort: LearnerActivityPort = {
      load: vi.fn(async () => null),
      save: vi.fn(async (request: LearnerActivitySaveRequest): Promise<LearnerActivityRecord> => {
        learnerActivitySaves.push(request);
        return {
          ...request.record,
          updatedAt: "2026-12-27T08:30:00.000Z",
        };
      }),
    };

    const runtimeView = render(
      <ScaffoldServicesProvider
        ports={{
          assessment: assessmentPort,
          learnerActivity: learnerActivityPort,
          media: mediaPort,
        }}
      >
        <ContentRuntimeHost
          artifactId="flow-with-duplicates"
          composition={application.runtime}
          publication={{
            status: "supported",
            learnerContent: projected.value.learnerContent,
          }}
        />
      </ScaffoldServicesProvider>,
    );

    await waitFor(() => {
      expect(runtimeView.container.querySelectorAll(".sc-course-flashcard-block")).toHaveLength(2);
      expect(runtimeView.container.querySelectorAll(".sc-course-assessment-shell")).toHaveLength(2);
    });

    // Neither MCQ carries any prior response or checked radio on mount.
    const radios = Array.from(
      runtimeView.container.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    );
    expect(radios.length).toBe(4);
    expect(radios.every((radio) => !radio.checked)).toBe(true);

    // Grade Copy 1 with its correct answer and Copy 2 with its distractor answer.
    const mcqShells = Array.from(
      runtimeView.container.querySelectorAll<HTMLElement>(".sc-course-assessment-shell"),
    );
    const copy1Radios = requirePresent(mcqShells[0]).querySelectorAll<HTMLInputElement>(
      'input[type="radio"]',
    );
    const copy2Radios = requirePresent(mcqShells[1]).querySelectorAll<HTMLInputElement>(
      'input[type="radio"]',
    );
    await user.click(requirePresent(copy1Radios[0]));
    const copy1Submit = requirePresent(mcqShells[0]).querySelector<HTMLButtonElement>(
      'button[type="button"], button',
    );
    const copy1CheckBtn = Array.from(requirePresent(mcqShells[0]).querySelectorAll("button")).find(
      (btn) => /submit|check/i.test(btn.textContent ?? ""),
    );
    expect(copy1CheckBtn ?? copy1Submit).toBeTruthy();
    await user.click(requirePresent(copy1CheckBtn ?? copy1Submit));

    await user.click(requirePresent(copy2Radios[1]));
    const copy2CheckBtn = Array.from(requirePresent(mcqShells[1]).querySelectorAll("button")).find(
      (btn) => /submit|check/i.test(btn.textContent ?? ""),
    );
    expect(copy2CheckBtn).toBeTruthy();
    await user.click(requirePresent(copy2CheckBtn));

    await waitFor(() => {
      expect(submitRequests).toHaveLength(2);
    });

    const request1 = requirePresent(submitRequests[0]);
    const request2 = requirePresent(submitRequests[1]);
    const response1 = request1.response;
    const response2 = request2.response;
    expect(request1.targetId).toBe(target1.targetId);
    expect(request2.targetId).toBe(target2.targetId);
    expect(request1.problemId).not.toBe(request2.problemId);

    const graded1 = gradeSingleSelectTarget(
      target1,
      response1.kind === "single-select" ? response1.optionId : null,
    );
    const graded2 = gradeSingleSelectTarget(
      target2,
      response2.kind === "single-select" ? response2.optionId : null,
    );
    expect(graded1.isCorrect).toBe(true);
    expect(graded2.isCorrect).toBe(false);

    // Interact with BOTH Flashcard decks and verify LearnerActivityPort.save receives distinct blockIds!
    const flashcardDecks = Array.from(
      runtimeView.container.querySelectorAll<HTMLElement>(".sc-course-flashcard-block"),
    );
    const flipButton1 = Array.from(
      requirePresent(flashcardDecks[0]).querySelectorAll("button"),
    ).find((btn) =>
      /flip|show answer|card/i.test(btn.getAttribute("aria-label") ?? btn.textContent ?? ""),
    );
    const flipButton2 = Array.from(
      requirePresent(flashcardDecks[1]).querySelectorAll("button"),
    ).find((btn) =>
      /flip|show answer|card/i.test(btn.getAttribute("aria-label") ?? btn.textContent ?? ""),
    );
    expect(flipButton1).toBeTruthy();
    expect(flipButton2).toBeTruthy();
    await user.click(requirePresent(flipButton1));
    await user.click(requirePresent(flipButton2));

    await waitFor(() => {
      const savedBlockIds = new Set(learnerActivitySaves.map((req) => req.blockId));
      expect(savedBlockIds.size).toBe(2);
    });

    const savedBlockIds = new Set(learnerActivitySaves.map((req) => req.blockId));
    expect(savedBlockIds).toEqual(
      new Set([firstCopy.value.insertedIds[0], secondCopy.value.insertedIds[0]]),
    );
    expect(mediaPort.resolve).toHaveBeenCalledWith("diagram-asset-1");
  });

  it("pastes a copied page-activity Surface into Flow, refuses multi-block fill in a Slide slot with typed diagnostic, and copies a single block into a Slide slot with clean undo and reload", async () => {
    const sourceActivityDoc = createSourceActivityDocument("diagram-asset-1");
    const sourceEditor = createEditor(sourceActivityDoc);
    const sourceSurfaceNode = requirePresent(sourceEditor.state.doc.firstChild?.firstChild);

    // Copy whole page-activity Surface via copyStructuralRoot / clipboard carrier.
    const surfaceClipboard = new DataTransfer();
    const originalExecCommand = Object.getOwnPropertyDescriptor(document, "execCommand");
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: (cmd: string) => {
        if (cmd !== "copy") return false;
        const event = createClipboardEvent("copy", surfaceClipboard);
        sourceEditor.view.dom.dispatchEvent(event);
        return true;
      },
    });
    try {
      expect(
        sourceEditor.commands.copyStructuralRoot({
          node: sourceSurfaceNode,
          rootKind: "surface",
          readableText: "Surface: Activity",
        }),
      ).toBe(true);
    } finally {
      if (originalExecCommand) Object.defineProperty(document, "execCommand", originalExecCommand);
      else Reflect.deleteProperty(document, "execCommand");
    }

    // 1. Paste the 2-block+image page-activity Surface into a Flow document.
    const flowEditor = createEditor(createFlowContent("flowclip0002"));
    const flowParaPos = findFirstPos(flowEditor, "paragraph");
    flowEditor.view.dispatch(
      flowEditor.state.tr.setSelection(TextSelection.create(flowEditor.state.doc, flowParaPos + 1)),
    );
    const beforeFlowJson = flowEditor.getJSON();

    const releaseMissing = bindClipboardMedia(flowEditor, {
      resolve: async () => {
        throw new Error("missing");
      },
    });
    const missingPaste = createClipboardEvent("paste", surfaceClipboard);
    flowEditor.view.dom.dispatchEvent(missingPaste);
    expect(missingPaste.defaultPrevented).toBe(true);
    await waitFor(() =>
      expect(getLastStructuralClipboardDiagnostic(flowEditor)).toMatchObject({
        reason: "missing-asset",
        missingMediaIds: ["diagram-asset-1"],
      }),
    );
    expect(flowEditor.getJSON()).toEqual(beforeFlowJson);
    releaseMissing();

    const releaseMedia = bindClipboardMedia(flowEditor, {
      resolve: async () => "https://example.org/available.png",
    });
    flowEditor.view.dom.dispatchEvent(createClipboardEvent("paste", surfaceClipboard));
    flowEditor.commands.setTextSelection(flowParaPos + 1);
    await waitFor(() =>
      expect(getLastStructuralClipboardDiagnostic(flowEditor)).toMatchObject({
        reason: "dangling-target",
        detail: "stale-selection",
      }),
    );
    expect(flowEditor.getJSON()).toEqual(beforeFlowJson);

    const flowPasteEvent = createClipboardEvent("paste", surfaceClipboard);
    flowEditor.view.dom.dispatchEvent(flowPasteEvent);
    expect(flowPasteEvent.defaultPrevented).toBe(true);
    await waitFor(() => expect(getLastStructuralClipboardDiagnostic(flowEditor)).toBeNull());
    releaseMedia();
    expect(
      requirePresent(flowEditor.state.doc.firstChild?.firstChild).content.content.map(
        (n) => n.type.name,
      ),
    ).toEqual(["flashcard", "mcq", "image_block"]);

    expect(flowEditor.commands.undo()).toBe(true);
    expect(flowEditor.getJSON()).toEqual(beforeFlowJson);

    // 2. Attempting to paste the multi-block fill activity into a Slide region reports incompatible-fill without partial edits.
    const slideEditor = createEditor(createSlideTwoColumnsContent("slidclip0002"));
    const [primaryRegionId] = findRegionIds(slideEditor);
    expect(primaryRegionId).toBeTruthy();
    const slideParaPos = findFirstPos(slideEditor, "paragraph");
    slideEditor.view.dispatch(
      slideEditor.state.tr.setSelection(
        TextSelection.create(slideEditor.state.doc, slideParaPos + 1),
      ),
    );
    const beforeSlideJson = slideEditor.getJSON();

    const slideRefusedPaste = createClipboardEvent("paste", surfaceClipboard);
    slideEditor.view.dom.dispatchEvent(slideRefusedPaste);
    expect(slideRefusedPaste.defaultPrevented).toBe(true);
    expect(slideEditor.getJSON()).toEqual(beforeSlideJson);
    expect(getLastStructuralClipboardDiagnostic(slideEditor)).toMatchObject({
      reason: "incompatible-fill",
      rule: "fill-occupant-must-be-exclusive",
      ownerId: primaryRegionId,
    });

    // 3. Copying just the selected MCQ block and pasting into the Slide region succeeds in one transaction and survives reload.
    const mcqPos = findFirstPos(sourceEditor, "mcq");
    sourceEditor.view.dispatch(
      sourceEditor.state.tr.setSelection(NodeSelection.create(sourceEditor.state.doc, mcqPos)),
    );
    const blockClipboard = new DataTransfer();
    sourceEditor.view.dom.dispatchEvent(createClipboardEvent("copy", blockClipboard));

    slideEditor.view.dom.dispatchEvent(createClipboardEvent("paste", blockClipboard));
    expect(getLastStructuralClipboardDiagnostic(slideEditor)).toBeNull();

    const canonicalizedSlide = canonicalizeAuthoringDocument({
      workingDocument: slideEditor.getJSON(),
      capabilities: envState.capabilities,
      authoringSchema: envState.schema,
    });
    if (canonicalizedSlide.status !== "ready") {
      throw new Error(`Expected canonicalized Slide document, got ${canonicalizedSlide.status}`);
    }
    const preparedSlide = prepareScaffoldArtifactForAuthoring(
      {
        id: "slide-with-copied-mcq",
        title: "Slide with copied MCQ",
        mode: "slideshow",
        content: canonicalizedSlide.canonicalDocument,
      },
      authoringEnvironment,
    );
    expect(preparedSlide.status).toBe("supported");

    // Undo restores exact prior slide content.
    expect(slideEditor.commands.undo()).toBe(true);
    expect(slideEditor.getJSON()).toEqual(beforeSlideJson);
  });

  describe("review corrections (media scope, async concurrency/rerender/meta-only, read-only/destroyed)", () => {
    function createDeferred<T>() {
      let resolve!: (value: T) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    }

    function encodePageActivityClipboard(surfaceJson: JSONContent): DataTransfer {
      const clipboard = new DataTransfer();
      clipboard.setData(
        SCAFFOLD_STRUCTURAL_FRAGMENT_MIME,
        JSON.stringify({
          protocol: "scaffold.structural-fragment",
          version: 1,
          documentFormatVersion: 6,
          rootKind: "surface",
          content: surfaceJson,
        }),
      );
      clipboard.setData("text/plain", "Surface: Activity");
      return clipboard;
    }

    it("aligns async page-activity paste media scope to inserted children rather than outer surface attrs", async () => {
      const sourceDoc = createSourceActivityDocument("child-diagram-1");
      const sourceSurface = requirePresent(sourceDoc.content?.[0]?.content?.[0]);
      // Add managed media to outer surface attrs (not inserted into destination Flow).
      sourceSurface.attrs = {
        ...sourceSurface.attrs,
        backgroundMedia: { mode: "managed", mediaId: "outer-surface-bg-99", alt: "Outer bg" },
      };
      const clipboard = encodePageActivityClipboard(sourceSurface);

      const flowEditor = createEditor(createFlowContent("flowscop0001"));
      const paraPos = findFirstPos(flowEditor, "paragraph");
      flowEditor.view.dispatch(
        flowEditor.state.tr.setSelection(TextSelection.create(flowEditor.state.doc, paraPos + 1)),
      );

      const resolvedIds: string[] = [];
      const release = bindClipboardMedia(flowEditor, {
        resolve: async (mediaId: string) => {
          resolvedIds.push(mediaId);
          if (mediaId === "child-diagram-1") return "https://cdn.example.com/child-diagram-1.png";
          throw new Error(`Unexpected media lookup ${mediaId}`);
        },
      });
      try {
        flowEditor.view.dom.dispatchEvent(createClipboardEvent("paste", clipboard));
        await waitFor(() => {
          expect(
            requirePresent(flowEditor.state.doc.firstChild?.firstChild).content.content.map(
              (n) => n.type.name,
            ),
          ).toEqual(["flashcard", "mcq", "image_block"]);
        });
        expect(getLastStructuralClipboardDiagnostic(flowEditor)).toBeNull();
        expect(resolvedIds).toEqual(["child-diagram-1"]);
      } finally {
        release();
      }
    });

    it("supersedes stale async paste attempts without overwriting newer pastes or diagnostics", async () => {
      const firstSurface = requirePresent(
        createSourceActivityDocument("slow-media-1").content?.[0]?.content?.[0],
      );
      const secondSurface = requirePresent(
        createSourceActivityDocument("fast-media-2").content?.[0]?.content?.[0],
      );
      const firstClipboard = encodePageActivityClipboard(firstSurface);
      const secondClipboard = encodePageActivityClipboard(secondSurface);

      const slowDeferred = createDeferred<string>();
      const fastDeferred = createDeferred<string>();

      const flowEditor = createEditor(createFlowContent("flowsupr0001"));
      const paraPos = findFirstPos(flowEditor, "paragraph");
      flowEditor.view.dispatch(
        flowEditor.state.tr.setSelection(TextSelection.create(flowEditor.state.doc, paraPos + 1)),
      );

      const resolve = vi.fn((mediaId: string) => {
        if (mediaId === "slow-media-1") return slowDeferred.promise;
        if (mediaId === "fast-media-2") return fastDeferred.promise;
        throw new Error(`Missing ${mediaId}`);
      });
      const release = bindClipboardMedia(flowEditor, { resolve });
      try {
        flowEditor.view.dom.dispatchEvent(createClipboardEvent("paste", firstClipboard));
        flowEditor.view.dom.dispatchEvent(createClipboardEvent("paste", secondClipboard));

        expect(resolve.mock.calls).toEqual([["slow-media-1"], ["fast-media-2"]]);

        // Second paste resolves first and commits.
        fastDeferred.resolve("https://cdn.example.com/fast-media-2.png");
        await waitFor(() => {
          expect(
            requirePresent(flowEditor.state.doc.firstChild?.firstChild).content.content.map(
              (n) => n.type.name,
            ),
          ).toEqual(["flashcard", "mcq", "image_block"]);
        });
        expect(getLastStructuralClipboardDiagnostic(flowEditor)).toBeNull();
        const afterSecondPaste = flowEditor.getJSON();

        // First (superseded) paste resolves later: must NOT commit or overwrite lastDiagnostic.
        slowDeferred.resolve("https://cdn.example.com/slow-media-1.png");
        // Media verification and the stale-attempt guard run in the promise queue.
        await nextTask();
        expect(flowEditor.getJSON()).toEqual(afterSecondPaste);
        expect(getLastStructuralClipboardDiagnostic(flowEditor)).toBeNull();
      } finally {
        release();
      }
    });

    it("preserves valid async paste across meta-only transactions and same-document host media rebinds, while refusing intervening edits and document switches", async () => {
      const sourceSurface = requirePresent(
        createSourceActivityDocument("delayed-media-1").content?.[0]?.content?.[0],
      );
      const clipboard = encodePageActivityClipboard(sourceSurface);

      // 1. Meta-only transaction + host media rebind on same document MUST NOT cancel a valid paste.
      const flowEditor = createEditor(createFlowContent("flowmeta0001"));
      const paraPos = findFirstPos(flowEditor, "paragraph");
      flowEditor.view.dispatch(
        flowEditor.state.tr.setSelection(TextSelection.create(flowEditor.state.doc, paraPos + 1)),
      );

      const deferred1 = createDeferred<string>();
      const release1 = bindClipboardMedia(flowEditor, {
        resolve: async () => deferred1.promise,
      });
      flowEditor.view.dom.dispatchEvent(createClipboardEvent("paste", clipboard));

      // Dispatch a meta-only transaction (e.g. bubble menu hide/updatePosition).
      flowEditor.view.dispatch(flowEditor.state.tr.setMeta("blockBubble", "updatePosition"));

      // Simulate a Moodle host rerender cleaning up and rebinding a fresh MediaPort for the same document.
      release1();
      const release2 = bindClipboardMedia(flowEditor, {
        resolve: async () => "https://cdn.example.com/delayed-media-1.png",
      });

      deferred1.resolve("https://cdn.example.com/delayed-media-1.png");
      await waitFor(() => {
        expect(
          requirePresent(flowEditor.state.doc.firstChild?.firstChild).content.content.map(
            (n) => n.type.name,
          ),
        ).toEqual(["flashcard", "mcq", "image_block"]);
      });
      expect(getLastStructuralClipboardDiagnostic(flowEditor)).toBeNull();
      release2();

      // 2. Intervening edit during async media check refuses without overwriting the edit.
      const editEditor = createEditor(createFlowContent("flowedit0001"));
      const editParaPos = findFirstPos(editEditor, "paragraph");
      editEditor.view.dispatch(
        editEditor.state.tr.setSelection(
          TextSelection.create(editEditor.state.doc, editParaPos + 1),
        ),
      );
      const deferredEdit = createDeferred<string>();
      const releaseEdit = bindClipboardMedia(editEditor, {
        resolve: async () => deferredEdit.promise,
      });
      editEditor.view.dom.dispatchEvent(createClipboardEvent("paste", clipboard));
      editEditor.view.dispatch(editEditor.state.tr.insertText("Keep this edit"));
      const afterInterveningEdit = editEditor.getJSON();
      deferredEdit.resolve("https://cdn.example.com/delayed-media-1.png");
      await waitFor(() => {
        expect(getLastStructuralClipboardDiagnostic(editEditor)).toMatchObject({
          reason: "dangling-target",
          detail: "stale-selection",
        });
      });
      expect(editEditor.getJSON()).toEqual(afterInterveningEdit);
      releaseEdit();

      // 3. Document switch via setContent during async media check never commits into the new document.
      const switchEditor = createEditor(createFlowContent("flowswtc0001"));
      const switchParaPos = findFirstPos(switchEditor, "paragraph");
      switchEditor.view.dispatch(
        switchEditor.state.tr.setSelection(
          TextSelection.create(switchEditor.state.doc, switchParaPos + 1),
        ),
      );
      const deferredSwitch = createDeferred<string>();
      const resolveSwitch = vi.fn(() => deferredSwitch.promise);
      const releaseSwitch = bindClipboardMedia(switchEditor, { resolve: resolveSwitch });
      switchEditor.view.dom.dispatchEvent(createClipboardEvent("paste", clipboard));
      expect(resolveSwitch).toHaveBeenCalledWith("delayed-media-1");
      switchEditor.commands.setContent(createFlowContent("flowswtc0002"));
      const switchedDocJson = switchEditor.getJSON();
      deferredSwitch.resolve("https://cdn.example.com/delayed-media-1.png");
      await nextTask();
      expect(switchEditor.getJSON()).toEqual(switchedDocJson);
      releaseSwitch();

      // 4. Document key change via bindClipboardMedia cancels prior in-flight paste without mutating or leaking diagnostics.
      const docKeyEditor = createEditor(createFlowContent("flowkey00001"));
      const docKeyParaPos = findFirstPos(docKeyEditor, "paragraph");
      docKeyEditor.view.dispatch(
        docKeyEditor.state.tr.setSelection(
          TextSelection.create(docKeyEditor.state.doc, docKeyParaPos + 1),
        ),
      );
      const deferredDocKey = createDeferred<string>();
      const resolveDocA = vi.fn(() => deferredDocKey.promise);
      const releaseDocA = bindClipboardMedia(
        docKeyEditor,
        { resolve: resolveDocA },
        { documentKey: "doc-a" },
      );
      const beforeDocKey = docKeyEditor.getJSON();
      docKeyEditor.view.dom.dispatchEvent(createClipboardEvent("paste", clipboard));
      expect(resolveDocA).toHaveBeenCalledWith("delayed-media-1");
      releaseDocA();
      const releaseDocB = bindClipboardMedia(
        docKeyEditor,
        { resolve: async () => "https://cdn.example.com/delayed-media-1.png" },
        { documentKey: "doc-b" },
      );
      deferredDocKey.resolve("https://cdn.example.com/delayed-media-1.png");
      await nextTask();
      expect(docKeyEditor.getJSON()).toEqual(beforeDocKey);
      expect(getLastStructuralClipboardDiagnostic(docKeyEditor)).toBeNull();
      docKeyEditor.view.dom.dispatchEvent(createClipboardEvent("paste", clipboard));
      await waitFor(() => {
        expect(
          requirePresent(docKeyEditor.state.doc.firstChild?.firstChild).content.content.map(
            (node) => node.type.name,
          ),
        ).toEqual(["flashcard", "mcq", "image_block"]);
      });
      expect(getLastStructuralClipboardDiagnostic(docKeyEditor)).toBeNull();
      releaseDocB();

      // 5. Async copyLocalActivityIntoEditor preserves valid paste across meta-only transaction and supersedes older attempts.
      const cmdEditor = createEditor(createFlowContent("flowcmd00001"));
      const cmdParaPos = findFirstPos(cmdEditor, "paragraph");
      cmdEditor.view.dispatch(
        cmdEditor.state.tr.setSelection(TextSelection.create(cmdEditor.state.doc, cmdParaPos + 1)),
      );
      const slowCmd = createDeferred<string>();
      const fastCmd = createDeferred<string>();
      const firstCmdPromise = copyLocalActivityIntoEditor({
        editor: cmdEditor,
        source: { kind: "activity-document", document: createSourceActivityDocument("cmd-slow-1") },
        mediaPort: { resolve: async () => slowCmd.promise, upload: vi.fn() },
      });
      const secondCmdPromise = copyLocalActivityIntoEditor({
        editor: cmdEditor,
        source: { kind: "activity-document", document: createSourceActivityDocument("cmd-fast-2") },
        mediaPort: { resolve: async () => fastCmd.promise, upload: vi.fn() },
      });
      cmdEditor.view.dispatch(cmdEditor.state.tr.setMeta("blockBubble", "updatePosition"));
      fastCmd.resolve("https://cdn.example.com/cmd-fast-2.png");
      const secondCmdResult = await secondCmdPromise;
      expect(secondCmdResult.isOk()).toBe(true);
      slowCmd.resolve("https://cdn.example.com/cmd-slow-1.png");
      const firstCmdResult = await firstCmdPromise;
      expect(firstCmdResult.isErr()).toBe(true);
      if (firstCmdResult.isErr()) {
        expect(firstCmdResult.error).toMatchObject({
          reason: "dangling-target",
          detail: "stale-selection",
        });
      }
    });

    it("guards read-only and destroyed editors across sync and async paste and copy commands", async () => {
      const sourceDoc = createSourceActivityDocument("guard-media-1");
      const sourceSurface = requirePresent(sourceDoc.content?.[0]?.content?.[0]);
      const clipboard = encodePageActivityClipboard(sourceSurface);

      // 1. Read-only editor: sync commands, async commands, and DOM paste all refuse with zero mutation.
      const readOnlyEditor = createEditor(createFlowContent("flowro000001"));
      const roParaPos = findFirstPos(readOnlyEditor, "paragraph");
      readOnlyEditor.view.dispatch(
        readOnlyEditor.state.tr.setSelection(
          TextSelection.create(readOnlyEditor.state.doc, roParaPos + 1),
        ),
      );
      readOnlyEditor.setEditable(false);
      const beforeReadOnly = readOnlyEditor.getJSON();

      const syncRo = copyLocalActivityIntoEditorSync({
        editor: readOnlyEditor,
        source: { kind: "activity-document", document: sourceDoc },
      });
      expect(syncRo.isErr()).toBe(true);
      if (syncRo.isErr()) {
        expect(syncRo.error).toMatchObject({
          reason: "destination-unavailable",
          detail: "editor-readonly",
        });
      }
      expect(readOnlyEditor.getJSON()).toEqual(beforeReadOnly);

      const resolveSpy = vi.fn(async () => "https://cdn.example.com/guard-media-1.png");
      const asyncRo = await copyLocalActivityIntoEditor({
        editor: readOnlyEditor,
        source: { kind: "activity-document", document: sourceDoc },
        mediaPort: { resolve: resolveSpy, upload: vi.fn() },
      });
      expect(asyncRo.isErr()).toBe(true);
      if (asyncRo.isErr()) {
        expect(asyncRo.error).toMatchObject({
          reason: "destination-unavailable",
          detail: "editor-readonly",
        });
      }
      expect(resolveSpy).not.toHaveBeenCalled();
      expect(readOnlyEditor.getJSON()).toEqual(beforeReadOnly);

      const pasteCmdRo = pasteActivityFromClipboardIntoEditor({
        editor: readOnlyEditor,
        dataTransfer: clipboard,
        carrierLimits: {
          maxCarrierBytes: 256_000,
          fragmentDecodeLimits: {
            maxEncodedBytes: 256_000,
            maxNestingDepth: 64,
            maxVisitedValues: 10_000,
            maxArrayLength: 1_000,
            maxObjectPropertyCount: 100,
            maxStringBytes: 64_000,
          },
        },
      });
      expect(pasteCmdRo.isErr()).toBe(true);
      expect(readOnlyEditor.getJSON()).toEqual(beforeReadOnly);

      // Sync DOM paste on read-only editor must NOT mutate!
      readOnlyEditor.view.dom.dispatchEvent(createClipboardEvent("paste", clipboard));
      expect(readOnlyEditor.getJSON()).toEqual(beforeReadOnly);
      expect(getLastStructuralClipboardDiagnostic(readOnlyEditor)).toMatchObject({
        reason: "destination-unavailable",
        detail: "editor-readonly",
      });

      // 2. Editor flips to read-only while async media resolution is in flight.
      readOnlyEditor.setEditable(true);
      const deferredRo = createDeferred<string>();
      const asyncFlipPromise = copyLocalActivityIntoEditor({
        editor: readOnlyEditor,
        source: { kind: "activity-document", document: sourceDoc },
        mediaPort: { resolve: async () => deferredRo.promise, upload: vi.fn() },
      });
      readOnlyEditor.setEditable(false);
      deferredRo.resolve("https://cdn.example.com/guard-media-1.png");
      const flippedResult = await asyncFlipPromise;
      expect(flippedResult.isErr()).toBe(true);
      if (flippedResult.isErr()) {
        expect(flippedResult.error).toMatchObject({
          reason: "destination-unavailable",
          detail: "editor-readonly",
        });
      }
      expect(readOnlyEditor.getJSON()).toEqual(beforeReadOnly);

      // 3. Destroyed editor: sync and async commands return typed error without throwing.
      const doomedEditor = createEditor(createFlowContent("flowdest0001"));
      const doomedPos = findFirstPos(doomedEditor, "paragraph");
      doomedEditor.view.dispatch(
        doomedEditor.state.tr.setSelection(
          TextSelection.create(doomedEditor.state.doc, doomedPos + 1),
        ),
      );
      const deferredDestroy = createDeferred<string>();
      const inFlightDestroy = copyLocalActivityIntoEditor({
        editor: doomedEditor,
        source: { kind: "activity-document", document: sourceDoc },
        mediaPort: { resolve: async () => deferredDestroy.promise, upload: vi.fn() },
      });
      doomedEditor.destroy();
      deferredDestroy.resolve("https://cdn.example.com/guard-media-1.png");
      const destroyedAsyncResult = await inFlightDestroy;
      expect(destroyedAsyncResult.isErr()).toBe(true);
      if (destroyedAsyncResult.isErr()) {
        expect(destroyedAsyncResult.error).toMatchObject({
          reason: "destination-unavailable",
          detail: "editor-destroyed",
        });
      }

      const destroyedSyncResult = copyLocalActivityIntoEditorSync({
        editor: doomedEditor,
        source: { kind: "activity-document", document: sourceDoc },
      });
      expect(destroyedSyncResult.isErr()).toBe(true);
      if (destroyedSyncResult.isErr()) {
        expect(destroyedSyncResult.error).toMatchObject({
          reason: "destination-unavailable",
          detail: "editor-destroyed",
        });
      }
    });

    it("refuses crafted structural clipboard assessment block and page-activity surface with omitted attrs.assessment without throwing or mutating", () => {
      const flowEditor = createEditor(createFlowContent("flowcrft0001"));
      const paraPos = findFirstPos(flowEditor, "paragraph");
      flowEditor.view.dispatch(
        flowEditor.state.tr.setSelection(TextSelection.create(flowEditor.state.doc, paraPos + 1)),
      );
      const before = flowEditor.getJSON();

      const sourceDoc = createSourceActivityDocument("diagram-asset-1");
      const craftedSurface = structuredClone(requirePresent(sourceDoc.content?.[0]?.content?.[0]));
      const craftedMcq = structuredClone(
        requirePresent(craftedSurface.content?.find((node) => node.type === "mcq")),
      );
      delete requirePresent(craftedMcq.attrs)["assessment"];

      // 1. Crafted block clipboard payload omitting attrs.assessment.
      const blockClipboard = new DataTransfer();
      blockClipboard.setData(
        SCAFFOLD_STRUCTURAL_FRAGMENT_MIME,
        JSON.stringify({
          protocol: "scaffold.structural-fragment",
          version: 1,
          documentFormatVersion: 6,
          rootKind: "block",
          content: craftedMcq,
        }),
      );
      expect(() =>
        flowEditor.view.dom.dispatchEvent(createClipboardEvent("paste", blockClipboard)),
      ).not.toThrow();
      expect(flowEditor.getJSON()).toEqual(before);
      expect(getLastStructuralClipboardDiagnostic(flowEditor)).toMatchObject({
        reason: "invalid-source",
        issues: [{ code: "invalid_assessment_contract" }],
      });

      // 2. Crafted page-activity Surface clipboard payload omitting attrs.assessment.
      const surfaceMcq = requirePresent(
        craftedSurface.content?.find((node) => node.type === "mcq"),
      );
      delete requirePresent(surfaceMcq.attrs)["assessment"];
      const surfaceClipboard = new DataTransfer();
      surfaceClipboard.setData(
        SCAFFOLD_STRUCTURAL_FRAGMENT_MIME,
        JSON.stringify({
          protocol: "scaffold.structural-fragment",
          version: 1,
          documentFormatVersion: 6,
          rootKind: "surface",
          content: craftedSurface,
        }),
      );
      expect(() =>
        flowEditor.view.dom.dispatchEvent(createClipboardEvent("paste", surfaceClipboard)),
      ).not.toThrow();
      expect(flowEditor.getJSON()).toEqual(before);
      expect(getLastStructuralClipboardDiagnostic(flowEditor)).toMatchObject({
        reason: "invalid-source",
        issues: [{ code: "invalid_assessment_contract" }],
      });
    });
  });
});
