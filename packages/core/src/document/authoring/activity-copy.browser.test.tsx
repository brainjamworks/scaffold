import { requirePresent } from "./testing/require-present";
import { TooltipProvider } from "@radix-ui/react-tooltip";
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
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { render } from "vitest-browser-react";

import { prepareLearnerContent } from "@/authoring/publication/prepare-learner-content";
import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import {
  createCourseDocumentAuthoringEnvironment,
  createCourseDocumentAuthoringExtensions,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { prepareScaffoldArtifactForAuthoring } from "@/document/authoring/prepare-scaffold-artifact-for-authoring";
import { getLastStructuralClipboardDiagnostic } from "@/document/authoring/structural-clipboard-policy";
import { canonicalizeAuthoringDocument } from "@/document/model/establishment";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { REGION_NODE_TYPE } from "@/document/model/nodes/structural-node-types";
import { createActivityDocumentContent } from "@/editor/shell/authoring/create-activity-document";
import { CopyBlock } from "@/editor/shell/bubbles/block/actions/CopyBlock";
import { CopySurface } from "@/editor/surfaces/authoring/chrome/actions/CopySurface";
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
    editor.view.dom.remove();
    editor.destroy();
  }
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

function createSourceActivity(): JSONContent {
  const created = createActivityDocumentContent({
    authoringEnvironment,
    blockActionIds: ["flashcard", "mcq"],
  });
  if (created.isErr()) throw new Error(`Failed to create activity: ${created.error.reason}`);

  const doc = structuredClone(created.value);
  const surface = requirePresent(doc.content?.[0]?.content?.[0]);
  const mcq = requirePresent(surface.content?.find((node) => node.type === "mcq"));
  const choices = requirePresent(
    mcq.content?.find((node) => node.type === "assessment_choices_group")?.content,
  );
  const firstChoiceId = String(requirePresent(choices[0]?.attrs)["id"]);
  const secondChoiceId = String(requirePresent(choices[1]?.attrs)["id"]);
  requirePresent(choices[0]?.content?.[0]).content = [
    {
      type: "paragraph",
      attrs: { id: createEmbeddedNodeId() },
      content: [{ type: "text", text: "Correct choice" }],
    },
  ];
  requirePresent(choices[1]?.content?.[0]).content = [
    {
      type: "paragraph",
      attrs: { id: createEmbeddedNodeId() },
      content: [{ type: "text", text: "Wrong choice" }],
    },
  ];
  mcq.attrs = {
    ...mcq.attrs,
    assessment: McqPrivateAssessmentSchema.parse({
      correctOptionId: firstChoiceId,
      feedbackByOptionId: {
        [firstChoiceId]: richFeedback("Right answer rationale"),
        [secondChoiceId]: richFeedback("Wrong answer rationale"),
      },
      summaryFeedback: richFeedback("Browser summary feedback"),
    }),
  };

  requirePresent(surface.content).push({
    type: "image_block",
    attrs: {
      id: createEmbeddedNodeId(),
      data: {
        mode: "managed",
        mediaId: "browser-diagram-1",
        alt: "Browser diagram",
      },
    },
  });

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

function createFlowContent(surfaceId: string): JSONContent {
  const doc = createScaffoldDocumentContent({ mode: "page", surfaceId });
  assignMissingIds(doc);
  return doc;
}

function createSlideTwoColumnsContent(surfaceId: string): JSONContent {
  const slideDef = envState.capabilities.surfaces.get("slide-two-columns");
  if (!slideDef) throw new Error("Missing slide-two-columns definition.");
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

async function captureCopyTransfer(trigger: () => Promise<void>): Promise<DataTransfer> {
  const transfer = new DataTransfer();
  const spy = vi.spyOn(DataTransfer.prototype, "setData");
  try {
    await trigger();
    const entries = [...spy.mock.calls];
    for (const [format, data] of entries) transfer.setData(format, data);
  } finally {
    spy.mockRestore();
  }
  return transfer;
}

function dispatchPaste(editor: Editor, transfer: DataTransfer): ClipboardEvent {
  const event = new ClipboardEvent("paste", {
    bubbles: true,
    cancelable: true,
    clipboardData: transfer,
  });
  editor.view.dom.dispatchEvent(event);
  return event;
}

function gradeSingleSelect(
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

describe("RIZ-626 A2 local activity copy in Chromium", () => {
  it("copies activity into Flow and Slide slots, refuses incompatible fill, undoes, and proves independent grading and learner-activity IDs", async () => {
    const sourceDoc = createSourceActivity();
    const sourceEditor = createEditor(sourceDoc);
    const sourceSurfaceId = String(
      requirePresent(sourceEditor.state.doc.firstChild?.firstChild).attrs["id"],
    );
    const sourceMcqPos = findFirstPos(sourceEditor, "mcq");

    // 1. Click "Copy activity" button on the page-activity Surface using a real browser gesture.
    const surfaceActionView = await render(
      <TooltipProvider>
        <CopySurface editor={sourceEditor} label="Copy activity" surfaceId={sourceSurfaceId} />
      </TooltipProvider>,
    );
    const copyActivityButton = surfaceActionView.getByRole("button", { name: "Copy activity" });
    await expect.element(copyActivityButton).toBeEnabled();

    const activityTransfer = await captureCopyTransfer(async () => {
      await copyActivityButton.click();
    });
    expect(activityTransfer.getData("text/plain")).toBe("Surface: Activity");

    // 2. Paste into Flow twice (duplicate sources!), verifying Undo restores exact prior content.
    const flowEditor = createEditor(createFlowContent("brwflow00001"));
    const beforeFlowJson = flowEditor.getJSON();
    const flowParaPos = findFirstPos(flowEditor, "paragraph");
    flowEditor.view.dispatch(
      flowEditor.state.tr.setSelection(TextSelection.create(flowEditor.state.doc, flowParaPos + 1)),
    );

    const firstPaste = dispatchPaste(flowEditor, activityTransfer);
    expect(firstPaste.defaultPrevented).toBe(true);
    expect(getLastStructuralClipboardDiagnostic(flowEditor)).toBeNull();
    expect(
      requirePresent(flowEditor.state.doc.firstChild?.firstChild).content.content.map(
        (n) => n.type.name,
      ),
    ).toEqual(["flashcard", "mcq", "image_block"]);

    expect(flowEditor.commands.undo()).toBe(true);
    expect(flowEditor.getJSON()).toEqual(beforeFlowJson);
    expect(flowEditor.commands.redo()).toBe(true);

    // Select the last block (image_block) and paste the SAME activity source a second time adjacent to it.
    const lastImagePos = findFirstPos(flowEditor, "image_block");
    flowEditor.view.dispatch(
      flowEditor.state.tr.setSelection(NodeSelection.create(flowEditor.state.doc, lastImagePos)),
    );
    const secondPaste = dispatchPaste(flowEditor, activityTransfer);
    expect(secondPaste.defaultPrevented).toBe(true);
    expect(
      requirePresent(flowEditor.state.doc.firstChild?.firstChild).content.content.map(
        (n) => n.type.name,
      ),
    ).toEqual(["flashcard", "mcq", "image_block", "flashcard", "mcq", "image_block"]);

    // 3. Pasting the multi-block fill activity into a Slide region refuses with incompatible-fill and zero partial edits.
    const slideEditor = createEditor(createSlideTwoColumnsContent("brwslid00001"));
    const [primaryRegionId] = findRegionIds(slideEditor);
    const slideParaPos = findFirstPos(slideEditor, "paragraph");
    slideEditor.view.dispatch(
      slideEditor.state.tr.setSelection(
        TextSelection.create(slideEditor.state.doc, slideParaPos + 1),
      ),
    );
    const beforeSlideJson = slideEditor.getJSON();

    dispatchPaste(slideEditor, activityTransfer);
    expect(slideEditor.getJSON()).toEqual(beforeSlideJson);
    expect(getLastStructuralClipboardDiagnostic(slideEditor)).toMatchObject({
      reason: "incompatible-fill",
      rule: "fill-occupant-must-be-exclusive",
      ownerId: primaryRegionId,
    });

    // 4. Click "Copy block" on the MCQ and paste it into the compatible Slide region slot, then Undo.
    const blockActionView = await render(
      <TooltipProvider>
        <CopyBlock editor={sourceEditor} pos={sourceMcqPos} />
      </TooltipProvider>,
    );
    const copyBlockButton = blockActionView.getByRole("button", { name: "Copy block" });
    await expect.element(copyBlockButton).toBeEnabled();

    const mcqTransfer = await captureCopyTransfer(async () => {
      await copyBlockButton.click();
    });
    expect(mcqTransfer.getData("text/plain")).toBe("Block: Multiple choice");

    dispatchPaste(slideEditor, mcqTransfer);
    expect(getLastStructuralClipboardDiagnostic(slideEditor)).toBeNull();
    expect(slideEditor.state.doc.toJSON()).not.toEqual(beforeSlideJson);

    expect(slideEditor.commands.undo()).toBe(true);
    expect(slideEditor.getJSON()).toEqual(beforeSlideJson);

    // 5. Save/reload & project the duplicated Flow document into live Chromium ContentRuntimeHost!
    const canonicalizedFlow = canonicalizeAuthoringDocument({
      workingDocument: flowEditor.getJSON(),
      capabilities: envState.capabilities,
      authoringSchema: envState.schema,
    });
    if (canonicalizedFlow.status !== "ready") {
      throw new Error(`Expected canonicalized Flow document, got ${canonicalizedFlow.status}`);
    }
    const prepared = prepareScaffoldArtifactForAuthoring(
      {
        id: "browser-flow-duplicates",
        title: "Browser Flow Duplicates",
        mode: "page",
        content: JSON.parse(JSON.stringify(canonicalizedFlow.canonicalDocument)),
      },
      authoringEnvironment,
    );
    if (prepared.status !== "supported") {
      throw new Error(`Expected supported reloaded Flow artifact, got ${prepared.status}`);
    }

    const projected = prepareLearnerContent(
      ScaffoldDocumentContentSchema.parse(prepared.artifact.content),
      {
        capabilities: envState.capabilities,
        authoringSchema: envState.schema,
      },
    );
    if (projected.isErr()) {
      throw new Error(`Expected learner projection to succeed, got ${projected.error.reason}`);
    }

    const [target1, target2] = projected.value.assessmentTargets;
    if (!target1 || !target2) throw new Error("Expected 2 MCQ targets.");
    expect(target1.targetId).not.toBe(target2.targetId);

    const targetsById = new Map(projected.value.assessmentTargets.map((t) => [t.targetId, t]));
    const submitRequests: AssessmentSubmitRequest[] = [];
    const assessmentPort: AssessmentPort = {
      type: "runtime",
      submit: vi.fn(async (req: AssessmentSubmitRequest) => {
        submitRequests.push(req);
        const target = requirePresent(targetsById.get(req.targetId));
        const optionId = req.response.kind === "single-select" ? req.response.optionId : null;
        return {
          problem: AssessmentProblemSnapshotSchema.parse({
            response: req.response,
            attemptNumber: req.expectedAttemptNumber + 1,
            hintsShown: 0,
            checkResult: null,
            submitted: true,
            submissionResult: gradeSingleSelect(target, optionId),
          }),
        };
      }),
    };

    const learnerActivitySaves: LearnerActivitySaveRequest[] = [];
    const learnerActivityPort: LearnerActivityPort = {
      load: vi.fn(async () => null),
      save: vi.fn(async (req: LearnerActivitySaveRequest): Promise<LearnerActivityRecord> => {
        learnerActivitySaves.push(req);
        return { ...req.record, updatedAt: "2026-12-27T08:35:00.000Z" };
      }),
    };

    const mediaPort: MediaPort = {
      resolve: vi.fn(
        async () =>
          "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
      ),
      upload: vi.fn(),
    };

    const runtimeView = await render(
      <ScaffoldServicesProvider
        ports={{
          assessment: assessmentPort,
          learnerActivity: learnerActivityPort,
          media: mediaPort,
        }}
      >
        <ContentRuntimeHost
          artifactId="browser-flow-duplicates"
          composition={application.runtime}
          publication={{
            status: "supported",
            learnerContent: projected.value.learnerContent,
          }}
        />
      </ScaffoldServicesProvider>,
    );

    await vi.waitFor(() => {
      expect(runtimeView.container.querySelectorAll(".sc-course-flashcard-block")).toHaveLength(2);
      expect(runtimeView.container.querySelectorAll(".sc-course-assessment-shell")).toHaveLength(2);
    });

    // Submit correct on Copy 1 and wrong on Copy 2.
    const shells = Array.from(
      runtimeView.container.querySelectorAll<HTMLElement>(".sc-course-assessment-shell"),
    );
    requirePresent(shells[0]?.querySelectorAll<HTMLInputElement>('input[type="radio"]')[0]).click();
    requirePresent(
      Array.from(requirePresent(shells[0]).querySelectorAll("button")).find((btn) =>
        /submit|check/i.test(btn.textContent ?? ""),
      ),
    ).click();

    requirePresent(shells[1]?.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]).click();
    requirePresent(
      Array.from(requirePresent(shells[1]).querySelectorAll("button")).find((btn) =>
        /submit|check/i.test(btn.textContent ?? ""),
      ),
    ).click();

    await vi.waitFor(() => {
      expect(submitRequests).toHaveLength(2);
    });
    const request1 = requirePresent(submitRequests[0]);
    const request2 = requirePresent(submitRequests[1]);
    const response1 = request1.response;
    const response2 = request2.response;
    expect(request1.targetId).toBe(target1.targetId);
    expect(request2.targetId).toBe(target2.targetId);
    expect(
      gradeSingleSelect(target1, response1.kind === "single-select" ? response1.optionId : null)
        .isCorrect,
    ).toBe(true);
    expect(
      gradeSingleSelect(target2, response2.kind === "single-select" ? response2.optionId : null)
        .isCorrect,
    ).toBe(false);

    // Flip both Flashcard copies and verify distinct blockIds in LearnerActivityPort.save!
    const decks = Array.from(
      runtimeView.container.querySelectorAll<HTMLElement>(".sc-course-flashcard-block"),
    );
    for (const deck of decks) {
      const flip = Array.from(deck.querySelectorAll("button")).find((btn) =>
        /flip|show answer|card/i.test(btn.getAttribute("aria-label") ?? btn.textContent ?? ""),
      );
      expect(flip).toBeTruthy();
      requirePresent(flip).click();
    }

    await vi.waitFor(() => {
      expect(new Set(learnerActivitySaves.map((r) => r.blockId)).size).toBe(2);
      expect(mediaPort.resolve).toHaveBeenCalledWith("browser-diagram-1");
    });
  });
});
