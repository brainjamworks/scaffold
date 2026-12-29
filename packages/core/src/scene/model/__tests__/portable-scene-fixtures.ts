import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  type EmbeddedDataId,
  type EmbeddedNodeId,
  type PortableSceneMotionTrackV1,
  type PortableSceneTriggerV1,
  type PortableSceneV1,
} from "@scaffold/contracts";

export const dataId = (id: string): EmbeddedDataId => EmbeddedDataIdSchema.parse(id);
export const nodeId = (id: string): EmbeddedNodeId => EmbeddedNodeIdSchema.parse(id);

export const SCENE_IDS = {
  scene: dataId("scnC2Test001"),
  contentCardNode: nodeId("cntC2Card001"),
  contentDescNode: nodeId("cntC2Desc001"),
  contentAudioNode: nodeId("cntC2Aud0001"),
  varStepA: dataId("varC2StepA01"),
  varStepB: dataId("varC2StepB01"),
  varCounter: dataId("varC2Count01"),
  varStage: dataId("varC2Stage01"),
  objGroup: dataId("objC2Grp0001"),
  objImage: dataId("objC2Img0001"),
  objAudio: dataId("objC2Aud0001"),
  objPath: dataId("objC2Pth0001"),
  objHotspotA: dataId("objC2HotA001"),
  objHotspotB: dataId("objC2HotB001"),
  objCard: dataId("objC2Card001"),
  trgActivateA: dataId("trgC2ActA001"),
  trgActivateB: dataId("trgC2ActB001"),
  trgInspectA: dataId("trgC2InsA001"),
  trkPos: dataId("trkC2Pos0001"),
  trkScale: dataId("trkC2Scl0001"),
  trkOpacity: dataId("trkC2Opc0001"),
  trkGroupPos: dataId("trkC2GrpPos1"),
  trkGroupScale: dataId("trkC2GrpScl1"),
  trkGroupOpacity: dataId("trkC2GrpOpc1"),
} as const;

export function createRichPortableSceneFixture(
  overrides: {
    readonly motionTracks?: PortableSceneMotionTrackV1[];
    readonly triggers?: PortableSceneTriggerV1[];
    readonly completion?: PortableSceneV1["completion"];
  } = {},
): PortableSceneV1 {
  return {
    schemaVersion: 1,
    id: SCENE_IDS.scene,
    accessibleName: "Circuit Exploration Scene",
    accessibleDescription:
      "Interactive portable scene combining grouped objects, audio, vector leader path, stateful triggers, and local motion tracks.",
    stage: { width: 1000, height: 600 },
    contentNodes: [
      {
        id: SCENE_IDS.contentCardNode,
        document: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "Inspection note for the circuit node." }],
            },
          ],
        },
      },
      {
        id: SCENE_IDS.contentDescNode,
        document: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "Long description of the circuit diagram." }],
            },
          ],
        },
      },
      {
        id: SCENE_IDS.contentAudioNode,
        document: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "Transcript of the circuit narration." }],
            },
          ],
        },
      },
    ],
    stateVariables: [
      {
        kind: "boolean",
        id: SCENE_IDS.varStepA,
        label: "Step A inspected",
        initialValue: false,
      },
      {
        kind: "boolean",
        id: SCENE_IDS.varStepB,
        label: "Step B inspected",
        initialValue: false,
      },
      {
        kind: "integer",
        id: SCENE_IDS.varCounter,
        label: "Interactions completed",
        min: 0,
        max: 3,
        initialValue: 0,
      },
      {
        kind: "enum",
        id: SCENE_IDS.varStage,
        label: "Current phase",
        allowedValues: ["idle", "primed", "done"],
        initialValue: "idle",
      },
    ],
    objects: [
      {
        kind: "media",
        mediaType: "image",
        id: SCENE_IDS.objImage,
        source: { mode: "managed", mediaId: "media-circuit-diagram-1" },
        bounds: { x: 0, y: 0, width: 1000, height: 600 },
        fit: "contain",
        decorative: false,
        accessibleName: "Circuit base illustration",
        alt: "Schematic of a two-node electrical circuit.",
        longDescriptionContentNodeId: SCENE_IDS.contentDescNode,
        initialVisibility: "visible",
      },
      {
        kind: "media",
        mediaType: "audio",
        id: SCENE_IDS.objAudio,
        source: { mode: "external", src: "https://example.test/circuit-narration.mp3" },
        bounds: { x: 20, y: 520, width: 200, height: 48 },
        decorative: false,
        accessibleName: "Circuit narration audio",
        transcriptContentNodeId: SCENE_IDS.contentAudioNode,
        initialVisibility: "visible",
      },
      {
        kind: "path",
        id: SCENE_IDS.objPath,
        commands: [
          { kind: "move-to", x: 180, y: 180 },
          { kind: "line-to", x: 420, y: 180 },
        ],
        stroke: {
          tone: "accent",
          width: 3,
          style: "solid",
          lineCap: "round",
          markerStart: "dot",
          markerEnd: "arrow",
        },
        decorative: true,
        initialVisibility: "visible",
      },
      {
        kind: "hotspot",
        id: SCENE_IDS.objHotspotA,
        accessibleName: "Inspect Node A",
        geometry: { kind: "rect", bounds: { x: 140, y: 140, width: 80, height: 80 } },
        visualStyle: "pin",
        tone: "accent",
        badgeText: "A",
        initialVisibility: "visible",
      },
      {
        kind: "hotspot",
        id: SCENE_IDS.objHotspotB,
        accessibleName: "Inspect Node B",
        geometry: { kind: "ellipse", cx: 460, cy: 180, rx: 40, ry: 40 },
        visualStyle: "ring",
        tone: "info",
        badgeText: "B",
        initialVisibility: "visible",
      },
      {
        kind: "content",
        id: SCENE_IDS.objCard,
        accessibleName: "Node details card",
        contentNodeId: SCENE_IDS.contentCardNode,
        bounds: { x: 560, y: 120, width: 320, height: 220 },
        presentation: "card",
        tone: "neutral",
        initialVisibility: "hidden",
      },
      {
        kind: "group",
        id: SCENE_IDS.objGroup,
        decorative: false,
        accessibleName: "Annotated callout group",
        initialVisibility: "visible",
        childIds: [SCENE_IDS.objPath, SCENE_IDS.objCard],
      },
    ],
    readingOrder: [
      SCENE_IDS.objImage,
      SCENE_IDS.objAudio,
      SCENE_IDS.objHotspotA,
      SCENE_IDS.objHotspotB,
      SCENE_IDS.objGroup,
      SCENE_IDS.objCard,
    ],
    triggers: overrides.triggers ?? [
      {
        id: SCENE_IDS.trgActivateA,
        when: { kind: "activate", sourceObjectId: SCENE_IDS.objHotspotA },
        conditions: [{ kind: "state-equals", variableId: SCENE_IDS.varStepA, value: false }],
        actions: [
          { kind: "set-state", variableId: SCENE_IDS.varStepA, value: true },
          { kind: "set-state", variableId: SCENE_IDS.varStage, value: "primed" },
          { kind: "increment-counter", variableId: SCENE_IDS.varCounter, delta: 1 },
          { kind: "set-visibility", targetObjectId: SCENE_IDS.objCard, visibility: "visible" },
          { kind: "emphasize", targetObjectId: SCENE_IDS.objCard, effect: "outline" },
          { kind: "focus", targetObjectId: SCENE_IDS.objCard },
          { kind: "announce", message: "Node A inspected.", politeness: "polite" },
        ],
      },
      {
        id: SCENE_IDS.trgActivateB,
        when: { kind: "activate", sourceObjectId: SCENE_IDS.objHotspotB },
        conditions: [
          { kind: "state-equals", variableId: SCENE_IDS.varStepA, value: true },
          { kind: "state-equals", variableId: SCENE_IDS.varStepB, value: false },
        ],
        actions: [
          { kind: "set-state", variableId: SCENE_IDS.varStepB, value: true },
          { kind: "set-state", variableId: SCENE_IDS.varStage, value: "done" },
          { kind: "increment-counter", variableId: SCENE_IDS.varCounter, delta: 1 },
          { kind: "announce", message: "Node B inspected.", politeness: "polite" },
        ],
      },
      {
        id: SCENE_IDS.trgInspectA,
        when: { kind: "inspect", sourceObjectId: SCENE_IDS.objHotspotA },
        conditions: [],
        actions: [{ kind: "toggle-visibility", targetObjectId: SCENE_IDS.objCard }],
      },
    ],
    ...(overrides.motionTracks !== undefined ? { motionTracks: overrides.motionTracks } : {}),
    completion: overrides.completion ?? {
      rule: {
        kind: "all-of",
        rules: [
          { kind: "state-equals", variableId: SCENE_IDS.varStepA, value: true },
          { kind: "state-at-least", variableId: SCENE_IDS.varCounter, value: 2 },
          { kind: "object-visible", targetObjectId: SCENE_IDS.objCard },
        ],
      },
      announcement: "All circuit nodes explored.",
    },
  };
}
