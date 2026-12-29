import { z } from "zod";

import { EmbeddedDataIdSchema, EmbeddedNodeIdSchema, type EmbeddedDataId } from "./embedded-id";
import { ExternalHttpUrlSchema } from "./http-url";
import { ExternalMediaSourceSchema, ManagedMediaSourceSchema } from "./media";

export const SCAFFOLD_PORTABLE_SCENE_SCHEMA_VERSION = 1 as const;
export const SCAFFOLD_PORTABLE_SCENE_LEARNER_STATE_VERSION = 1 as const;

export const PORTABLE_SCENE_MIN_STAGE_SIZE = 1;
export const PORTABLE_SCENE_MAX_STAGE_SIZE = 10_000;
export const PORTABLE_SCENE_MIN_STROKE_WIDTH = 0.5;
export const PORTABLE_SCENE_MAX_STROKE_WIDTH = 64;
export const PORTABLE_SCENE_MAX_OBJECTS = 500;
export const PORTABLE_SCENE_MAX_PATH_COMMANDS = 256;
export const PORTABLE_SCENE_MAX_POLYGON_POINTS = 128;
export const PORTABLE_SCENE_MAX_TRIGGERS = 256;
export const PORTABLE_SCENE_MAX_ACTIONS_PER_TRIGGER = 32;
export const PORTABLE_SCENE_MAX_COMPLETION_DEPTH = 8;
export const PORTABLE_SCENE_MAX_CONTENT_DEPTH = 16;
export const PORTABLE_SCENE_MAX_COUNTER_DELTA = 100;
export const PORTABLE_SCENE_MAX_BADGE_TEXT_LENGTH = 16;
export const PORTABLE_SCENE_MAX_MOTION_TRACKS = 256;
export const PORTABLE_SCENE_MAX_MOTION_KEYFRAMES = 64;
export const PORTABLE_SCENE_MAX_MOTION_SCALE = 10;

export const PORTABLE_SCENE_MOTION_PROPERTIES = ["position", "scale", "opacity"] as const;
export const PortableSceneMotionPropertyV1Schema = z.enum(PORTABLE_SCENE_MOTION_PROPERTIES);
export type PortableSceneMotionProperty = z.infer<typeof PortableSceneMotionPropertyV1Schema>;

export const PORTABLE_SCENE_MOTION_EASINGS = [
  "linear",
  "ease-in",
  "ease-out",
  "ease-in-out",
] as const;
export const PortableSceneMotionEasingV1Schema = z.enum(PORTABLE_SCENE_MOTION_EASINGS);
export type PortableSceneMotionEasing = z.infer<typeof PortableSceneMotionEasingV1Schema>;

export const PORTABLE_SCENE_TONES = [
  "neutral",
  "accent",
  "info",
  "success",
  "warning",
  "danger",
] as const;
export const PortableSceneToneV1Schema = z.enum(PORTABLE_SCENE_TONES);
export type PortableSceneToneV1 = z.infer<typeof PortableSceneToneV1Schema>;

export const PORTABLE_SCENE_VISIBILITIES = ["visible", "hidden"] as const;
export const PortableSceneVisibilityV1Schema = z.enum(PORTABLE_SCENE_VISIBILITIES);
export type PortableSceneVisibilityV1 = z.infer<typeof PortableSceneVisibilityV1Schema>;

export const PORTABLE_SCENE_OBJECT_KINDS = [
  "group",
  "media",
  "path",
  "hotspot",
  "content",
] as const;
export type PortableSceneObjectKind = (typeof PORTABLE_SCENE_OBJECT_KINDS)[number];

export const PORTABLE_SCENE_PATH_COMMAND_KINDS = [
  "move-to",
  "line-to",
  "quadratic-to",
  "cubic-to",
  "close",
] as const;
export type PortableScenePathCommandKind = (typeof PORTABLE_SCENE_PATH_COMMAND_KINDS)[number];

export const PORTABLE_SCENE_TRIGGER_EVENT_KINDS = ["activate", "inspect", "focus"] as const;
export type PortableSceneTriggerEventKind = (typeof PORTABLE_SCENE_TRIGGER_EVENT_KINDS)[number];

export const PORTABLE_SCENE_CONDITION_KINDS = [
  "state-equals",
  "state-not-equals",
  "state-at-least",
  "state-at-most",
] as const;
export type PortableSceneConditionKind = (typeof PORTABLE_SCENE_CONDITION_KINDS)[number];

export const PORTABLE_SCENE_ACTION_KINDS = [
  "set-visibility",
  "toggle-visibility",
  "emphasize",
  "focus",
  "set-state",
  "toggle-boolean",
  "increment-counter",
  "announce",
] as const;
export type PortableSceneActionKind = (typeof PORTABLE_SCENE_ACTION_KINDS)[number];

export const PORTABLE_SCENE_COMPLETION_RULE_KINDS = [
  "none",
  "state-equals",
  "state-at-least",
  "object-visible",
  "all-of",
  "any-of",
  "at-least-count",
] as const;
export type PortableSceneCompletionRuleKind = (typeof PORTABLE_SCENE_COMPLETION_RULE_KINDS)[number];

export const PORTABLE_SCENE_STATE_VARIABLE_KINDS = ["boolean", "integer", "enum"] as const;
export type PortableSceneStateVariableKind = (typeof PORTABLE_SCENE_STATE_VARIABLE_KINDS)[number];

export const PORTABLE_SCENE_CONTENT_BLOCK_NODE_TYPES = [
  "paragraph",
  "heading",
  "bulletList",
  "orderedList",
  "blockquote",
] as const;

export const PORTABLE_SCENE_CONTENT_INLINE_NODE_TYPES = ["text", "hardBreak"] as const;

export const PORTABLE_SCENE_CONTENT_MARK_TYPES = [
  "bold",
  "italic",
  "underline",
  "code",
  "link",
] as const;

const EMBEDDED_DATA_RECORD_KEY_SCHEMA = EmbeddedDataIdSchema.unwrap().unwrap();

const normalizeZero = (value: number): number => (value === 0 ? 0 : value);

const StageCoordSchema = z
  .number()
  .finite()
  .min(0)
  .max(PORTABLE_SCENE_MAX_STAGE_SIZE)
  .transform(normalizeZero);
const PositiveStageExtentSchema = z
  .number()
  .finite()
  .positive()
  .max(PORTABLE_SCENE_MAX_STAGE_SIZE)
  .transform(normalizeZero);
const SafeIntegerSchema = z
  .number()
  .int()
  .min(Number.MIN_SAFE_INTEGER)
  .max(Number.MAX_SAFE_INTEGER)
  .transform(normalizeZero);

const NonBlankTextSchema = z.string().trim().min(1);

export const PortableSceneStageV1Schema = z
  .object({
    width: z
      .number()
      .finite()
      .min(PORTABLE_SCENE_MIN_STAGE_SIZE)
      .max(PORTABLE_SCENE_MAX_STAGE_SIZE)
      .transform(normalizeZero),
    height: z
      .number()
      .finite()
      .min(PORTABLE_SCENE_MIN_STAGE_SIZE)
      .max(PORTABLE_SCENE_MAX_STAGE_SIZE)
      .transform(normalizeZero),
  })
  .strict();
export type PortableSceneStageV1 = z.infer<typeof PortableSceneStageV1Schema>;

export const PortableScenePointV1Schema = z
  .object({
    x: StageCoordSchema,
    y: StageCoordSchema,
  })
  .strict();
export type PortableScenePointV1 = z.infer<typeof PortableScenePointV1Schema>;

export const PortableSceneBoundsV1Schema = z
  .object({
    x: StageCoordSchema,
    y: StageCoordSchema,
    width: PositiveStageExtentSchema,
    height: PositiveStageExtentSchema,
  })
  .strict();
export type PortableSceneBoundsV1 = z.infer<typeof PortableSceneBoundsV1Schema>;

export const PortableSceneMediaSourceV1Schema = z.discriminatedUnion("mode", [
  ExternalMediaSourceSchema.strict(),
  ManagedMediaSourceSchema.extend({
    mediaId: NonBlankTextSchema,
  }).strict(),
]);
export type PortableSceneMediaSourceV1 = z.infer<typeof PortableSceneMediaSourceV1Schema>;

export const PortableScenePathCommandV1Schema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("move-to"),
      x: StageCoordSchema,
      y: StageCoordSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("line-to"),
      x: StageCoordSchema,
      y: StageCoordSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("quadratic-to"),
      cx: StageCoordSchema,
      cy: StageCoordSchema,
      x: StageCoordSchema,
      y: StageCoordSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("cubic-to"),
      cx1: StageCoordSchema,
      cy1: StageCoordSchema,
      cx2: StageCoordSchema,
      cy2: StageCoordSchema,
      x: StageCoordSchema,
      y: StageCoordSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("close"),
    })
    .strict(),
]);
export type PortableScenePathCommandV1 = z.infer<typeof PortableScenePathCommandV1Schema>;

export const PortableScenePathStrokeV1Schema = z
  .object({
    tone: PortableSceneToneV1Schema,
    width: z
      .number()
      .finite()
      .min(PORTABLE_SCENE_MIN_STROKE_WIDTH)
      .max(PORTABLE_SCENE_MAX_STROKE_WIDTH)
      .transform(normalizeZero),
    style: z.enum(["solid", "dashed", "dotted"]),
    lineCap: z.enum(["butt", "round", "square"]),
    markerStart: z.enum(["none", "arrow", "dot"]),
    markerEnd: z.enum(["none", "arrow", "dot"]),
  })
  .strict();
export type PortableScenePathStrokeV1 = z.infer<typeof PortableScenePathStrokeV1Schema>;

export const PortableScenePathFillV1Schema = z
  .object({
    tone: PortableSceneToneV1Schema,
    opacity: z.number().finite().min(0).max(1).transform(normalizeZero),
  })
  .strict();
export type PortableScenePathFillV1 = z.infer<typeof PortableScenePathFillV1Schema>;

export const PortableSceneHotspotGeometryV1Schema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("rect"),
      bounds: PortableSceneBoundsV1Schema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("ellipse"),
      cx: StageCoordSchema,
      cy: StageCoordSchema,
      rx: PositiveStageExtentSchema,
      ry: PositiveStageExtentSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("polygon"),
      points: z.array(PortableScenePointV1Schema).min(3).max(PORTABLE_SCENE_MAX_POLYGON_POINTS),
    })
    .strict(),
]);
export type PortableSceneHotspotGeometryV1 = z.infer<typeof PortableSceneHotspotGeometryV1Schema>;

export const PortableSceneRichMarkV1Schema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("bold") }).strict(),
  z.object({ type: z.literal("italic") }).strict(),
  z.object({ type: z.literal("underline") }).strict(),
  z.object({ type: z.literal("code") }).strict(),
  z
    .object({
      type: z.literal("link"),
      attrs: z
        .object({
          href: ExternalHttpUrlSchema,
        })
        .strict(),
    })
    .strict(),
]);
export type PortableSceneRichMarkV1 = z.infer<typeof PortableSceneRichMarkV1Schema>;

export const PortableSceneRichInlineNodeV1Schema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("text"),
      text: z.string().min(1),
      marks: z.array(PortableSceneRichMarkV1Schema).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("hardBreak"),
    })
    .strict(),
]);
export type PortableSceneRichInlineNodeV1 = z.infer<typeof PortableSceneRichInlineNodeV1Schema>;

export type PortableSceneRichListItemNodeV1 = {
  type: "listItem";
  content: PortableSceneRichBlockNodeV1[];
};

export type PortableSceneRichBlockNodeV1 =
  | {
      type: "paragraph";
      content?: PortableSceneRichInlineNodeV1[] | undefined;
    }
  | {
      type: "heading";
      attrs: { level: 1 | 2 | 3 | 4 | 5 | 6 };
      content: PortableSceneRichInlineNodeV1[];
    }
  | {
      type: "bulletList";
      content: PortableSceneRichListItemNodeV1[];
    }
  | {
      type: "orderedList";
      attrs?: { start?: number | undefined } | undefined;
      content: PortableSceneRichListItemNodeV1[];
    }
  | {
      type: "blockquote";
      content: PortableSceneRichBlockNodeV1[];
    };

export const PortableSceneRichListItemNodeV1BaseSchema: z.ZodType<PortableSceneRichListItemNodeV1> =
  z.lazy(() =>
    z
      .object({
        type: z.literal("listItem"),
        content: z.array(PortableSceneRichBlockNodeV1BaseSchema).min(1),
      })
      .strict(),
  );

export const PortableSceneRichBlockNodeV1BaseSchema: z.ZodType<PortableSceneRichBlockNodeV1> =
  z.lazy(() =>
    z.discriminatedUnion("type", [
      z
        .object({
          type: z.literal("paragraph"),
          content: z.array(PortableSceneRichInlineNodeV1Schema).optional(),
        })
        .strict(),
      z
        .object({
          type: z.literal("heading"),
          attrs: z
            .object({
              level: z.union([
                z.literal(1),
                z.literal(2),
                z.literal(3),
                z.literal(4),
                z.literal(5),
                z.literal(6),
              ]),
            })
            .strict(),
          content: z.array(PortableSceneRichInlineNodeV1Schema).min(1),
        })
        .strict(),
      z
        .object({
          type: z.literal("bulletList"),
          content: z.array(PortableSceneRichListItemNodeV1BaseSchema).min(1),
        })
        .strict(),
      z
        .object({
          type: z.literal("orderedList"),
          attrs: z
            .object({
              start: z.number().int().min(1).max(10_000).optional(),
            })
            .strict()
            .optional(),
          content: z.array(PortableSceneRichListItemNodeV1BaseSchema).min(1),
        })
        .strict(),
      z
        .object({
          type: z.literal("blockquote"),
          content: z.array(PortableSceneRichBlockNodeV1BaseSchema).min(1),
        })
        .strict(),
    ]),
  );

export const PortableSceneRichDocumentV1BaseSchema = z
  .object({
    type: z.literal("doc"),
    content: z.array(PortableSceneRichBlockNodeV1BaseSchema).min(1),
  })
  .strict();
export type PortableSceneRichDocumentV1 = z.infer<typeof PortableSceneRichDocumentV1BaseSchema>;

export const PortableSceneContentNodeV1BaseSchema = z
  .object({
    id: EmbeddedNodeIdSchema,
    document: PortableSceneRichDocumentV1BaseSchema,
  })
  .strict();
export type PortableSceneContentNodeV1 = z.infer<typeof PortableSceneContentNodeV1BaseSchema>;

export const PortableSceneStateVariableV1Schema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("boolean"),
      id: EmbeddedDataIdSchema,
      label: NonBlankTextSchema,
      initialValue: z.boolean(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("integer"),
      id: EmbeddedDataIdSchema,
      label: NonBlankTextSchema,
      min: SafeIntegerSchema,
      max: SafeIntegerSchema,
      initialValue: SafeIntegerSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("enum"),
      id: EmbeddedDataIdSchema,
      label: NonBlankTextSchema,
      allowedValues: z.array(NonBlankTextSchema).min(1),
      initialValue: NonBlankTextSchema,
    })
    .strict(),
]);
export type PortableSceneStateVariableV1 = z.infer<typeof PortableSceneStateVariableV1Schema>;

export const PortableSceneGroupObjectV1Schema = z
  .object({
    kind: z.literal("group"),
    id: EmbeddedDataIdSchema,
    decorative: z.boolean(),
    accessibleName: NonBlankTextSchema.optional(),
    initialVisibility: PortableSceneVisibilityV1Schema,
    childIds: z.array(EmbeddedDataIdSchema),
  })
  .strict();
export type PortableSceneGroupObjectV1 = z.infer<typeof PortableSceneGroupObjectV1Schema>;

export const PortableSceneImageMediaObjectV1Schema = z
  .object({
    kind: z.literal("media"),
    mediaType: z.literal("image"),
    id: EmbeddedDataIdSchema,
    source: PortableSceneMediaSourceV1Schema,
    bounds: PortableSceneBoundsV1Schema,
    fit: z.enum(["contain", "cover"]),
    decorative: z.boolean(),
    accessibleName: NonBlankTextSchema.optional(),
    alt: NonBlankTextSchema.optional(),
    longDescriptionContentNodeId: EmbeddedNodeIdSchema.optional(),
    initialVisibility: PortableSceneVisibilityV1Schema,
  })
  .strict();
export type PortableSceneImageMediaObjectV1 = z.infer<typeof PortableSceneImageMediaObjectV1Schema>;

export const PortableSceneAudioMediaObjectV1Schema = z
  .object({
    kind: z.literal("media"),
    mediaType: z.literal("audio"),
    id: EmbeddedDataIdSchema,
    source: PortableSceneMediaSourceV1Schema,
    bounds: PortableSceneBoundsV1Schema,
    decorative: z.literal(false),
    accessibleName: NonBlankTextSchema,
    transcript: NonBlankTextSchema.optional(),
    transcriptContentNodeId: EmbeddedNodeIdSchema.optional(),
    initialVisibility: PortableSceneVisibilityV1Schema,
  })
  .strict();
export type PortableSceneAudioMediaObjectV1 = z.infer<typeof PortableSceneAudioMediaObjectV1Schema>;

export const PortableSceneMediaObjectV1Schema = z.discriminatedUnion("mediaType", [
  PortableSceneImageMediaObjectV1Schema,
  PortableSceneAudioMediaObjectV1Schema,
]);
export type PortableSceneMediaObjectV1 = z.infer<typeof PortableSceneMediaObjectV1Schema>;

export const PortableScenePathObjectV1Schema = z
  .object({
    kind: z.literal("path"),
    id: EmbeddedDataIdSchema,
    commands: z
      .array(PortableScenePathCommandV1Schema)
      .min(2)
      .max(PORTABLE_SCENE_MAX_PATH_COMMANDS),
    stroke: PortableScenePathStrokeV1Schema,
    fill: PortableScenePathFillV1Schema.optional(),
    decorative: z.boolean(),
    accessibleName: NonBlankTextSchema.optional(),
    initialVisibility: PortableSceneVisibilityV1Schema,
  })
  .strict();
export type PortableScenePathObjectV1 = z.infer<typeof PortableScenePathObjectV1Schema>;

export const PortableSceneHotspotObjectV1Schema = z
  .object({
    kind: z.literal("hotspot"),
    id: EmbeddedDataIdSchema,
    accessibleName: NonBlankTextSchema,
    accessibleHint: NonBlankTextSchema.optional(),
    geometry: PortableSceneHotspotGeometryV1Schema,
    visualStyle: z.enum(["pin", "ring", "badge", "highlight", "hit-area"]),
    tone: PortableSceneToneV1Schema,
    badgeText: NonBlankTextSchema.max(PORTABLE_SCENE_MAX_BADGE_TEXT_LENGTH).optional(),
    initialVisibility: PortableSceneVisibilityV1Schema,
  })
  .strict();
export type PortableSceneHotspotObjectV1 = z.infer<typeof PortableSceneHotspotObjectV1Schema>;

export const PortableSceneContentObjectV1Schema = z
  .object({
    kind: z.literal("content"),
    id: EmbeddedDataIdSchema,
    accessibleName: NonBlankTextSchema,
    contentNodeId: EmbeddedNodeIdSchema,
    bounds: PortableSceneBoundsV1Schema,
    presentation: z.enum(["card", "callout", "label", "banner"]),
    tone: PortableSceneToneV1Schema,
    initialVisibility: PortableSceneVisibilityV1Schema,
  })
  .strict();
export type PortableSceneContentObjectV1 = z.infer<typeof PortableSceneContentObjectV1Schema>;

export const PortableSceneObjectV1Schema = z.union([
  PortableSceneGroupObjectV1Schema,
  PortableSceneImageMediaObjectV1Schema,
  PortableSceneAudioMediaObjectV1Schema,
  PortableScenePathObjectV1Schema,
  PortableSceneHotspotObjectV1Schema,
  PortableSceneContentObjectV1Schema,
]);
export type PortableSceneObjectV1 = z.infer<typeof PortableSceneObjectV1Schema>;

export const PortableSceneStateValueV1Schema = z.union([
  z.boolean(),
  SafeIntegerSchema,
  z.string().min(1),
]);
export type PortableSceneStateValueV1 = z.infer<typeof PortableSceneStateValueV1Schema>;

export const PortableSceneTriggerEventV1Schema = z
  .object({
    kind: z.enum(PORTABLE_SCENE_TRIGGER_EVENT_KINDS),
    sourceObjectId: EmbeddedDataIdSchema,
  })
  .strict();
export type PortableSceneTriggerEventV1 = z.infer<typeof PortableSceneTriggerEventV1Schema>;

export const PortableSceneConditionV1Schema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("state-equals"),
      variableId: EmbeddedDataIdSchema,
      value: PortableSceneStateValueV1Schema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("state-not-equals"),
      variableId: EmbeddedDataIdSchema,
      value: PortableSceneStateValueV1Schema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("state-at-least"),
      variableId: EmbeddedDataIdSchema,
      value: SafeIntegerSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("state-at-most"),
      variableId: EmbeddedDataIdSchema,
      value: SafeIntegerSchema,
    })
    .strict(),
]);
export type PortableSceneConditionV1 = z.infer<typeof PortableSceneConditionV1Schema>;

export const PortableSceneActionV1Schema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("set-visibility"),
      targetObjectId: EmbeddedDataIdSchema,
      visibility: PortableSceneVisibilityV1Schema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("toggle-visibility"),
      targetObjectId: EmbeddedDataIdSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("emphasize"),
      targetObjectId: EmbeddedDataIdSchema,
      effect: z.enum(["outline", "pulse"]),
    })
    .strict(),
  z
    .object({
      kind: z.literal("focus"),
      targetObjectId: EmbeddedDataIdSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("set-state"),
      variableId: EmbeddedDataIdSchema,
      value: PortableSceneStateValueV1Schema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("toggle-boolean"),
      variableId: EmbeddedDataIdSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("increment-counter"),
      variableId: EmbeddedDataIdSchema,
      delta: z
        .number()
        .int()
        .min(-PORTABLE_SCENE_MAX_COUNTER_DELTA)
        .max(PORTABLE_SCENE_MAX_COUNTER_DELTA)
        .refine((delta) => delta !== 0, "Counter delta must be non-zero."),
    })
    .strict(),
  z
    .object({
      kind: z.literal("announce"),
      message: NonBlankTextSchema,
      politeness: z.enum(["polite", "assertive"]),
    })
    .strict(),
]);
export type PortableSceneActionV1 = z.infer<typeof PortableSceneActionV1Schema>;

export const PortableSceneTriggerV1Schema = z
  .object({
    id: EmbeddedDataIdSchema,
    when: PortableSceneTriggerEventV1Schema,
    conditions: z.array(PortableSceneConditionV1Schema),
    actions: z
      .array(PortableSceneActionV1Schema)
      .min(1)
      .max(PORTABLE_SCENE_MAX_ACTIONS_PER_TRIGGER),
  })
  .strict();
export type PortableSceneTriggerV1 = z.infer<typeof PortableSceneTriggerV1Schema>;

export type PortableSceneCompletionRuleV1 =
  | { kind: "none" }
  | {
      kind: "state-equals";
      variableId: EmbeddedDataId;
      value: PortableSceneStateValueV1;
    }
  | {
      kind: "state-at-least";
      variableId: EmbeddedDataId;
      value: number;
    }
  | {
      kind: "object-visible";
      targetObjectId: EmbeddedDataId;
    }
  | {
      kind: "all-of";
      rules: PortableSceneCompletionRuleV1[];
    }
  | {
      kind: "any-of";
      rules: PortableSceneCompletionRuleV1[];
    }
  | {
      kind: "at-least-count";
      count: number;
      rules: PortableSceneCompletionRuleV1[];
    };

export type PortableSceneCompletionRuleV1Input =
  | { kind: "none" }
  | {
      kind: "state-equals";
      variableId: string;
      value: PortableSceneStateValueV1;
    }
  | {
      kind: "state-at-least";
      variableId: string;
      value: number;
    }
  | {
      kind: "object-visible";
      targetObjectId: string;
    }
  | {
      kind: "all-of";
      rules: PortableSceneCompletionRuleV1Input[];
    }
  | {
      kind: "any-of";
      rules: PortableSceneCompletionRuleV1Input[];
    }
  | {
      kind: "at-least-count";
      count: number;
      rules: PortableSceneCompletionRuleV1Input[];
    };

export const PortableSceneCompletionRuleV1BaseSchema: z.ZodType<
  PortableSceneCompletionRuleV1,
  z.ZodTypeDef,
  PortableSceneCompletionRuleV1Input
> = z.lazy(() =>
  z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("none") }).strict(),
    z
      .object({
        kind: z.literal("state-equals"),
        variableId: EmbeddedDataIdSchema,
        value: PortableSceneStateValueV1Schema,
      })
      .strict(),
    z
      .object({
        kind: z.literal("state-at-least"),
        variableId: EmbeddedDataIdSchema,
        value: SafeIntegerSchema,
      })
      .strict(),
    z
      .object({
        kind: z.literal("object-visible"),
        targetObjectId: EmbeddedDataIdSchema,
      })
      .strict(),
    z
      .object({
        kind: z.literal("all-of"),
        rules: z.array(PortableSceneCompletionRuleV1BaseSchema).min(1),
      })
      .strict(),
    z
      .object({
        kind: z.literal("any-of"),
        rules: z.array(PortableSceneCompletionRuleV1BaseSchema).min(1),
      })
      .strict(),
    z
      .object({
        kind: z.literal("at-least-count"),
        count: z.number().int().min(1),
        rules: z.array(PortableSceneCompletionRuleV1BaseSchema).min(1),
      })
      .strict(),
  ]),
);

export const PortableSceneCompletionV1BaseSchema = z
  .object({
    rule: PortableSceneCompletionRuleV1BaseSchema,
    announcement: NonBlankTextSchema.optional(),
  })
  .strict();
export type PortableSceneCompletionV1 = z.infer<typeof PortableSceneCompletionV1BaseSchema>;

export const PortableSceneLearnerStateBaseV1Schema = z
  .object({
    schemaVersion: z.literal(SCAFFOLD_PORTABLE_SCENE_LEARNER_STATE_VERSION),
    sceneId: EmbeddedDataIdSchema,
    variables: z.record(EMBEDDED_DATA_RECORD_KEY_SCHEMA, PortableSceneStateValueV1Schema),
    visibilityOverrides: z.record(EMBEDDED_DATA_RECORD_KEY_SCHEMA, PortableSceneVisibilityV1Schema),
    emphasizedObjectIds: z.array(EmbeddedDataIdSchema),
    focusedObjectId: EmbeddedDataIdSchema.nullable(),
    completed: z.boolean(),
  })
  .strict();
export type PortableSceneLearnerStateV1 = z.infer<typeof PortableSceneLearnerStateBaseV1Schema>;

const MotionTimeMsSchema = z
  .number()
  .int()
  .min(0)
  .max(Number.MAX_SAFE_INTEGER)
  .transform(normalizeZero);

const MotionOffsetCoordSchema = z
  .number()
  .finite()
  .min(-PORTABLE_SCENE_MAX_STAGE_SIZE)
  .max(PORTABLE_SCENE_MAX_STAGE_SIZE)
  .transform(normalizeZero);

export const PortableSceneMotionOffsetV1Schema = z
  .object({
    x: MotionOffsetCoordSchema,
    y: MotionOffsetCoordSchema,
  })
  .strict();
export type PortableSceneMotionOffsetV1 = z.infer<typeof PortableSceneMotionOffsetV1Schema>;

export const PortableScenePositionKeyframeV1Schema = z
  .object({
    atMs: MotionTimeMsSchema,
    value: PortableSceneMotionOffsetV1Schema,
    easing: PortableSceneMotionEasingV1Schema.optional(),
  })
  .strict();
export type PortableScenePositionKeyframeV1 = z.infer<typeof PortableScenePositionKeyframeV1Schema>;

export const PortableSceneScaleKeyframeV1Schema = z
  .object({
    atMs: MotionTimeMsSchema,
    value: z.number().finite().min(0).max(PORTABLE_SCENE_MAX_MOTION_SCALE).transform(normalizeZero),
    easing: PortableSceneMotionEasingV1Schema.optional(),
  })
  .strict();
export type PortableSceneScaleKeyframeV1 = z.infer<typeof PortableSceneScaleKeyframeV1Schema>;

export const PortableSceneOpacityKeyframeV1Schema = z
  .object({
    atMs: MotionTimeMsSchema,
    value: z.number().finite().min(0).max(1).transform(normalizeZero),
    easing: PortableSceneMotionEasingV1Schema.optional(),
  })
  .strict();
export type PortableSceneOpacityKeyframeV1 = z.infer<typeof PortableSceneOpacityKeyframeV1Schema>;

export const PortableSceneMotionTrackV1Schema = z.discriminatedUnion("property", [
  z
    .object({
      id: EmbeddedDataIdSchema,
      targetObjectId: EmbeddedDataIdSchema,
      property: z.literal("position"),
      keyframes: z
        .array(PortableScenePositionKeyframeV1Schema)
        .min(1)
        .max(PORTABLE_SCENE_MAX_MOTION_KEYFRAMES),
    })
    .strict(),
  z
    .object({
      id: EmbeddedDataIdSchema,
      targetObjectId: EmbeddedDataIdSchema,
      property: z.literal("scale"),
      keyframes: z
        .array(PortableSceneScaleKeyframeV1Schema)
        .min(1)
        .max(PORTABLE_SCENE_MAX_MOTION_KEYFRAMES),
    })
    .strict(),
  z
    .object({
      id: EmbeddedDataIdSchema,
      targetObjectId: EmbeddedDataIdSchema,
      property: z.literal("opacity"),
      keyframes: z
        .array(PortableSceneOpacityKeyframeV1Schema)
        .min(1)
        .max(PORTABLE_SCENE_MAX_MOTION_KEYFRAMES),
    })
    .strict(),
]);
export type PortableSceneMotionTrackV1 = z.infer<typeof PortableSceneMotionTrackV1Schema>;

export const PortableSceneBaseV1Schema = z
  .object({
    schemaVersion: z.literal(SCAFFOLD_PORTABLE_SCENE_SCHEMA_VERSION),
    id: EmbeddedDataIdSchema,
    accessibleName: NonBlankTextSchema,
    accessibleDescription: NonBlankTextSchema,
    stage: PortableSceneStageV1Schema,
    contentNodes: z.array(PortableSceneContentNodeV1BaseSchema),
    stateVariables: z.array(PortableSceneStateVariableV1Schema),
    objects: z.array(PortableSceneObjectV1Schema).min(1).max(PORTABLE_SCENE_MAX_OBJECTS),
    readingOrder: z.array(EmbeddedDataIdSchema).min(1),
    triggers: z.array(PortableSceneTriggerV1Schema).max(PORTABLE_SCENE_MAX_TRIGGERS),
    motionTracks: z
      .array(PortableSceneMotionTrackV1Schema)
      .max(PORTABLE_SCENE_MAX_MOTION_TRACKS)
      .optional(),
    completion: PortableSceneCompletionV1BaseSchema,
  })
  .strict();
export type PortableSceneV1 = z.infer<typeof PortableSceneBaseV1Schema>;
export type PortableSceneV1Input = z.input<typeof PortableSceneBaseV1Schema>;
