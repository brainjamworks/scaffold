import {
  AssessmentTargetContractSchema,
  CategorisePrivateAssessmentSchema,
  DragDropCanvasDataSchema,
  DragDropPayloadSchema,
  DragDropSettingsSchema,
  DropdownPrivateAssessmentSchema,
  EmbeddedNodeIdSchema,
  FillBlanksPrivateAssessmentSchema,
  ImageHotspotPayloadSchema,
  MatchingPrivateAssessmentSchema,
  McqPrivateAssessmentSchema,
  MultiselectPrivateAssessmentSchema,
  SCAFFOLD_ASSESSMENT_CONTRACT_VERSION,
  SequencingPrivateAssessmentSchema,
  type AssessmentTargetContract,
} from "@scaffold/contracts";
import type { JSONContent } from "@tiptap/core";
import { ZodError } from "zod";

import {
  getBlockAttrSchema,
  type AssessmentCapabilityProjectionDefinition,
  type BlockDefinition,
} from "@/editor/blocks/block-definition";

import {
  childByType,
  childrenOfType,
  readAttrs,
  walkDescendants,
} from "@/editor/assessment/shared/publication/projection";

const DANGLING_REFERENCE_PATTERN = /must reference an interaction owner|references missing /i;

const DRAG_DROP_CHILD_TYPES = [
  "assessment_title",
  "assessment_instructions",
  "assessment_prompt",
  "drag_drop_canvas",
  "assessment_actions_group",
] as const;

const SURFACE_ASSESSMENT_NODE_TYPES = new Set<string>([
  "surface_multiple_choice_question",
  "surface_multiselect_question",
  "surface_dropdown_question",
  "surface_drag_drop_question",
  "surface_fill_blanks_question",
  "surface_categorise_question",
  "surface_sequencing_question",
  "surface_matching_question",
  "surface_image_hotspot_question",
]);

export type AssessmentAuthoredReferenceValidationResult =
  | { readonly status: "ok" }
  | {
      readonly status: "dangling-reference";
      readonly nodeType: string;
      readonly nodeId: string;
      readonly referencePath: readonly (string | number)[];
      readonly message: string;
    }
  | {
      readonly status: "invalid-contract";
      readonly nodeType: string;
      readonly nodeId: string;
      readonly issues: readonly {
        readonly path: readonly (string | number)[];
        readonly message: string;
      }[];
      readonly message: string;
    };

export function isSurfaceAssessmentQuestionNodeType(nodeType: string): boolean {
  return SURFACE_ASSESSMENT_NODE_TYPES.has(nodeType);
}

/**
 * Validates an authored assessment block or full-slide surface question node
 * before cloning/pasting:
 * - Checks raw authored private reference maps (`feedbackByItemId`,
 *   `blanksById`, option/order/hotspot/marker references) against owned IDs so
 *   orphan keys dropped by learner/target projections never reach identity
 *   rewrites as uncaught throws.
 * - Validates `drag_drop` / `surface_drag_drop_question` via authored payload
 *   and internal-reference schemas without requiring learner readiness.
 * - Runs canonical target contract validation for mounted non-drag-drop
 *   assessment blocks.
 */
export function validateAssessmentAuthoredReferences(input: {
  readonly blockId: string;
  readonly definition?: BlockDefinition;
  readonly node: JSONContent;
}): AssessmentAuthoredReferenceValidationResult {
  const { blockId, definition, node } = input;
  const nodeType = node.type ?? definition?.nodeType ?? "assessment";

  if (nodeType === "drag_drop" || nodeType === "surface_drag_drop_question") {
    return validateDragDropAuthoredReferences(node, nodeType, blockId);
  }

  const rawResult = validateRawAuthoredReferences(node, nodeType, blockId);
  if (rawResult.status !== "ok") return rawResult;

  if (definition?.capabilities?.assessment) {
    try {
      projectAssessmentTargetContract({
        blockId,
        definition,
        node,
      });
    } catch (error) {
      if (!(error instanceof ZodError)) throw error;
      return translateAssessmentZodError(error, nodeType, blockId);
    }
  }

  return { status: "ok" };
}

function validateDragDropAuthoredReferences(
  node: JSONContent,
  nodeType: string,
  nodeId: string,
): AssessmentAuthoredReferenceValidationResult {
  const content = Array.isArray(node.content) ? node.content : [];
  const canvas = content[3];
  if (
    !canvas ||
    content.length !== DRAG_DROP_CHILD_TYPES.length ||
    content.some((child, index) => child.type !== DRAG_DROP_CHILD_TYPES[index])
  ) {
    return invalidContract(
      nodeType,
      nodeId,
      [
        {
          path: ["content"],
          message: "Drag and Drop must contain exactly one canonical assessment shell and canvas.",
        },
      ],
      `Assessment "${nodeType}" failed contract validation.`,
    );
  }

  const attrs = readAttrs(node);
  const canvasAttrs = readAttrs(canvas);
  if (!EmbeddedNodeIdSchema.safeParse(canvasAttrs["id"]).success) {
    return invalidContract(
      nodeType,
      nodeId,
      [{ path: ["content", 3, "attrs", "id"], message: "Invalid drag_drop_canvas id." }],
      `Assessment "${nodeType}" failed contract validation.`,
    );
  }

  const settingsResult = DragDropSettingsSchema.safeParse(attrs["settings"] ?? {});
  if (!settingsResult.success) {
    return translateAssessmentZodError(settingsResult.error, nodeType, nodeId, [
      "attrs",
      "settings",
    ]);
  }

  const canvasResult = DragDropCanvasDataSchema.safeParse(canvasAttrs["data"]);
  if (!canvasResult.success) {
    return translateAssessmentZodError(canvasResult.error, nodeType, nodeId, [
      "content",
      3,
      "attrs",
      "data",
    ]);
  }

  const payloadResult = DragDropPayloadSchema.safeParse({
    canvas: canvasResult.data,
    assessment: attrs["assessment"],
  });
  if (!payloadResult.success) {
    return translateAssessmentZodError(payloadResult.error, nodeType, nodeId);
  }

  return { status: "ok" };
}

function validateRawAuthoredReferences(
  node: JSONContent,
  nodeType: string,
  nodeId: string,
): AssessmentAuthoredReferenceValidationResult {
  const rawAssessment = readAttrs(node)["assessment"];

  switch (nodeType) {
    case "matching":
    case "surface_matching_question": {
      const parsed = MatchingPrivateAssessmentSchema.safeParse(rawAssessment);
      if (!parsed.success) {
        return translateAssessmentZodError(parsed.error, nodeType, nodeId, ["attrs", "assessment"]);
      }
      const ownedItemIds = collectMatchingItemIds(node);
      for (const itemId of Object.keys(parsed.data.feedbackByItemId)) {
        if (!ownedItemIds.has(itemId)) {
          return danglingReference(
            nodeType,
            nodeId,
            ["attrs", "assessment", "feedbackByItemId", itemId],
            `Assessment "${nodeType}" (${nodeId}) contains a dangling reference: feedbackByItemId key "${itemId}" references missing matching item.`,
          );
        }
      }
      return { status: "ok" };
    }

    case "categorise":
    case "surface_categorise_question": {
      const parsed = CategorisePrivateAssessmentSchema.safeParse(rawAssessment);
      if (!parsed.success) {
        return translateAssessmentZodError(parsed.error, nodeType, nodeId, ["attrs", "assessment"]);
      }
      const ownedItemIds = collectCategoriseItemIds(node);
      for (const itemId of Object.keys(parsed.data.feedbackByItemId)) {
        if (!ownedItemIds.has(itemId)) {
          return danglingReference(
            nodeType,
            nodeId,
            ["attrs", "assessment", "feedbackByItemId", itemId],
            `Assessment "${nodeType}" (${nodeId}) contains a dangling reference: feedbackByItemId key "${itemId}" references missing categorise item.`,
          );
        }
      }
      return { status: "ok" };
    }

    case "sequencing":
    case "surface_sequencing_question": {
      const parsed = SequencingPrivateAssessmentSchema.safeParse(rawAssessment);
      if (!parsed.success) {
        return translateAssessmentZodError(parsed.error, nodeType, nodeId, ["attrs", "assessment"]);
      }
      const ownedItemIds = collectSequencingItemIds(node);
      for (const [index, itemId] of parsed.data.correctOrder.entries()) {
        if (!ownedItemIds.has(itemId)) {
          return danglingReference(
            nodeType,
            nodeId,
            ["attrs", "assessment", "correctOrder", index],
            `Assessment "${nodeType}" (${nodeId}) contains a dangling reference: correctOrder entry "${itemId}" references missing sequencing item.`,
          );
        }
      }
      for (const itemId of Object.keys(parsed.data.feedbackByItemId)) {
        if (!ownedItemIds.has(itemId)) {
          return danglingReference(
            nodeType,
            nodeId,
            ["attrs", "assessment", "feedbackByItemId", itemId],
            `Assessment "${nodeType}" (${nodeId}) contains a dangling reference: feedbackByItemId key "${itemId}" references missing sequencing item.`,
          );
        }
      }
      return { status: "ok" };
    }

    case "fill_blanks":
    case "surface_fill_blanks_question": {
      const parsed = FillBlanksPrivateAssessmentSchema.safeParse(rawAssessment);
      if (!parsed.success) {
        return translateAssessmentZodError(parsed.error, nodeType, nodeId, ["attrs", "assessment"]);
      }
      const ownedBlankIds = collectFillBlankIds(node);
      for (const blankId of Object.keys(parsed.data.blanksById)) {
        if (!ownedBlankIds.has(blankId)) {
          return danglingReference(
            nodeType,
            nodeId,
            ["attrs", "assessment", "blanksById", blankId],
            `Assessment "${nodeType}" (${nodeId}) contains a dangling reference: blanksById key "${blankId}" references missing fill_blank.`,
          );
        }
      }
      return { status: "ok" };
    }

    case "mcq":
    case "surface_multiple_choice_question": {
      const parsed = McqPrivateAssessmentSchema.safeParse(rawAssessment);
      if (!parsed.success) {
        return translateAssessmentZodError(parsed.error, nodeType, nodeId, ["attrs", "assessment"]);
      }
      const ownedChoiceIds = collectSelectableChoiceIds(node);
      if (
        parsed.data.correctOptionId !== null &&
        !ownedChoiceIds.has(parsed.data.correctOptionId)
      ) {
        return danglingReference(
          nodeType,
          nodeId,
          ["attrs", "assessment", "correctOptionId"],
          `Assessment "${nodeType}" (${nodeId}) contains a dangling reference: correctOptionId references missing option.`,
        );
      }
      for (const optionId of Object.keys(parsed.data.feedbackByOptionId)) {
        if (!ownedChoiceIds.has(optionId)) {
          return danglingReference(
            nodeType,
            nodeId,
            ["attrs", "assessment", "feedbackByOptionId", optionId],
            `Assessment "${nodeType}" (${nodeId}) contains a dangling reference: feedbackByOptionId key "${optionId}" references missing option.`,
          );
        }
      }
      return { status: "ok" };
    }

    case "multiselect":
    case "surface_multiselect_question": {
      const parsed = MultiselectPrivateAssessmentSchema.safeParse(rawAssessment);
      if (!parsed.success) {
        return translateAssessmentZodError(parsed.error, nodeType, nodeId, ["attrs", "assessment"]);
      }
      const ownedChoiceIds = collectSelectableChoiceIds(node);
      for (const [index, optionId] of parsed.data.correctOptionIds.entries()) {
        if (!ownedChoiceIds.has(optionId)) {
          return danglingReference(
            nodeType,
            nodeId,
            ["attrs", "assessment", "correctOptionIds", index],
            `Assessment "${nodeType}" (${nodeId}) contains a dangling reference: correctOptionIds entry "${optionId}" references missing option.`,
          );
        }
      }
      for (const optionId of Object.keys(parsed.data.feedbackByOptionId)) {
        if (!ownedChoiceIds.has(optionId)) {
          return danglingReference(
            nodeType,
            nodeId,
            ["attrs", "assessment", "feedbackByOptionId", optionId],
            `Assessment "${nodeType}" (${nodeId}) contains a dangling reference: feedbackByOptionId key "${optionId}" references missing option.`,
          );
        }
      }
      return { status: "ok" };
    }

    case "dropdown":
    case "surface_dropdown_question": {
      const parsed = DropdownPrivateAssessmentSchema.safeParse(rawAssessment);
      if (!parsed.success) {
        return translateAssessmentZodError(parsed.error, nodeType, nodeId, ["attrs", "assessment"]);
      }
      const ownedChoiceIds = collectDropdownChoiceIds(node);
      if (
        parsed.data.correctOptionId !== null &&
        !ownedChoiceIds.has(parsed.data.correctOptionId)
      ) {
        return danglingReference(
          nodeType,
          nodeId,
          ["attrs", "assessment", "correctOptionId"],
          `Assessment "${nodeType}" (${nodeId}) contains a dangling reference: correctOptionId references missing option.`,
        );
      }
      for (const optionId of Object.keys(parsed.data.feedbackByOptionId)) {
        if (!ownedChoiceIds.has(optionId)) {
          return danglingReference(
            nodeType,
            nodeId,
            ["attrs", "assessment", "feedbackByOptionId", optionId],
            `Assessment "${nodeType}" (${nodeId}) contains a dangling reference: feedbackByOptionId key "${optionId}" references missing option.`,
          );
        }
      }
      return { status: "ok" };
    }

    case "image_hotspot":
    case "surface_image_hotspot_question": {
      const canvases = collectImageHotspotCanvases(node);
      const [canvas] = canvases;
      if (canvases.length !== 1 || !canvas) {
        return invalidContract(
          nodeType,
          nodeId,
          [
            {
              path: ["content"],
              message: "Image hotspot must contain exactly one image_hotspot_canvas.",
            },
          ],
          `Assessment "${nodeType}" failed contract validation.`,
        );
      }
      const rawCanvasData = readAttrs(canvas)["data"];
      if (!isPlainRecord(rawCanvasData) || !Array.isArray(rawCanvasData["hotspots"])) {
        return invalidContract(
          nodeType,
          nodeId,
          [
            {
              path: ["content", "image_hotspot_canvas", "attrs", "data"],
              message: "Image hotspot canvas must provide valid data.hotspots.",
            },
          ],
          `Assessment "${nodeType}" failed contract validation.`,
        );
      }
      const parsed = ImageHotspotPayloadSchema.safeParse({
        canvas: rawCanvasData,
        assessment: rawAssessment,
      });
      if (!parsed.success) {
        return translateAssessmentZodError(parsed.error, nodeType, nodeId);
      }
      return { status: "ok" };
    }

    default:
      return { status: "ok" };
  }
}

function translateAssessmentZodError(
  error: ZodError,
  nodeType: string,
  nodeId: string,
  pathPrefix: readonly (string | number)[] = [],
): AssessmentAuthoredReferenceValidationResult {
  const danglingIssue = error.issues.find((issue) =>
    DANGLING_REFERENCE_PATTERN.test(issue.message),
  );
  if (danglingIssue) {
    const normalizedPath =
      pathPrefix.length > 0
        ? [...pathPrefix, ...danglingIssue.path]
        : danglingIssue.path[0] === "assessment"
          ? ["attrs", ...danglingIssue.path]
          : [...danglingIssue.path];
    return danglingReference(
      nodeType,
      nodeId,
      normalizedPath,
      `Assessment "${nodeType}" (${nodeId}) contains a dangling reference: ${danglingIssue.message}.`,
    );
  }

  return invalidContract(
    nodeType,
    nodeId,
    error.issues.map((issue) =>
      Object.freeze({
        path: Object.freeze(
          pathPrefix.length > 0
            ? [...pathPrefix, ...issue.path]
            : issue.path[0] === "assessment"
              ? ["attrs", ...issue.path]
              : [...issue.path],
        ),
        message: issue.message,
      }),
    ),
    `Assessment "${nodeType}" failed contract validation.`,
  );
}

function danglingReference(
  nodeType: string,
  nodeId: string,
  referencePath: readonly (string | number)[],
  message: string,
): AssessmentAuthoredReferenceValidationResult {
  return Object.freeze({
    status: "dangling-reference" as const,
    nodeType,
    nodeId,
    referencePath: Object.freeze([...referencePath]),
    message,
  });
}

function invalidContract(
  nodeType: string,
  nodeId: string,
  issues: readonly { readonly path: readonly (string | number)[]; readonly message: string }[],
  message: string,
): AssessmentAuthoredReferenceValidationResult {
  return Object.freeze({
    status: "invalid-contract" as const,
    nodeType,
    nodeId,
    issues: Object.freeze(issues),
    message,
  });
}

function collectMatchingItemIds(node: JSONContent): ReadonlySet<string> {
  const ids = new Set<string>();
  const group = childByType(node, "matching_pairs_group");
  if (!group) return ids;
  for (const pair of childrenOfType(group, "matching_pair")) {
    const item = childByType(pair, "matching_item");
    const id = item ? readAttrs(item)["id"] : undefined;
    if (typeof id === "string" && id.length > 0) ids.add(id);
  }
  return ids;
}

function collectCategoriseItemIds(node: JSONContent): ReadonlySet<string> {
  const ids = new Set<string>();
  const content = childByType(node, "categorise_content");
  if (!content) return ids;
  const binsGroup = childByType(content, "categorise_bins_group");
  if (binsGroup) {
    for (const bin of childrenOfType(binsGroup, "categorise_bin")) {
      const itemsGroup = childByType(bin, "categorise_items_group");
      if (!itemsGroup) continue;
      for (const item of childrenOfType(itemsGroup, "categorise_item")) {
        const id = readAttrs(item)["id"];
        if (typeof id === "string" && id.length > 0) ids.add(id);
      }
    }
  }
  const learnerItemsGroup = childByType(content, "categorise_items_group");
  if (learnerItemsGroup) {
    for (const item of childrenOfType(learnerItemsGroup, "categorise_item")) {
      const id = readAttrs(item)["id"];
      if (typeof id === "string" && id.length > 0) ids.add(id);
    }
  }
  return ids;
}

function collectSequencingItemIds(node: JSONContent): ReadonlySet<string> {
  const ids = new Set<string>();
  const group = childByType(node, "sequencing_items_group");
  if (!group) return ids;
  for (const item of childrenOfType(group, "sequencing_item")) {
    const id = readAttrs(item)["id"];
    if (typeof id === "string" && id.length > 0) ids.add(id);
  }
  return ids;
}

function collectFillBlankIds(node: JSONContent): ReadonlySet<string> {
  const ids = new Set<string>();
  walkDescendants(node, (child) => {
    if (child.type !== "fill_blank") return;
    const id = readAttrs(child)["id"];
    if (typeof id === "string" && id.length > 0) ids.add(id);
  });
  return ids;
}

function collectSelectableChoiceIds(node: JSONContent): ReadonlySet<string> {
  const ids = new Set<string>();
  const group = childByType(node, "assessment_choices_group");
  if (!group) return ids;
  for (const choice of childrenOfType(group, "selectable_choice")) {
    const id = readAttrs(choice)["id"];
    if (typeof id === "string" && id.length > 0) ids.add(id);
  }
  return ids;
}

function collectDropdownChoiceIds(node: JSONContent): ReadonlySet<string> {
  const ids = new Set<string>();
  const group = childByType(node, "dropdown_choices_group");
  if (!group) return ids;
  for (const choice of childrenOfType(group, "dropdown_choice")) {
    const id = readAttrs(choice)["id"];
    if (typeof id === "string" && id.length > 0) ids.add(id);
  }
  return ids;
}

function collectImageHotspotCanvases(node: JSONContent): JSONContent[] {
  const canvases: JSONContent[] = [];
  walkDescendants(node, (child) => {
    if (child.type === "image_hotspot_canvas") canvases.push(child);
  });
  return canvases;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Projects and validates one mounted assessment Block against the same
 * canonical contract used by publication. This includes private-answer to
 * child-owner reference integrity enforced by AssessmentTargetContractSchema.
 */
export function projectAssessmentTargetContract(input: {
  readonly blockId: string;
  readonly definition: BlockDefinition;
  readonly node: JSONContent;
}): AssessmentTargetContract {
  const { blockId, definition, node } = input;
  const projection = requireAssessmentProjection(definition);
  const settingsSchema = requireAssessmentSettingsSchema(definition);
  const parsedSettings = settingsSchema.safeParse(readAttrs(node)["settings"]);
  const settings: unknown = parsedSettings.success ? parsedSettings.data : settingsSchema.parse({});
  if (!isPlainRecord(settings)) {
    throw new TypeError(`Assessment block "${definition.nodeType}" settings must be an object.`);
  }

  return AssessmentTargetContractSchema.parse({
    schemaVersion: SCAFFOLD_ASSESSMENT_CONTRACT_VERSION,
    targetId: blockId,
    blockType: definition.nodeType,
    blockId,
    interaction: projection.projectInteraction(node, settings),
    assessment: projection.projectAssessment(node),
    settings: {
      feedbackMode: settings["feedbackMode"],
      isGraded: settings["isGraded"],
      showAnswer: settings["showAnswer"],
      points: settings["points"],
      maxAttempts: settings["maxAttempts"],
      ...projection.projectSettings?.(settings),
    },
  });
}

export function requireAssessmentProjection(
  definition: BlockDefinition,
): AssessmentCapabilityProjectionDefinition {
  const projection = definition.capabilities?.assessment?.projection;
  if (!projection) {
    throw new Error(
      `Assessment block "${definition.nodeType}" (${definition.nodeType}) is missing capabilities.assessment.projection.`,
    );
  }
  if (!projection.projectLearnerNode) {
    throw new Error(
      `Assessment block "${definition.nodeType}" (${definition.nodeType}) is missing capabilities.assessment.projection.projectLearnerNode.`,
    );
  }
  return projection;
}

function requireAssessmentSettingsSchema(definition: BlockDefinition) {
  const settingsSchema = getBlockAttrSchema(definition, "settings");
  if (!settingsSchema) {
    throw new Error(
      `Assessment block "${definition.nodeType}" (${definition.nodeType}) is missing settings attr schema.`,
    );
  }
  return settingsSchema;
}
