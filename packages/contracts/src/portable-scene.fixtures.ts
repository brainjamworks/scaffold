import type { PortableSceneLearnerStateV1, PortableSceneV1 } from "./portable-scene";
import { EmbeddedDataIdSchema, EmbeddedNodeIdSchema } from "./embedded-id";

const dataId = (id: string) => EmbeddedDataIdSchema.parse(id);
const nodeId = (id: string) => EmbeddedNodeIdSchema.parse(id);

/**
 * Positive Fixture 1: Labelled Diagram ("Plant Cell Cross-Section")
 *
 * Uses bounded stage coordinates, managed image media with alt + rich long
 * description, grouped callouts (hotspot pin + structured vector leader path +
 * rich editable prose content node), deterministic reading order, trigger
 * actions, and completion tracking with separate learner state.
 */
export const LABELLED_DIAGRAM_SCENE_FIXTURE: PortableSceneV1 = {
  schemaVersion: 1,
  id: dataId("scnDiag00001"),
  accessibleName: "Plant Cell Cross-Section",
  accessibleDescription:
    "Interactive labelled diagram of a eukaryotic plant cell showing the nucleus, mitochondrion, and chloroplast with callout notes.",
  stage: { width: 1000, height: 640 },
  contentNodes: [
    {
      id: nodeId("cntDiagIntr1"),
      document: {
        type: "doc",
        content: [
          {
            type: "heading",
            attrs: { level: 2 },
            content: [{ type: "text", text: "Plant Cell Organelles" }],
          },
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Select each numbered pin to inspect the " },
              { type: "text", text: "structure and function", marks: [{ type: "bold" }] },
              { type: "text", text: " of the organelle." },
            ],
          },
        ],
      },
    },
    {
      id: nodeId("cntDiagDesc1"),
      document: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "Cross-sectional illustration of a rectangular plant cell bounded by a rigid cell wall, containing a large central vacuole, a circular nucleus on the upper left, bean-shaped mitochondria near the lower centre, and green oval chloroplasts along the right perimeter.",
              },
            ],
          },
        ],
      },
    },
    {
      id: nodeId("cntDiagNuc01"),
      document: {
        type: "doc",
        content: [
          {
            type: "heading",
            attrs: { level: 3 },
            content: [{ type: "text", text: "1. Nucleus" }],
          },
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Houses chromosomal " },
              { type: "text", text: "DNA", marks: [{ type: "bold" }] },
              { type: "text", text: " and coordinates transcription via " },
              { type: "text", text: "nuclear pores", marks: [{ type: "italic" }] },
              { type: "text", text: ". See " },
              {
                type: "text",
                text: "cell biology reference",
                marks: [
                  {
                    type: "link",
                    attrs: { href: "https://example.test/biology/plant-cell-nucleus" },
                  },
                ],
              },
              { type: "text", text: "." },
            ],
          },
        ],
      },
    },
    {
      id: nodeId("cntDiagMit01"),
      document: {
        type: "doc",
        content: [
          {
            type: "heading",
            attrs: { level: 3 },
            content: [{ type: "text", text: "2. Mitochondrion" }],
          },
          {
            type: "bulletList",
            content: [
              {
                type: "listItem",
                content: [
                  {
                    type: "paragraph",
                    content: [
                      { type: "text", text: "Generates " },
                      { type: "text", text: "ATP", marks: [{ type: "code" }] },
                      { type: "text", text: " through aerobic cellular respiration." },
                    ],
                  },
                ],
              },
              {
                type: "listItem",
                content: [
                  {
                    type: "paragraph",
                    content: [
                      {
                        type: "text",
                        text: "Inner cristae folds increase surface area for electron transport.",
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    },
    {
      id: nodeId("cntDiagChl01"),
      document: {
        type: "doc",
        content: [
          {
            type: "heading",
            attrs: { level: 3 },
            content: [{ type: "text", text: "3. Chloroplast" }],
          },
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "Captures light energy in thylakoid membranes to drive photosynthesis when CO2 < 400 ppm or higher.",
              },
            ],
          },
          {
            type: "blockquote",
            content: [
              {
                type: "paragraph",
                content: [
                  {
                    type: "text",
                    text: "Chloroplasts carry their own circular genome.",
                    marks: [{ type: "italic" }],
                  },
                ],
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
      id: dataId("varDiagNuc01"),
      label: "Nucleus label inspected",
      initialValue: false,
    },
    {
      kind: "boolean",
      id: dataId("varDiagMit01"),
      label: "Mitochondrion label inspected",
      initialValue: false,
    },
    {
      kind: "boolean",
      id: dataId("varDiagChl01"),
      label: "Chloroplast label inspected",
      initialValue: false,
    },
  ],
  objects: [
    {
      kind: "content",
      id: dataId("objDiagBnr01"),
      accessibleName: "Diagram instructions",
      contentNodeId: nodeId("cntDiagIntr1"),
      bounds: { x: 24, y: 16, width: 952, height: 84 },
      presentation: "banner",
      tone: "neutral",
      initialVisibility: "visible",
    },
    {
      kind: "media",
      mediaType: "image",
      id: dataId("objDiagImg01"),
      source: { mode: "managed", mediaId: "media-plant-cell-cross-section-v1" },
      bounds: { x: 24, y: 116, width: 600, height: 500 },
      fit: "contain",
      decorative: false,
      accessibleName: "Plant cell diagram",
      alt: "Cross-sectional diagram of a plant cell showing nucleus, mitochondria, vacuole, and chloroplasts.",
      longDescriptionContentNodeId: nodeId("cntDiagDesc1"),
      initialVisibility: "visible",
    },
    {
      kind: "hotspot",
      id: dataId("objDiagPin01"),
      accessibleName: "Inspect Nucleus",
      accessibleHint: "Opens the nucleus callout note",
      geometry: { kind: "ellipse", cx: 210, cy: 255, rx: 18, ry: 18 },
      visualStyle: "pin",
      tone: "accent",
      badgeText: "1",
      initialVisibility: "visible",
    },
    {
      kind: "path",
      id: dataId("objDiagPth01"),
      commands: [
        { kind: "move-to", x: 228, y: 255 },
        { kind: "line-to", x: 540, y: 255 },
        { kind: "line-to", x: 648, y: 200 },
      ],
      stroke: {
        tone: "accent",
        width: 2.5,
        style: "solid",
        lineCap: "round",
        markerStart: "dot",
        markerEnd: "arrow",
      },
      decorative: true,
      initialVisibility: "hidden",
    },
    {
      kind: "content",
      id: dataId("objDiagCrd01"),
      accessibleName: "Nucleus explanation",
      contentNodeId: nodeId("cntDiagNuc01"),
      bounds: { x: 648, y: 120, width: 328, height: 152 },
      presentation: "callout",
      tone: "accent",
      initialVisibility: "hidden",
    },
    {
      kind: "group",
      id: dataId("grpDiagNuc01"),
      decorative: false,
      accessibleName: "Nucleus callout group",
      initialVisibility: "visible",
      childIds: [dataId("objDiagPin01"), dataId("objDiagPth01"), dataId("objDiagCrd01")],
    },
    {
      kind: "hotspot",
      id: dataId("objDiagPin02"),
      accessibleName: "Inspect Mitochondrion",
      accessibleHint: "Opens the mitochondrion callout note",
      geometry: { kind: "ellipse", cx: 340, cy: 465, rx: 18, ry: 18 },
      visualStyle: "pin",
      tone: "info",
      badgeText: "2",
      initialVisibility: "visible",
    },
    {
      kind: "path",
      id: dataId("objDiagPth02"),
      commands: [
        { kind: "move-to", x: 358, y: 465 },
        { kind: "quadratic-to", cx: 510, cy: 465, x: 648, y: 360 },
      ],
      stroke: {
        tone: "info",
        width: 2.5,
        style: "dashed",
        lineCap: "round",
        markerStart: "dot",
        markerEnd: "arrow",
      },
      decorative: true,
      initialVisibility: "hidden",
    },
    {
      kind: "content",
      id: dataId("objDiagCrd02"),
      accessibleName: "Mitochondrion explanation",
      contentNodeId: nodeId("cntDiagMit01"),
      bounds: { x: 648, y: 288, width: 328, height: 152 },
      presentation: "callout",
      tone: "info",
      initialVisibility: "hidden",
    },
    {
      kind: "group",
      id: dataId("grpDiagMit01"),
      decorative: false,
      accessibleName: "Mitochondrion callout group",
      initialVisibility: "visible",
      childIds: [dataId("objDiagPin02"), dataId("objDiagPth02"), dataId("objDiagCrd02")],
    },
    {
      kind: "hotspot",
      id: dataId("objDiagPin03"),
      accessibleName: "Inspect Chloroplast",
      accessibleHint: "Opens the chloroplast callout note",
      geometry: { kind: "ellipse", cx: 505, cy: 335, rx: 18, ry: 18 },
      visualStyle: "pin",
      tone: "success",
      badgeText: "3",
      initialVisibility: "visible",
    },
    {
      kind: "path",
      id: dataId("objDiagPth03"),
      commands: [
        { kind: "move-to", x: 523, y: 335 },
        { kind: "cubic-to", cx1: 575, cy1: 335, cx2: 590, cy2: 520, x: 648, y: 520 },
      ],
      stroke: {
        tone: "success",
        width: 2.5,
        style: "solid",
        lineCap: "round",
        markerStart: "dot",
        markerEnd: "arrow",
      },
      decorative: true,
      initialVisibility: "hidden",
    },
    {
      kind: "content",
      id: dataId("objDiagCrd03"),
      accessibleName: "Chloroplast explanation",
      contentNodeId: nodeId("cntDiagChl01"),
      bounds: { x: 648, y: 456, width: 328, height: 160 },
      presentation: "callout",
      tone: "success",
      initialVisibility: "hidden",
    },
    {
      kind: "group",
      id: dataId("grpDiagChl01"),
      decorative: false,
      accessibleName: "Chloroplast callout group",
      initialVisibility: "visible",
      childIds: [dataId("objDiagPin03"), dataId("objDiagPth03"), dataId("objDiagCrd03")],
    },
  ],
  readingOrder: [
    dataId("objDiagBnr01"),
    dataId("objDiagImg01"),
    dataId("objDiagPin01"),
    dataId("objDiagCrd01"),
    dataId("objDiagPin02"),
    dataId("objDiagCrd02"),
    dataId("objDiagPin03"),
    dataId("objDiagCrd03"),
  ],
  triggers: [
    {
      id: dataId("trgDiagNuc01"),
      when: { kind: "activate", sourceObjectId: dataId("objDiagPin01") },
      conditions: [],
      actions: [
        { kind: "set-visibility", targetObjectId: dataId("objDiagPth01"), visibility: "visible" },
        { kind: "set-visibility", targetObjectId: dataId("objDiagCrd01"), visibility: "visible" },
        { kind: "emphasize", targetObjectId: dataId("objDiagCrd01"), effect: "outline" },
        { kind: "focus", targetObjectId: dataId("objDiagCrd01") },
        { kind: "set-state", variableId: dataId("varDiagNuc01"), value: true },
        { kind: "announce", message: "Showing Nucleus callout note.", politeness: "polite" },
      ],
    },
    {
      id: dataId("trgDiagMit01"),
      when: { kind: "activate", sourceObjectId: dataId("objDiagPin02") },
      conditions: [],
      actions: [
        { kind: "set-visibility", targetObjectId: dataId("objDiagPth02"), visibility: "visible" },
        { kind: "set-visibility", targetObjectId: dataId("objDiagCrd02"), visibility: "visible" },
        { kind: "emphasize", targetObjectId: dataId("objDiagCrd02"), effect: "outline" },
        { kind: "focus", targetObjectId: dataId("objDiagCrd02") },
        { kind: "set-state", variableId: dataId("varDiagMit01"), value: true },
        { kind: "announce", message: "Showing Mitochondrion callout note.", politeness: "polite" },
      ],
    },
    {
      id: dataId("trgDiagChl01"),
      when: { kind: "activate", sourceObjectId: dataId("objDiagPin03") },
      conditions: [],
      actions: [
        { kind: "set-visibility", targetObjectId: dataId("objDiagPth03"), visibility: "visible" },
        { kind: "set-visibility", targetObjectId: dataId("objDiagCrd03"), visibility: "visible" },
        { kind: "emphasize", targetObjectId: dataId("objDiagCrd03"), effect: "outline" },
        { kind: "focus", targetObjectId: dataId("objDiagCrd03") },
        { kind: "set-state", variableId: dataId("varDiagChl01"), value: true },
        { kind: "announce", message: "Showing Chloroplast callout note.", politeness: "polite" },
      ],
    },
  ],
  completion: {
    rule: {
      kind: "all-of",
      rules: [
        { kind: "state-equals", variableId: dataId("varDiagNuc01"), value: true },
        { kind: "state-equals", variableId: dataId("varDiagMit01"), value: true },
        { kind: "state-equals", variableId: dataId("varDiagChl01"), value: true },
      ],
    },
    announcement: "All three plant cell organelles have been inspected.",
  },
};

export const LABELLED_DIAGRAM_COMPLETED_STATE_FIXTURE: PortableSceneLearnerStateV1 = {
  schemaVersion: 1,
  sceneId: dataId("scnDiag00001"),
  variables: {
    varDiagNuc01: true,
    varDiagMit01: true,
    varDiagChl01: true,
  },
  visibilityOverrides: {
    objDiagPth01: "visible",
    objDiagCrd01: "visible",
    objDiagPth02: "visible",
    objDiagCrd02: "visible",
    objDiagPth03: "visible",
    objDiagCrd03: "visible",
  },
  emphasizedObjectIds: [dataId("objDiagCrd03")],
  focusedObjectId: dataId("objDiagCrd03"),
  completed: true,
};

/**
 * Positive Fixture 2: Three-Clue Exploration Game ("Harbourmaster's Study Mystery")
 *
 * Demonstrates polygonal/elliptical/rectangular exploration hotspots, external
 * media + accessible audio with transcript content node, clue discovery groups,
 * conditional branching triggers on the Case Lock control, real editable rich
 * prose content nodes for clue journal entries and final synthesis, and
 * completion requiring all three clues plus final synthesis unlock.
 */
export const THREE_CLUE_EXPLORATION_SCENE_FIXTURE: PortableSceneV1 = {
  schemaVersion: 1,
  id: dataId("scnClue00001"),
  accessibleName: "Harbourmaster's Study Mystery",
  accessibleDescription:
    "Explore the harbourmaster's study to uncover three hidden clues and unlock the final shipping investigation report.",
  stage: { width: 1200, height: 720 },
  contentNodes: [
    {
      id: nodeId("cntClueBref1"),
      document: {
        type: "doc",
        content: [
          {
            type: "heading",
            attrs: { level: 2 },
            content: [{ type: "text", text: "Case Briefing: The Missing Schooner" }],
          },
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Search the study for " },
              { type: "text", text: "three physical clues", marks: [{ type: "bold" }] },
              {
                type: "text",
                text: ", then review the Case File to determine why the vessel went off course.",
              },
            ],
          },
        ],
      },
    },
    {
      id: nodeId("cntClueAud01"),
      document: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "Transcript: Two low foghorn blasts followed by a harbour watch bell striking midnight.",
              },
            ],
          },
        ],
      },
    },
    {
      id: nodeId("cntClueOne01"),
      document: {
        type: "doc",
        content: [
          {
            type: "heading",
            attrs: { level: 3 },
            content: [{ type: "text", text: "Clue 1: Torn Cargo Manifest" }],
          },
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Crate #4 contained " },
              { type: "text", text: "unshielded iron ore", marks: [{ type: "bold" }] },
              { type: "text", text: " stowed directly beneath the binnacle." },
            ],
          },
        ],
      },
    },
    {
      id: nodeId("cntClueTwo01"),
      document: {
        type: "doc",
        content: [
          {
            type: "heading",
            attrs: { level: 3 },
            content: [{ type: "text", text: "Clue 2: Brass Compass" }],
          },
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "The needle deviates 18 degrees east whenever brought near ferrous cargo.",
              },
            ],
          },
        ],
      },
    },
    {
      id: nodeId("cntClueThr01"),
      document: {
        type: "doc",
        content: [
          {
            type: "heading",
            attrs: { level: 3 },
            content: [{ type: "text", text: "Clue 3: Altered Tide Ledger" }],
          },
          {
            type: "orderedList",
            attrs: { start: 1 },
            content: [
              {
                type: "listItem",
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Departure logged at 23:40 during ebb tide." }],
                  },
                ],
              },
              {
                type: "listItem",
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Shoal buoy light reported dark at 00:00." }],
                  },
                ],
              },
            ],
          },
        ],
      },
    },
    {
      id: nodeId("cntClueLck01"),
      document: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Case File Incomplete: ", marks: [{ type: "bold" }] },
              {
                type: "text",
                text: "Uncover all three clues in the study before closing the report.",
              },
            ],
          },
        ],
      },
    },
    {
      id: nodeId("cntClueSyn01"),
      document: {
        type: "doc",
        content: [
          {
            type: "heading",
            attrs: { level: 3 },
            content: [{ type: "text", text: "Investigation Solved" }],
          },
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "Unshielded iron ore deflected the ship's brass compass by 18 degrees east during an unlit ebb-tide departure, carrying the schooner onto the outer sandbar.",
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
      id: dataId("varClueOne01"),
      label: "Clue 1 (Cargo Manifest) found",
      initialValue: false,
    },
    {
      kind: "boolean",
      id: dataId("varClueTwo01"),
      label: "Clue 2 (Brass Compass) found",
      initialValue: false,
    },
    {
      kind: "boolean",
      id: dataId("varClueThr01"),
      label: "Clue 3 (Tide Ledger) found",
      initialValue: false,
    },
    {
      kind: "boolean",
      id: dataId("varClueSlv01"),
      label: "Case solved",
      initialValue: false,
    },
  ],
  objects: [
    {
      kind: "content",
      id: dataId("objClueBnr01"),
      accessibleName: "Case briefing",
      contentNodeId: nodeId("cntClueBref1"),
      bounds: { x: 24, y: 16, width: 1152, height: 84 },
      presentation: "banner",
      tone: "neutral",
      initialVisibility: "visible",
    },
    {
      kind: "media",
      mediaType: "image",
      id: dataId("objClueImg01"),
      source: { mode: "external", src: "https://example.test/scenes/harbourmaster-study.png" },
      bounds: { x: 24, y: 116, width: 760, height: 500 },
      fit: "cover",
      decorative: false,
      accessibleName: "Harbourmaster's Study illustration",
      alt: "Dimly lit wooden study with a cluttered writing desk, brass nautical instruments on a chart table, and ledgers on a bookshelf.",
      initialVisibility: "visible",
    },
    {
      kind: "media",
      mediaType: "audio",
      id: dataId("objClueAud01"),
      source: { mode: "managed", mediaId: "media-harbour-watch-bell-audio-v1" },
      bounds: { x: 24, y: 632, width: 320, height: 64 },
      decorative: false,
      accessibleName: "Harbour watch audio recording",
      transcriptContentNodeId: nodeId("cntClueAud01"),
      initialVisibility: "visible",
    },
    {
      kind: "hotspot",
      id: dataId("objClueHot01"),
      accessibleName: "Examine papers on the writing desk",
      accessibleHint: "Inspect the torn manifest",
      geometry: {
        kind: "polygon",
        points: [
          { x: 96, y: 410 },
          { x: 224, y: 398 },
          { x: 240, y: 482 },
          { x: 108, y: 496 },
        ],
      },
      visualStyle: "hit-area",
      tone: "accent",
      initialVisibility: "visible",
    },
    {
      kind: "path",
      id: dataId("objCluePth01"),
      commands: [
        { kind: "move-to", x: 96, y: 410 },
        { kind: "line-to", x: 224, y: 398 },
        { kind: "line-to", x: 240, y: 482 },
        { kind: "line-to", x: 108, y: 496 },
        { kind: "close" },
      ],
      stroke: {
        tone: "success",
        width: 3,
        style: "solid",
        lineCap: "round",
        markerStart: "none",
        markerEnd: "none",
      },
      fill: { tone: "success", opacity: 0.15 },
      decorative: true,
      initialVisibility: "hidden",
    },
    {
      kind: "content",
      id: dataId("objClueCrd01"),
      accessibleName: "Clue 1 journal entry",
      contentNodeId: nodeId("cntClueOne01"),
      bounds: { x: 804, y: 116, width: 372, height: 120 },
      presentation: "card",
      tone: "success",
      initialVisibility: "hidden",
    },
    {
      kind: "group",
      id: dataId("grpClueOne01"),
      decorative: false,
      accessibleName: "Clue 1: Torn Cargo Manifest",
      initialVisibility: "visible",
      childIds: [dataId("objClueHot01"), dataId("objCluePth01"), dataId("objClueCrd01")],
    },
    {
      kind: "hotspot",
      id: dataId("objClueHot02"),
      accessibleName: "Examine brass compass on the chart table",
      geometry: { kind: "ellipse", cx: 430, cy: 365, rx: 46, ry: 34 },
      visualStyle: "ring",
      tone: "warning",
      initialVisibility: "visible",
    },
    {
      kind: "path",
      id: dataId("objCluePth02"),
      commands: [
        { kind: "move-to", x: 384, y: 365 },
        { kind: "quadratic-to", cx: 430, cy: 315, x: 476, y: 365 },
        { kind: "quadratic-to", cx: 430, cy: 415, x: 384, y: 365 },
        { kind: "close" },
      ],
      stroke: {
        tone: "success",
        width: 3,
        style: "solid",
        lineCap: "round",
        markerStart: "none",
        markerEnd: "none",
      },
      decorative: true,
      initialVisibility: "hidden",
    },
    {
      kind: "content",
      id: dataId("objClueCrd02"),
      accessibleName: "Clue 2 journal entry",
      contentNodeId: nodeId("cntClueTwo01"),
      bounds: { x: 804, y: 248, width: 372, height: 120 },
      presentation: "card",
      tone: "success",
      initialVisibility: "hidden",
    },
    {
      kind: "group",
      id: dataId("grpClueTwo01"),
      decorative: false,
      accessibleName: "Clue 2: Brass Compass",
      initialVisibility: "visible",
      childIds: [dataId("objClueHot02"), dataId("objCluePth02"), dataId("objClueCrd02")],
    },
    {
      kind: "hotspot",
      id: dataId("objClueHot03"),
      accessibleName: "Examine leather ledger on the bookshelf",
      geometry: { kind: "rect", bounds: { x: 615, y: 210, width: 112, height: 140 } },
      visualStyle: "hit-area",
      tone: "info",
      initialVisibility: "visible",
    },
    {
      kind: "path",
      id: dataId("objCluePth03"),
      commands: [
        { kind: "move-to", x: 615, y: 210 },
        { kind: "line-to", x: 727, y: 210 },
        { kind: "line-to", x: 727, y: 350 },
        { kind: "line-to", x: 615, y: 350 },
        { kind: "close" },
      ],
      stroke: {
        tone: "success",
        width: 3,
        style: "dashed",
        lineCap: "square",
        markerStart: "none",
        markerEnd: "none",
      },
      decorative: true,
      initialVisibility: "hidden",
    },
    {
      kind: "content",
      id: dataId("objClueCrd03"),
      accessibleName: "Clue 3 journal entry",
      contentNodeId: nodeId("cntClueThr01"),
      bounds: { x: 804, y: 380, width: 372, height: 132 },
      presentation: "card",
      tone: "success",
      initialVisibility: "hidden",
    },
    {
      kind: "group",
      id: dataId("grpClueThr01"),
      decorative: false,
      accessibleName: "Clue 3: Altered Tide Ledger",
      initialVisibility: "visible",
      childIds: [dataId("objClueHot03"), dataId("objCluePth03"), dataId("objClueCrd03")],
    },
    {
      kind: "hotspot",
      id: dataId("objClueLck01"),
      accessibleName: "Review Case File",
      accessibleHint: "Requires all three clues to unlock the final report",
      geometry: { kind: "rect", bounds: { x: 540, y: 632, width: 244, height: 64 } },
      visualStyle: "badge",
      tone: "accent",
      badgeText: "Solve Case",
      initialVisibility: "visible",
    },
    {
      kind: "content",
      id: dataId("objClueHnt01"),
      accessibleName: "Case file locked hint",
      contentNodeId: nodeId("cntClueLck01"),
      bounds: { x: 804, y: 524, width: 372, height: 84 },
      presentation: "callout",
      tone: "warning",
      initialVisibility: "hidden",
    },
    {
      kind: "content",
      id: dataId("objClueSyn01"),
      accessibleName: "Case solved synthesis report",
      contentNodeId: nodeId("cntClueSyn01"),
      bounds: { x: 804, y: 524, width: 372, height: 172 },
      presentation: "card",
      tone: "accent",
      initialVisibility: "hidden",
    },
    {
      kind: "group",
      id: dataId("grpClueEnd01"),
      decorative: false,
      accessibleName: "Case file resolution group",
      initialVisibility: "visible",
      childIds: [dataId("objClueLck01"), dataId("objClueHnt01"), dataId("objClueSyn01")],
    },
  ],
  readingOrder: [
    dataId("objClueBnr01"),
    dataId("objClueImg01"),
    dataId("objClueAud01"),
    dataId("objClueHot01"),
    dataId("objClueCrd01"),
    dataId("objClueHot02"),
    dataId("objClueCrd02"),
    dataId("objClueHot03"),
    dataId("objClueCrd03"),
    dataId("objClueLck01"),
    dataId("objClueHnt01"),
    dataId("objClueSyn01"),
  ],
  triggers: [
    {
      id: dataId("trgClueOne01"),
      when: { kind: "activate", sourceObjectId: dataId("objClueHot01") },
      conditions: [],
      actions: [
        { kind: "set-state", variableId: dataId("varClueOne01"), value: true },
        { kind: "set-visibility", targetObjectId: dataId("objCluePth01"), visibility: "visible" },
        { kind: "set-visibility", targetObjectId: dataId("objClueCrd01"), visibility: "visible" },
        { kind: "set-visibility", targetObjectId: dataId("objClueHnt01"), visibility: "hidden" },
        { kind: "focus", targetObjectId: dataId("objClueCrd01") },
        { kind: "announce", message: "Clue 1 found: Torn Cargo Manifest.", politeness: "polite" },
      ],
    },
    {
      id: dataId("trgClueTwo01"),
      when: { kind: "activate", sourceObjectId: dataId("objClueHot02") },
      conditions: [],
      actions: [
        { kind: "set-state", variableId: dataId("varClueTwo01"), value: true },
        { kind: "set-visibility", targetObjectId: dataId("objCluePth02"), visibility: "visible" },
        { kind: "set-visibility", targetObjectId: dataId("objClueCrd02"), visibility: "visible" },
        { kind: "set-visibility", targetObjectId: dataId("objClueHnt01"), visibility: "hidden" },
        { kind: "focus", targetObjectId: dataId("objClueCrd02") },
        { kind: "announce", message: "Clue 2 found: Brass Compass.", politeness: "polite" },
      ],
    },
    {
      id: dataId("trgClueThr01"),
      when: { kind: "activate", sourceObjectId: dataId("objClueHot03") },
      conditions: [],
      actions: [
        { kind: "set-state", variableId: dataId("varClueThr01"), value: true },
        { kind: "set-visibility", targetObjectId: dataId("objCluePth03"), visibility: "visible" },
        { kind: "set-visibility", targetObjectId: dataId("objClueCrd03"), visibility: "visible" },
        { kind: "set-visibility", targetObjectId: dataId("objClueHnt01"), visibility: "hidden" },
        { kind: "focus", targetObjectId: dataId("objClueCrd03") },
        { kind: "announce", message: "Clue 3 found: Altered Tide Ledger.", politeness: "polite" },
      ],
    },
    {
      id: dataId("trgClueLck01"),
      when: { kind: "activate", sourceObjectId: dataId("objClueLck01") },
      conditions: [{ kind: "state-not-equals", variableId: dataId("varClueOne01"), value: true }],
      actions: [
        { kind: "set-visibility", targetObjectId: dataId("objClueHnt01"), visibility: "visible" },
        { kind: "focus", targetObjectId: dataId("objClueHnt01") },
        {
          kind: "announce",
          message: "Keep searching: all three clues are required to unlock the Case File.",
          politeness: "polite",
        },
      ],
    },
    {
      id: dataId("trgClueLck02"),
      when: { kind: "activate", sourceObjectId: dataId("objClueLck01") },
      conditions: [{ kind: "state-not-equals", variableId: dataId("varClueTwo01"), value: true }],
      actions: [
        { kind: "set-visibility", targetObjectId: dataId("objClueHnt01"), visibility: "visible" },
        { kind: "focus", targetObjectId: dataId("objClueHnt01") },
        {
          kind: "announce",
          message: "Keep searching: all three clues are required to unlock the Case File.",
          politeness: "polite",
        },
      ],
    },
    {
      id: dataId("trgClueLck03"),
      when: { kind: "activate", sourceObjectId: dataId("objClueLck01") },
      conditions: [{ kind: "state-not-equals", variableId: dataId("varClueThr01"), value: true }],
      actions: [
        { kind: "set-visibility", targetObjectId: dataId("objClueHnt01"), visibility: "visible" },
        { kind: "focus", targetObjectId: dataId("objClueHnt01") },
        {
          kind: "announce",
          message: "Keep searching: all three clues are required to unlock the Case File.",
          politeness: "polite",
        },
      ],
    },
    {
      id: dataId("trgClueSlv01"),
      when: { kind: "activate", sourceObjectId: dataId("objClueLck01") },
      conditions: [
        { kind: "state-equals", variableId: dataId("varClueOne01"), value: true },
        { kind: "state-equals", variableId: dataId("varClueTwo01"), value: true },
        { kind: "state-equals", variableId: dataId("varClueThr01"), value: true },
      ],
      actions: [
        { kind: "set-state", variableId: dataId("varClueSlv01"), value: true },
        { kind: "set-visibility", targetObjectId: dataId("objClueHnt01"), visibility: "hidden" },
        { kind: "set-visibility", targetObjectId: dataId("objClueSyn01"), visibility: "visible" },
        { kind: "emphasize", targetObjectId: dataId("objClueSyn01"), effect: "pulse" },
        { kind: "focus", targetObjectId: dataId("objClueSyn01") },
        {
          kind: "announce",
          message: "Case solved! Final investigation report unlocked.",
          politeness: "assertive",
        },
      ],
    },
  ],
  completion: {
    rule: {
      kind: "all-of",
      rules: [
        { kind: "state-equals", variableId: dataId("varClueOne01"), value: true },
        { kind: "state-equals", variableId: dataId("varClueTwo01"), value: true },
        { kind: "state-equals", variableId: dataId("varClueThr01"), value: true },
        { kind: "state-equals", variableId: dataId("varClueSlv01"), value: true },
      ],
    },
    announcement: "Mystery complete! You uncovered all three clues and solved the case.",
  },
};

export const THREE_CLUE_PARTIAL_STATE_FIXTURE: PortableSceneLearnerStateV1 = {
  schemaVersion: 1,
  sceneId: dataId("scnClue00001"),
  variables: {
    varClueOne01: true,
    varClueTwo01: true,
    varClueThr01: false,
    varClueSlv01: false,
  },
  visibilityOverrides: {
    objCluePth01: "visible",
    objClueCrd01: "visible",
    objCluePth02: "visible",
    objClueCrd02: "visible",
  },
  emphasizedObjectIds: [],
  focusedObjectId: dataId("objClueCrd02"),
  completed: false,
};

export const THREE_CLUE_SOLVED_STATE_FIXTURE: PortableSceneLearnerStateV1 = {
  schemaVersion: 1,
  sceneId: dataId("scnClue00001"),
  variables: {
    varClueOne01: true,
    varClueTwo01: true,
    varClueThr01: true,
    varClueSlv01: true,
  },
  visibilityOverrides: {
    objCluePth01: "visible",
    objClueCrd01: "visible",
    objCluePth02: "visible",
    objClueCrd02: "visible",
    objCluePth03: "visible",
    objClueCrd03: "visible",
    objClueHnt01: "hidden",
    objClueSyn01: "visible",
  },
  emphasizedObjectIds: [dataId("objClueSyn01")],
  focusedObjectId: dataId("objClueSyn01"),
  completed: true,
};

/**
 * Positive Fixture 3: New Configuration Built Solely From Existing Primitives
 * ("Hydroelectric Spillway Fault-Isolation Console")
 *
 * Proves that the closed primitive set composes into a third distinct
 * configuration — an interactive engineering layer-switching and sequential
 * fault-isolation console — using enum + integer state variables, toggleable
 * path/content layer groups, conditional interlocking controls, and
 * `state-at-least` + `at-least-count` + `object-visible` completion without
 * adding any new schema primitive.
 */
export const FAULT_ISOLATION_WALKTHROUGH_SCENE_FIXTURE: PortableSceneV1 = {
  schemaVersion: 1,
  id: dataId("scnFlt000001"),
  accessibleName: "Hydroelectric Spillway Fault-Isolation Console",
  accessibleDescription:
    "Interactive spillway schematic for switching flow into bypass mode and safely isolating the intake gate during a turbine fault.",
  stage: { width: 1000, height: 600 },
  contentNodes: [
    {
      id: nodeId("cntFltIntr01"),
      document: {
        type: "doc",
        content: [
          {
            type: "heading",
            attrs: { level: 2 },
            content: [{ type: "text", text: "Spillway Fault Isolation Procedure" }],
          },
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Divert water to the spillway bypass " },
              { type: "text", text: "before", marks: [{ type: "underline" }] },
              { type: "text", text: " isolating the main intake gate." },
            ],
          },
        ],
      },
    },
    {
      id: nodeId("cntFltNrm001"),
      document: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Mode: Normal Flow. ", marks: [{ type: "bold" }] },
              { type: "text", text: "Water is routing through the main penstock turbine." },
            ],
          },
        ],
      },
    },
    {
      id: nodeId("cntFltByp001"),
      document: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Mode: Spillway Bypass Active. ", marks: [{ type: "bold" }] },
              {
                type: "text",
                text: "Main penstock pressure relieved; intake gate may now be isolated.",
              },
            ],
          },
        ],
      },
    },
    {
      id: nodeId("cntFltRsl001"),
      document: {
        type: "doc",
        content: [
          {
            type: "heading",
            attrs: { level: 3 },
            content: [{ type: "text", text: "Fault Safely Isolated" }],
          },
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "Bypass channel is carrying reservoir outflow and the turbine chamber is depressurised for maintenance.",
              },
            ],
          },
        ],
      },
    },
  ],
  stateVariables: [
    {
      kind: "enum",
      id: dataId("varFltMode01"),
      label: "Operating mode",
      allowedValues: ["normal", "bypass", "isolated"],
      initialValue: "normal",
    },
    {
      kind: "integer",
      id: dataId("varFltChk001"),
      label: "Diagnostic steps executed",
      min: 0,
      max: 10,
      initialValue: 0,
    },
    {
      kind: "boolean",
      id: dataId("varFltByp001"),
      label: "Spillway bypass engaged",
      initialValue: false,
    },
    {
      kind: "boolean",
      id: dataId("varFltIso001"),
      label: "Intake gate isolated",
      initialValue: false,
    },
  ],
  objects: [
    {
      kind: "content",
      id: dataId("objFltBnr001"),
      accessibleName: "Fault-isolation procedure banner",
      contentNodeId: nodeId("cntFltIntr01"),
      bounds: { x: 24, y: 16, width: 952, height: 80 },
      presentation: "banner",
      tone: "neutral",
      initialVisibility: "visible",
    },
    {
      kind: "media",
      mediaType: "image",
      id: dataId("objFltImg001"),
      source: { mode: "managed", mediaId: "media-hydro-spillway-schematic-v1" },
      bounds: { x: 24, y: 112, width: 620, height: 360 },
      fit: "contain",
      decorative: false,
      accessibleName: "Hydroelectric spillway schematic",
      alt: "Cutaway schematic of a hydroelectric dam showing reservoir intake gate, main penstock turbine, and upper spillway bypass channel.",
      initialVisibility: "visible",
    },
    {
      kind: "path",
      id: dataId("objFltPth001"),
      accessibleName: "Normal turbine flow path",
      commands: [
        { kind: "move-to", x: 80, y: 310 },
        { kind: "line-to", x: 320, y: 310 },
        { kind: "line-to", x: 560, y: 380 },
      ],
      stroke: {
        tone: "info",
        width: 6,
        style: "solid",
        lineCap: "round",
        markerStart: "none",
        markerEnd: "arrow",
      },
      decorative: false,
      initialVisibility: "visible",
    },
    {
      kind: "content",
      id: dataId("objFltCrd001"),
      accessibleName: "Normal flow telemetry",
      contentNodeId: nodeId("cntFltNrm001"),
      bounds: { x: 664, y: 112, width: 312, height: 112 },
      presentation: "callout",
      tone: "info",
      initialVisibility: "visible",
    },
    {
      kind: "group",
      id: dataId("grpFltNrm001"),
      decorative: false,
      accessibleName: "Normal flow layer",
      initialVisibility: "visible",
      childIds: [dataId("objFltPth001"), dataId("objFltCrd001")],
    },
    {
      kind: "path",
      id: dataId("objFltPth002"),
      accessibleName: "Spillway bypass flow path",
      commands: [
        { kind: "move-to", x: 80, y: 240 },
        { kind: "quadratic-to", cx: 320, cy: 170, x: 580, y: 260 },
      ],
      stroke: {
        tone: "warning",
        width: 6,
        style: "dashed",
        lineCap: "round",
        markerStart: "none",
        markerEnd: "arrow",
      },
      decorative: false,
      initialVisibility: "hidden",
    },
    {
      kind: "content",
      id: dataId("objFltCrd002"),
      accessibleName: "Spillway bypass telemetry",
      contentNodeId: nodeId("cntFltByp001"),
      bounds: { x: 664, y: 240, width: 312, height: 112 },
      presentation: "callout",
      tone: "warning",
      initialVisibility: "hidden",
    },
    {
      kind: "group",
      id: dataId("grpFltByp001"),
      decorative: false,
      accessibleName: "Spillway bypass layer",
      initialVisibility: "hidden",
      childIds: [dataId("objFltPth002"), dataId("objFltCrd002")],
    },
    {
      kind: "hotspot",
      id: dataId("objFltSwt001"),
      accessibleName: "Engage Spillway Bypass",
      geometry: { kind: "rect", bounds: { x: 24, y: 492, width: 296, height: 76 } },
      visualStyle: "badge",
      tone: "warning",
      badgeText: "1. Bypass",
      initialVisibility: "visible",
    },
    {
      kind: "hotspot",
      id: dataId("objFltSwt002"),
      accessibleName: "Isolate Intake Gate",
      geometry: { kind: "rect", bounds: { x: 348, y: 492, width: 296, height: 76 } },
      visualStyle: "badge",
      tone: "danger",
      badgeText: "2. Isolate",
      initialVisibility: "visible",
    },
    {
      kind: "content",
      id: dataId("objFltRsl001"),
      accessibleName: "Fault isolated confirmation",
      contentNodeId: nodeId("cntFltRsl001"),
      bounds: { x: 664, y: 368, width: 312, height: 200 },
      presentation: "card",
      tone: "success",
      initialVisibility: "hidden",
    },
  ],
  readingOrder: [
    dataId("objFltBnr001"),
    dataId("objFltImg001"),
    dataId("objFltPth001"),
    dataId("objFltCrd001"),
    dataId("objFltPth002"),
    dataId("objFltCrd002"),
    dataId("objFltSwt001"),
    dataId("objFltSwt002"),
    dataId("objFltRsl001"),
  ],
  triggers: [
    {
      id: dataId("trgFltByp001"),
      when: { kind: "activate", sourceObjectId: dataId("objFltSwt001") },
      conditions: [{ kind: "state-equals", variableId: dataId("varFltMode01"), value: "normal" }],
      actions: [
        { kind: "set-state", variableId: dataId("varFltMode01"), value: "bypass" },
        { kind: "set-state", variableId: dataId("varFltByp001"), value: true },
        { kind: "increment-counter", variableId: dataId("varFltChk001"), delta: 1 },
        { kind: "set-visibility", targetObjectId: dataId("grpFltNrm001"), visibility: "hidden" },
        { kind: "set-visibility", targetObjectId: dataId("grpFltByp001"), visibility: "visible" },
        { kind: "set-visibility", targetObjectId: dataId("objFltPth002"), visibility: "visible" },
        { kind: "set-visibility", targetObjectId: dataId("objFltCrd002"), visibility: "visible" },
        { kind: "focus", targetObjectId: dataId("objFltCrd002") },
        {
          kind: "announce",
          message: "Spillway bypass engaged. Intake gate isolation is now safe.",
          politeness: "polite",
        },
      ],
    },
    {
      id: dataId("trgFltIso001"),
      when: { kind: "activate", sourceObjectId: dataId("objFltSwt002") },
      conditions: [
        { kind: "state-equals", variableId: dataId("varFltMode01"), value: "bypass" },
        { kind: "state-at-least", variableId: dataId("varFltChk001"), value: 1 },
      ],
      actions: [
        { kind: "set-state", variableId: dataId("varFltMode01"), value: "isolated" },
        { kind: "set-state", variableId: dataId("varFltIso001"), value: true },
        { kind: "increment-counter", variableId: dataId("varFltChk001"), delta: 1 },
        { kind: "set-visibility", targetObjectId: dataId("objFltRsl001"), visibility: "visible" },
        { kind: "emphasize", targetObjectId: dataId("objFltRsl001"), effect: "outline" },
        { kind: "focus", targetObjectId: dataId("objFltRsl001") },
        {
          kind: "announce",
          message: "Intake gate isolated. Turbine chamber is safe for maintenance.",
          politeness: "assertive",
        },
      ],
    },
  ],
  completion: {
    rule: {
      kind: "all-of",
      rules: [
        { kind: "state-at-least", variableId: dataId("varFltChk001"), value: 2 },
        {
          kind: "at-least-count",
          count: 2,
          rules: [
            { kind: "state-equals", variableId: dataId("varFltByp001"), value: true },
            { kind: "state-equals", variableId: dataId("varFltIso001"), value: true },
            { kind: "state-equals", variableId: dataId("varFltMode01"), value: "isolated" },
          ],
        },
        { kind: "object-visible", targetObjectId: dataId("objFltRsl001") },
      ],
    },
    announcement: "Fault-isolation procedure completed safely.",
  },
};

export const FAULT_ISOLATION_COMPLETED_STATE_FIXTURE: PortableSceneLearnerStateV1 = {
  schemaVersion: 1,
  sceneId: dataId("scnFlt000001"),
  variables: {
    varFltMode01: "isolated",
    varFltChk001: 2,
    varFltByp001: true,
    varFltIso001: true,
  },
  visibilityOverrides: {
    grpFltNrm001: "hidden",
    grpFltByp001: "visible",
    objFltPth002: "visible",
    objFltCrd002: "visible",
    objFltRsl001: "visible",
  },
  emphasizedObjectIds: [dataId("objFltRsl001")],
  focusedObjectId: dataId("objFltRsl001"),
  completed: true,
};

export function requireFixtureValue<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing required fixture value.");
  return value;
}

/**
 * Minimal valid baseline used to construct focused negative fixtures.
 */
export function createMinimalValidSceneFixture(): PortableSceneV1 {
  return {
    schemaVersion: 1,
    id: dataId("scnMin000001"),
    accessibleName: "Minimal Valid Scene",
    accessibleDescription:
      "A minimal portable scene containing one image, one hotspot, and one content panel.",
    stage: { width: 800, height: 600 },
    contentNodes: [
      {
        id: nodeId("cntMinNote01"),
        document: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "Inspectable detail note." }],
            },
          ],
        },
      },
    ],
    stateVariables: [
      {
        kind: "boolean",
        id: dataId("varMinDone01"),
        label: "Inspected",
        initialValue: false,
      },
    ],
    objects: [
      {
        kind: "media",
        mediaType: "image",
        id: dataId("objMinImg001"),
        source: { mode: "managed", mediaId: "media-minimal-base-v1" },
        bounds: { x: 0, y: 0, width: 500, height: 600 },
        fit: "contain",
        decorative: false,
        accessibleName: "Reference diagram",
        alt: "Reference diagram image.",
        initialVisibility: "visible",
      },
      {
        kind: "hotspot",
        id: dataId("objMinHot001"),
        accessibleName: "Inspect detail",
        geometry: { kind: "ellipse", cx: 200, cy: 200, rx: 24, ry: 24 },
        visualStyle: "pin",
        tone: "accent",
        initialVisibility: "visible",
      },
      {
        kind: "content",
        id: dataId("objMinCrd001"),
        accessibleName: "Detail panel",
        contentNodeId: nodeId("cntMinNote01"),
        bounds: { x: 520, y: 40, width: 260, height: 180 },
        presentation: "card",
        tone: "accent",
        initialVisibility: "hidden",
      },
    ],
    readingOrder: [dataId("objMinImg001"), dataId("objMinHot001"), dataId("objMinCrd001")],
    triggers: [
      {
        id: dataId("trgMinAct001"),
        when: { kind: "activate", sourceObjectId: dataId("objMinHot001") },
        conditions: [],
        actions: [
          { kind: "set-visibility", targetObjectId: dataId("objMinCrd001"), visibility: "visible" },
          { kind: "set-state", variableId: dataId("varMinDone01"), value: true },
        ],
      },
    ],
    completion: {
      rule: { kind: "state-equals", variableId: dataId("varMinDone01"), value: true },
    },
  };
}

/** A fresh wire fixture with editable fields for rejection tests. */
export function createPortableSceneInputFixture(scene = createMinimalValidSceneFixture()) {
  const copy = structuredClone(scene);
  const completion: { rule: unknown } = copy.completion;
  return {
    ...copy,
    objects: copy.objects.map((object): Record<string, unknown> => ({ ...object })),
    contentNodes: copy.contentNodes.map((node): { id: string; document: unknown } => node),
    stateVariables: copy.stateVariables.map((variable): Record<string, unknown> => variable),
    readingOrder: copy.readingOrder.map((id): string => id),
    triggers: copy.triggers.map(
      (
        trigger,
      ): {
        id: string;
        when: Record<string, unknown>;
        actions: unknown[];
        conditions: unknown[];
      } => trigger,
    ),
    completion,
  };
}

function minimalFixtureText(scene: ReturnType<typeof createMinimalValidSceneFixture>) {
  const node = requireFixtureValue(scene.contentNodes[0]);
  const paragraph = requireFixtureValue(node.document.content[0]);
  if (paragraph.type !== "paragraph") throw new Error("Expected fixture paragraph.");
  const text = requireFixtureValue(paragraph.content?.[0]);
  if (text.type !== "text") throw new Error("Expected fixture text.");
  return text;
}

/**
 * Negative Fixture Builders — each targets a specific contract invariant, plus
 * a compound multi-defect fixture proving independent diagnostic collection.
 */
export const PORTABLE_SCENE_NEGATIVE_FIXTURES = {
  unknownAction(): unknown {
    const scene = createPortableSceneInputFixture();
    const triggers = scene.triggers;
    requireFixtureValue(triggers[0]).actions = [
      { kind: "run-script", targetObjectId: "objMinCrd001", code: "alert(1)" },
    ];
    return scene;
  },

  executableScriptInProse(): unknown {
    const scene = createMinimalValidSceneFixture();
    minimalFixtureText(scene).text = "Look here <script>window.alert('xss')</script>";
    return scene;
  },

  rawHtmlInAccessibleText(): unknown {
    const scene = createPortableSceneInputFixture();
    scene.accessibleDescription = '<div class="card"><strong>Raw HTML</strong> description</div>';
    return scene;
  },

  rawSvgMarkupInPathAndText(): unknown {
    const scene = createPortableSceneInputFixture();
    const objects = scene.objects;
    objects.push({
      kind: "path",
      id: "objMinSvg001",
      d: "M 0 0 L 100 100",
      commands: [
        { kind: "move-to", x: 10, y: 10 },
        { kind: "line-to", x: 100, y: 100 },
      ],
      stroke: {
        tone: "accent",
        width: 2,
        style: "solid",
        lineCap: "round",
        markerStart: "none",
        markerEnd: "none",
      },
      decorative: false,
      accessibleName: "<svg><path d='M0 0 L10 10'/></svg>",
      initialVisibility: "visible",
    });
    return scene;
  },

  unsafeUrlSchemes(): unknown {
    const base = createMinimalValidSceneFixture();
    minimalFixtureText(base).marks = [{ type: "link", attrs: { href: "javascript:alert(1)" } }];
    const scene = createPortableSceneInputFixture(base);
    requireFixtureValue(scene.objects[0]).source = {
      mode: "external",
      src: "data:image/svg+xml,<svg onload=alert(1)/>",
    };
    return scene;
  },

  disallowedContentNodeAndMark(): unknown {
    const scene = createPortableSceneInputFixture();
    requireFixtureValue(scene.contentNodes[0]).document = {
      type: "doc",
      content: [
        { type: "rawHtml", html: "<iframe src='https://evil.test'></iframe>" },
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "Styled text",
              marks: [{ type: "style", attrs: { css: "color:red" } }],
            },
          ],
        },
      ],
    };
    return scene;
  },

  unboundedGeometry(): unknown {
    const scene = createPortableSceneInputFixture();
    const objects = scene.objects;
    // Overflowing bounds: x + width = 850 > stage.width (800)
    requireFixtureValue(objects[2]).bounds = { x: 600, y: 40, width: 250, height: 180 };
    // Overflowing ellipse: cx - rx = -10 < 0
    requireFixtureValue(objects[1]).geometry = { kind: "ellipse", cx: 10, cy: 200, rx: 20, ry: 20 };
    // Overflowing path control point & stroke width
    objects.push({
      kind: "path",
      id: "objMinPth001",
      commands: [
        { kind: "move-to", x: 10, y: 10 },
        { kind: "cubic-to", cx1: 1200, cy1: -50, cx2: 400, cy2: 300, x: 500, y: 700 },
      ],
      stroke: {
        tone: "accent",
        width: 120,
        style: "solid",
        lineCap: "round",
        markerStart: "none",
        markerEnd: "none",
      },
      decorative: true,
      initialVisibility: "visible",
    });
    return scene;
  },

  groupCycleDirectAndIndirect(): unknown {
    const scene = createPortableSceneInputFixture();
    const objects = scene.objects;
    objects.push(
      {
        kind: "group",
        id: "grpCycSelf01",
        decorative: false,
        accessibleName: "Self-referencing group",
        initialVisibility: "visible",
        childIds: ["grpCycSelf01"],
      },
      {
        kind: "group",
        id: "grpCycA00001",
        decorative: false,
        accessibleName: "Cycle group A",
        initialVisibility: "visible",
        childIds: ["grpCycB00001"],
      },
      {
        kind: "group",
        id: "grpCycB00001",
        decorative: false,
        accessibleName: "Cycle group B",
        initialVisibility: "visible",
        childIds: ["grpCycA00001"],
      },
    );
    return scene;
  },

  duplicateIds(): unknown {
    const scene = createPortableSceneInputFixture();
    const objects = scene.objects;
    objects.push({
      kind: "hotspot",
      id: "objMinHot001",
      accessibleName: "Duplicate hotspot",
      geometry: { kind: "rect", bounds: { x: 20, y: 20, width: 40, height: 40 } },
      visualStyle: "pin",
      tone: "info",
      initialVisibility: "visible",
    });
    const readingOrder = scene.readingOrder;
    readingOrder.push("objMinHot001");
    return scene;
  },

  orphanTargets(): unknown {
    const scene = createPortableSceneInputFixture();
    const objects = scene.objects;
    requireFixtureValue(objects[2]).contentNodeId = "cntMissing01";
    const readingOrder = scene.readingOrder;
    readingOrder.push("objMissing01");
    const triggers = scene.triggers;
    requireFixtureValue(triggers[0]).actions.push(
      { kind: "set-visibility", targetObjectId: "objMissing02", visibility: "visible" },
      { kind: "set-state", variableId: "varMissing01", value: true },
    );
    scene.completion = {
      rule: { kind: "object-visible", targetObjectId: "objMissing03" },
    };
    return scene;
  },

  missingAlternatives(): unknown {
    const scene = createPortableSceneInputFixture();
    scene.accessibleDescription = "   ";
    const objects = scene.objects;
    // Non-decorative image missing alt
    delete requireFixtureValue(objects[0]).alt;
    // Add audio missing transcript
    objects.push({
      kind: "media",
      mediaType: "audio",
      id: "objMinAud001",
      source: { mode: "managed", mediaId: "media-audio-no-transcript" },
      bounds: { x: 10, y: 520, width: 200, height: 60 },
      decorative: false,
      accessibleName: "Clip without transcript",
      initialVisibility: "visible",
    });
    // Interactive hotspot omitted from readingOrder
    scene.readingOrder = ["objMinImg001", "objMinCrd001"];
    return scene;
  },

  smuggledLearnerStateOnAuthoredScene(): unknown {
    return {
      ...createMinimalValidSceneFixture(),
      learnerState: { completed: true },
      completed: true,
    };
  },

  unsupportedSchemaVersion(): unknown {
    return { ...createMinimalValidSceneFixture(), schemaVersion: 2 };
  },

  /**
   * Compound fixture containing all seven core rejection classes at once to
   * prove the validator accumulates independently actionable diagnostics
   * without short-circuiting on the first failure.
   */
  compoundMultiDefect(): unknown {
    const scene = createPortableSceneInputFixture();
    const objects = scene.objects;
    const triggers = scene.triggers;

    // 1. Missing alternative: remove alt on informative image
    delete requireFixtureValue(objects[0]).alt;
    // 2. Unbounded geometry: overflow card beyond stage.width (800)
    requireFixtureValue(objects[2]).bounds = { x: 700, y: 40, width: 200, height: 180 };
    // 3. Executable content: script tag in accessibleDescription
    scene.accessibleDescription = "Scene <script>alert(1)</script>";
    // 4. Duplicate ID + 5. Group cycle
    objects.push(
      {
        kind: "hotspot",
        id: "objMinHot001",
        accessibleName: "Colliding hotspot",
        geometry: { kind: "rect", bounds: { x: 20, y: 20, width: 40, height: 40 } },
        visualStyle: "pin",
        tone: "info",
        initialVisibility: "visible",
      },
      {
        kind: "group",
        id: "grpCmpA00001",
        decorative: false,
        accessibleName: "Compound Cycle A",
        initialVisibility: "visible",
        childIds: ["grpCmpB00001"],
      },
      {
        kind: "group",
        id: "grpCmpB00001",
        decorative: false,
        accessibleName: "Compound Cycle B",
        initialVisibility: "visible",
        childIds: ["grpCmpA00001"],
      },
    );
    // 6. Unknown action + 7. Orphan target
    requireFixtureValue(triggers[0]).actions.push(
      { kind: "execute-eval", payload: "1+1" },
      { kind: "set-visibility", targetObjectId: "objGhost0001", visibility: "visible" },
    );

    return scene;
  },
} as const;
