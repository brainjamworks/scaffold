import {
  PortableSceneMediaSourceV1Schema,
  PortableSceneV1Schema,
  SCAFFOLD_PORTABLE_SCENE_SCHEMA_VERSION,
  validatePortableScene,
  type EmbeddedDataId,
  type EmbeddedNodeId,
  type PortableSceneImageMediaObjectV1,
  type PortableSceneMediaSourceV1,
  type PortableSceneRichBlockNodeV1,
  type PortableSceneRichDocumentV1,
  type PortableSceneRichInlineNodeV1,
  type PortableSceneV1,
  type PortableSceneValidationResult,
} from "@scaffold/contracts";
import { z } from "zod";

import { createEmbeddedDataId, createEmbeddedNodeId } from "@/document/model/identity/stable-ids";

export const CREATIVE_SCENE_PACK_ID = "creative-scene";
export const CREATIVE_SCENE_NODE = "creative_scene";
export const CREATIVE_SCENE_INSERT_ID = "creative-scene";

export const CreativeSceneSettingsDraftSchema = z
  .object({
    accessibleName: z.string().trim().min(1, "Scene title is required."),
    accessibleDescription: z.string().trim().min(1, "Accessible description is required."),
  })
  .strict();

export type CreativeSceneSettingsDraft = z.infer<typeof CreativeSceneSettingsDraftSchema>;

export function createStarterCreativeScene(): PortableSceneV1 {
  const sceneId = createEmbeddedDataId();

  const introContentNodeId = createEmbeddedNodeId();
  const pointOneContentNodeId = createEmbeddedNodeId();
  const pointTwoContentNodeId = createEmbeddedNodeId();

  const pointOneVisitedId = createEmbeddedDataId();
  const pointTwoVisitedId = createEmbeddedDataId();

  const introBannerId = createEmbeddedDataId();
  const connectorPathId = createEmbeddedDataId();
  const pinOneId = createEmbeddedDataId();
  const pinTwoId = createEmbeddedDataId();
  const cardOneId = createEmbeddedDataId();
  const cardTwoId = createEmbeddedDataId();

  const triggerPinOneId = createEmbeddedDataId();
  const triggerPinTwoId = createEmbeddedDataId();

  const starter: PortableSceneV1 = {
    schemaVersion: SCAFFOLD_PORTABLE_SCENE_SCHEMA_VERSION,
    id: sceneId,
    accessibleName: "Interactive Scene",
    accessibleDescription: "Explore each interactive point to reveal its note.",
    stage: { width: 960, height: 540 },
    contentNodes: [
      {
        id: introContentNodeId,
        document: {
          type: "doc",
          content: [
            {
              type: "heading",
              attrs: { level: 3 },
              content: [{ type: "text", text: "Explore the Scene" }],
            },
            {
              type: "paragraph",
              content: [
                {
                  type: "text",
                  text: "Select each numbered pin to inspect its details.",
                },
              ],
            },
          ],
        },
      },
      {
        id: pointOneContentNodeId,
        document: {
          type: "doc",
          content: [
            {
              type: "heading",
              attrs: { level: 3 },
              content: [{ type: "text", text: "Point 1" }],
            },
            {
              type: "paragraph",
              content: [
                {
                  type: "text",
                  text: "First interactive detail revealed when pin 1 is activated.",
                },
              ],
            },
          ],
        },
      },
      {
        id: pointTwoContentNodeId,
        document: {
          type: "doc",
          content: [
            {
              type: "heading",
              attrs: { level: 3 },
              content: [{ type: "text", text: "Point 2" }],
            },
            {
              type: "paragraph",
              content: [
                {
                  type: "text",
                  text: "Second interactive detail revealed when pin 2 is activated.",
                },
              ],
            },
          ],
        },
      },
    ],
    stateVariables: [
      {
        kind: "boolean",
        id: pointOneVisitedId,
        label: "Point 1 inspected",
        initialValue: false,
      },
      {
        kind: "boolean",
        id: pointTwoVisitedId,
        label: "Point 2 inspected",
        initialValue: false,
      },
    ],
    objects: [
      {
        kind: "content",
        id: introBannerId,
        accessibleName: "Scene overview",
        contentNodeId: introContentNodeId,
        bounds: { x: 40, y: 28, width: 880, height: 108 },
        presentation: "banner",
        tone: "neutral",
        initialVisibility: "visible",
      },
      {
        kind: "path",
        id: connectorPathId,
        commands: [
          { kind: "move-to", x: 292, y: 244 },
          { kind: "line-to", x: 668, y: 244 },
        ],
        stroke: {
          tone: "accent",
          width: 3,
          style: "dashed",
          lineCap: "round",
          markerStart: "dot",
          markerEnd: "arrow",
        },
        decorative: true,
        initialVisibility: "visible",
      },
      {
        kind: "hotspot",
        id: pinOneId,
        accessibleName: "Inspect Point 1",
        accessibleHint: "Reveals the first detail card.",
        geometry: { kind: "ellipse", cx: 260, cy: 244, rx: 28, ry: 28 },
        visualStyle: "pin",
        tone: "accent",
        badgeText: "1",
        initialVisibility: "visible",
      },
      {
        kind: "hotspot",
        id: pinTwoId,
        accessibleName: "Inspect Point 2",
        accessibleHint: "Reveals the second detail card.",
        geometry: { kind: "ellipse", cx: 700, cy: 244, rx: 28, ry: 28 },
        visualStyle: "pin",
        tone: "info",
        badgeText: "2",
        initialVisibility: "visible",
      },
      {
        kind: "content",
        id: cardOneId,
        accessibleName: "Point 1 details",
        contentNodeId: pointOneContentNodeId,
        bounds: { x: 60, y: 332, width: 390, height: 164 },
        presentation: "card",
        tone: "accent",
        initialVisibility: "hidden",
      },
      {
        kind: "content",
        id: cardTwoId,
        accessibleName: "Point 2 details",
        contentNodeId: pointTwoContentNodeId,
        bounds: { x: 510, y: 332, width: 390, height: 164 },
        presentation: "card",
        tone: "info",
        initialVisibility: "hidden",
      },
    ],
    readingOrder: [introBannerId, pinOneId, cardOneId, pinTwoId, cardTwoId],
    triggers: [
      {
        id: triggerPinOneId,
        when: { kind: "activate", sourceObjectId: pinOneId },
        conditions: [],
        actions: [
          { kind: "set-state", variableId: pointOneVisitedId, value: true },
          { kind: "set-visibility", targetObjectId: cardOneId, visibility: "visible" },
          { kind: "emphasize", targetObjectId: cardOneId, effect: "outline" },
          { kind: "focus", targetObjectId: cardOneId },
          { kind: "announce", message: "Point 1 details revealed.", politeness: "polite" },
        ],
      },
      {
        id: triggerPinTwoId,
        when: { kind: "activate", sourceObjectId: pinTwoId },
        conditions: [],
        actions: [
          { kind: "set-state", variableId: pointTwoVisitedId, value: true },
          { kind: "set-visibility", targetObjectId: cardTwoId, visibility: "visible" },
          { kind: "emphasize", targetObjectId: cardTwoId, effect: "outline" },
          { kind: "focus", targetObjectId: cardTwoId },
          { kind: "announce", message: "Point 2 details revealed.", politeness: "polite" },
        ],
      },
    ],
    completion: {
      rule: {
        kind: "all-of",
        rules: [
          { kind: "state-equals", variableId: pointOneVisitedId, value: true },
          { kind: "state-equals", variableId: pointTwoVisitedId, value: true },
        ],
      },
      announcement: "All points in the scene have been explored.",
    },
  };

  return PortableSceneV1Schema.parse(starter);
}

export function createStarterCreativeSceneNodeJson() {
  return {
    type: CREATIVE_SCENE_NODE,
    attrs: {
      id: createEmbeddedNodeId(),
      data: createStarterCreativeScene(),
    },
  };
}

export function createDefaultCreativeSceneSettingsDraft(): CreativeSceneSettingsDraft {
  return {
    accessibleName: "Interactive Scene",
    accessibleDescription: "Explore each interactive point to reveal its note.",
  };
}

export function creativeSceneToSettingsDraft(raw: unknown): unknown {
  const parsed = validatePortableScene(raw);
  if (!parsed.ok) return raw;
  return {
    accessibleName: parsed.value.accessibleName,
    accessibleDescription: parsed.value.accessibleDescription,
  };
}

export function updateCreativeSceneMetadata(
  scene: PortableSceneV1,
  patch: {
    readonly accessibleName?: string | undefined;
    readonly accessibleDescription?: string | undefined;
  },
): PortableSceneValidationResult<PortableSceneV1> {
  return validatePortableScene({
    ...scene,
    ...(patch.accessibleName !== undefined ? { accessibleName: patch.accessibleName } : {}),
    ...(patch.accessibleDescription !== undefined
      ? { accessibleDescription: patch.accessibleDescription }
      : {}),
  });
}

export function updateCreativeSceneObjectLabel(
  scene: PortableSceneV1,
  objectId: EmbeddedDataId,
  patch: {
    readonly accessibleName?: string | undefined;
    readonly badgeText?: string | undefined;
    readonly alt?: string | undefined;
  },
): PortableSceneValidationResult<PortableSceneV1> {
  let matched = false;
  const nextObjects = scene.objects.map((object) => {
    if (object.id !== objectId) return object;
    matched = true;

    if (object.kind === "hotspot") {
      const nextBadge =
        patch.badgeText === undefined ? object.badgeText : patch.badgeText.trim() || undefined;
      const { badgeText: _removed, ...rest } = object;
      return {
        ...rest,
        ...(patch.accessibleName !== undefined ? { accessibleName: patch.accessibleName } : {}),
        ...(nextBadge !== undefined ? { badgeText: nextBadge } : {}),
      };
    }

    if (object.kind === "media" && object.mediaType === "image") {
      return {
        ...object,
        ...(patch.accessibleName !== undefined ? { accessibleName: patch.accessibleName } : {}),
        ...(patch.alt !== undefined ? { alt: patch.alt } : {}),
      };
    }

    if (object.kind === "content") {
      return {
        ...object,
        ...(patch.accessibleName !== undefined ? { accessibleName: patch.accessibleName } : {}),
      };
    }

    return {
      ...object,
      ...(patch.accessibleName !== undefined ? { accessibleName: patch.accessibleName } : {}),
    };
  });

  if (!matched) {
    return {
      ok: false,
      diagnostics: [
        {
          code: "orphan-target",
          path: ["objects"],
          targetKind: "object",
          targetId: objectId,
          referencedBy: "creative-scene-label-edit",
        },
      ],
    };
  }

  return validatePortableScene({
    ...scene,
    objects: nextObjects,
  });
}

export type CreativeSceneRichContentFeature =
  | "inline-formatting"
  | "links"
  | "line-breaks"
  | "lists"
  | "blockquotes"
  | "multiple-blocks"
  | "additional-headings";

export type CreativeSceneContentHeadingEditability =
  | {
      readonly editable: true;
      readonly present: boolean;
      readonly level: 1 | 2 | 3 | 4 | 5 | 6 | null;
      readonly text: string;
    }
  | {
      readonly editable: false;
      readonly present: true;
      readonly level: 1 | 2 | 3 | 4 | 5 | 6;
      readonly text: string;
      readonly reason: "formatted-heading";
    };

export type CreativeSceneContentBodyEditability =
  | {
      readonly editable: true;
      readonly present: boolean;
      readonly text: string;
    }
  | {
      readonly editable: false;
      readonly present: true;
      readonly text: string;
      readonly features: readonly CreativeSceneRichContentFeature[];
    };

export interface CreativeSceneContentInspection {
  readonly heading: CreativeSceneContentHeadingEditability;
  readonly body: CreativeSceneContentBodyEditability;
}

function isPlainInlineNodes(nodes: readonly PortableSceneRichInlineNodeV1[] | undefined): boolean {
  if (!nodes || nodes.length === 0) return true;
  return nodes.every((node) => node.type === "text" && (!node.marks || node.marks.length === 0));
}

function collectRichContentFeatures(
  blocks: readonly PortableSceneRichBlockNodeV1[],
): CreativeSceneRichContentFeature[] {
  const features = new Set<CreativeSceneRichContentFeature>();
  if (blocks.length > 1) {
    features.add("multiple-blocks");
  }

  const stack: PortableSceneRichBlockNodeV1[] = [...blocks];
  for (let block = stack.pop(); block !== undefined; block = stack.pop()) {
    switch (block.type) {
      case "heading":
        features.add("additional-headings");
        inspectInlineFeatures(block.content, features);
        break;
      case "paragraph":
        inspectInlineFeatures(block.content, features);
        break;
      case "bulletList":
      case "orderedList":
        features.add("lists");
        for (const item of block.content) {
          for (const child of item.content) {
            stack.push(child);
          }
        }
        break;
      case "blockquote":
        features.add("blockquotes");
        for (const child of block.content) {
          stack.push(child);
        }
        break;
    }
  }

  return [...features];
}

function inspectInlineFeatures(
  nodes: readonly PortableSceneRichInlineNodeV1[] | undefined,
  features: Set<CreativeSceneRichContentFeature>,
): void {
  if (!nodes) return;
  for (const node of nodes) {
    if (node.type === "hardBreak") {
      features.add("line-breaks");
      continue;
    }
    if (!node.marks) continue;
    for (const mark of node.marks) {
      if (mark.type === "link") {
        features.add("links");
      } else {
        features.add("inline-formatting");
      }
    }
  }
}

export function inspectCreativeSceneContentDocument(
  document: PortableSceneRichDocumentV1,
): CreativeSceneContentInspection {
  const firstBlock = document.content[0];
  const hasLeadingHeading = firstBlock?.type === "heading";

  let heading: CreativeSceneContentHeadingEditability;
  if (hasLeadingHeading) {
    const headingText = collectInlineText(firstBlock.content);
    heading = isPlainInlineNodes(firstBlock.content)
      ? {
          editable: true,
          present: true,
          level: firstBlock.attrs.level,
          text: headingText,
        }
      : {
          editable: false,
          present: true,
          level: firstBlock.attrs.level,
          text: headingText,
          reason: "formatted-heading",
        };
  } else {
    heading = {
      editable: true,
      present: false,
      level: null,
      text: "",
    };
  }

  const bodyBlocks = hasLeadingHeading ? document.content.slice(1) : document.content;
  const firstBodyBlock = bodyBlocks[0];
  let body: CreativeSceneContentBodyEditability;
  if (bodyBlocks.length === 0) {
    body = { editable: true, present: false, text: "" };
  } else if (
    bodyBlocks.length === 1 &&
    firstBodyBlock?.type === "paragraph" &&
    isPlainInlineNodes(firstBodyBlock.content)
  ) {
    body = {
      editable: true,
      present: true,
      text: collectInlineText(firstBodyBlock.content),
    };
  } else {
    body = {
      editable: false,
      present: true,
      text: bodyBlocks.map(collectBlockText).filter(Boolean).join("\n"),
      features: collectRichContentFeatures(bodyBlocks),
    };
  }

  return { heading, body };
}

export function extractCreativeSceneContentText(document: PortableSceneRichDocumentV1): {
  readonly heading: string;
  readonly body: string;
} {
  const inspection = inspectCreativeSceneContentDocument(document);
  return {
    heading: inspection.heading.text,
    body: inspection.body.text,
  };
}

function collectInlineText(
  nodes: ReadonlyArray<{ readonly type: string; readonly text?: string | undefined }> | undefined,
): string {
  if (!nodes) return "";
  return nodes.map((node) => (node.type === "text" ? (node.text ?? "") : "\n")).join("");
}

function collectBlockText(block: PortableSceneRichBlockNodeV1): string {
  switch (block.type) {
    case "paragraph":
      return collectInlineText(block.content);
    case "heading":
      return collectInlineText(block.content);
    case "bulletList":
    case "orderedList":
      return block.content
        .map((item) => item.content.map(collectBlockText).filter(Boolean).join(" "))
        .filter(Boolean)
        .join("\n");
    case "blockquote":
      return block.content.map(collectBlockText).filter(Boolean).join("\n");
  }
}

export function updateCreativeSceneContentText(
  scene: PortableSceneV1,
  contentNodeId: EmbeddedNodeId,
  input: {
    readonly heading?: string | undefined;
    readonly body?: string | undefined;
  },
): PortableSceneValidationResult<PortableSceneV1> {
  const nodeIndex = scene.contentNodes.findIndex((node) => node.id === contentNodeId);
  const existingNode = scene.contentNodes[nodeIndex];
  if (!existingNode) {
    return {
      ok: false,
      diagnostics: [
        {
          code: "orphan-target",
          path: ["contentNodes"],
          targetKind: "content-node",
          targetId: contentNodeId,
          referencedBy: "creative-scene-content-edit",
        },
      ],
    };
  }

  const inspection = inspectCreativeSceneContentDocument(existingNode.document);

  const headingProvided = input.heading !== undefined;
  const trimmedHeading = headingProvided ? input.heading.trim() : undefined;
  const headingChanged = headingProvided && trimmedHeading !== inspection.heading.text.trim();

  if (headingChanged && !inspection.heading.editable) {
    return {
      ok: false,
      diagnostics: [
        {
          code: "invalid-value",
          path: ["contentNodes", nodeIndex, "document", "content", 0],
          expected: "plain leading heading",
          detail:
            "Cannot overwrite a formatted leading heading with plain text without losing inline formatting.",
        },
      ],
    };
  }

  const bodyProvided = input.body !== undefined;
  const trimmedBody = bodyProvided ? input.body.trim() : undefined;
  const bodyChanged = bodyProvided && trimmedBody !== inspection.body.text.trim();

  if (bodyChanged && !inspection.body.editable) {
    return {
      ok: false,
      diagnostics: [
        {
          code: "invalid-value",
          path: ["contentNodes", nodeIndex, "document", "content"],
          expected: "single plain paragraph body",
          detail:
            "Cannot overwrite rich content blocks with plain text without losing formatting or structure.",
        },
      ],
    };
  }

  const existingHeadingBlock =
    existingNode.document.content[0]?.type === "heading" ? existingNode.document.content[0] : null;
  const existingBodyBlocks = existingHeadingBlock
    ? existingNode.document.content.slice(1)
    : existingNode.document.content;

  const nextHeadingBlocks: PortableSceneRichBlockNodeV1[] = !headingChanged
    ? existingHeadingBlock
      ? [existingHeadingBlock]
      : []
    : trimmedHeading
      ? [
          {
            type: "heading",
            attrs: {
              level: existingHeadingBlock ? existingHeadingBlock.attrs.level : 3,
            },
            content: [{ type: "text", text: trimmedHeading }],
          },
        ]
      : [];

  const nextBodyBlocks: PortableSceneRichBlockNodeV1[] = !bodyChanged
    ? [...existingBodyBlocks]
    : trimmedBody
      ? [
          {
            type: "paragraph",
            content: [{ type: "text", text: trimmedBody }],
          },
        ]
      : [];

  const nextBlocks = [...nextHeadingBlocks, ...nextBodyBlocks];
  const nextContentNodes = scene.contentNodes.map((node, index) =>
    index === nodeIndex
      ? {
          ...node,
          document: {
            type: "doc" as const,
            content: nextBlocks,
          },
        }
      : node,
  );

  return validatePortableScene({
    ...scene,
    contentNodes: nextContentNodes,
  });
}

export function findCreativeSceneStageImage(
  scene: PortableSceneV1,
): PortableSceneImageMediaObjectV1 | null {
  for (const object of scene.objects) {
    if (object.kind === "media" && object.mediaType === "image") {
      return object;
    }
  }
  return null;
}

export function setCreativeSceneStageImage(
  scene: PortableSceneV1,
  input: {
    readonly source: PortableSceneMediaSourceV1;
    readonly alt: string;
    readonly accessibleName?: string | undefined;
    readonly fit?: "contain" | "cover" | undefined;
    readonly targetImageId?: EmbeddedDataId | undefined;
  },
): PortableSceneValidationResult<PortableSceneV1> {
  const parsedSource = PortableSceneMediaSourceV1Schema.safeParse(input.source);
  if (!parsedSource.success) {
    return {
      ok: false,
      diagnostics: [
        {
          code: "invalid-value",
          path: ["objects", 0, "source"],
          expected: "validated managed or external media source",
          detail: parsedSource.error.issues[0]?.message ?? "Invalid media source.",
        },
      ],
    };
  }

  let existing: PortableSceneImageMediaObjectV1 | null = null;
  if (input.targetImageId !== undefined) {
    const matched = scene.objects.find(
      (object): object is PortableSceneImageMediaObjectV1 =>
        object.id === input.targetImageId &&
        object.kind === "media" &&
        object.mediaType === "image",
    );
    if (!matched) {
      return {
        ok: false,
        diagnostics: [
          {
            code: "orphan-target",
            path: ["objects"],
            targetKind: "object",
            targetId: input.targetImageId,
            referencedBy: "creative-scene-image-replace",
          },
        ],
      };
    }
    existing = matched;
  } else {
    existing = findCreativeSceneStageImage(scene);
  }
  const alt = input.alt;
  const accessibleName = input.accessibleName ?? existing?.accessibleName ?? alt;

  if (existing) {
    const nextObjects = scene.objects.map((object) =>
      object.id === existing.id && object.kind === "media" && object.mediaType === "image"
        ? {
            ...object,
            source: parsedSource.data,
            fit: input.fit ?? object.fit,
            decorative: false as const,
            accessibleName,
            alt,
          }
        : object,
    );
    const nextReadingOrder = scene.readingOrder.includes(existing.id)
      ? scene.readingOrder
      : [existing.id, ...scene.readingOrder];
    return validatePortableScene({
      ...scene,
      objects: nextObjects,
      readingOrder: nextReadingOrder,
    });
  }

  const imageId = createEmbeddedDataId();
  const imageObject: PortableSceneImageMediaObjectV1 = {
    kind: "media",
    mediaType: "image",
    id: imageId,
    source: parsedSource.data,
    bounds: { x: 0, y: 0, width: scene.stage.width, height: scene.stage.height },
    fit: input.fit ?? "contain",
    decorative: false,
    accessibleName,
    alt,
    initialVisibility: "visible",
  };

  return validatePortableScene({
    ...scene,
    objects: [imageObject, ...scene.objects],
    readingOrder: [imageId, ...scene.readingOrder],
  });
}

export function removeCreativeSceneStageImage(
  scene: PortableSceneV1,
  imageObjectId: EmbeddedDataId,
): PortableSceneValidationResult<PortableSceneV1> {
  const exists = scene.objects.some((object) => object.id === imageObjectId);
  if (!exists) {
    return {
      ok: false,
      diagnostics: [
        {
          code: "orphan-target",
          path: ["objects"],
          targetKind: "object",
          targetId: imageObjectId,
          referencedBy: "creative-scene-image-remove",
        },
      ],
    };
  }
  const nextObjects = scene.objects
    .filter((object) => object.id !== imageObjectId)
    .map((object) =>
      object.kind === "group"
        ? {
            ...object,
            childIds: object.childIds.filter((childId) => childId !== imageObjectId),
          }
        : object,
    );
  const nextReadingOrder = scene.readingOrder.filter((id) => id !== imageObjectId);

  return validatePortableScene({
    ...scene,
    objects: nextObjects,
    readingOrder: nextReadingOrder,
  });
}
