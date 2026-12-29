import {
  EmbeddedDataIdSchema,
  EmbeddedNodeIdSchema,
  type EmbeddedDataId,
  type EmbeddedNodeId,
  type PortableSceneMotionTrackV1,
  type PortableSceneV1,
} from "@scaffold/contracts";

import type { MediaPort } from "@/host/ports/media";
import { compilePortableScene, type CompiledPortableSceneProgram } from "@/scene/model";
import type { CompiledInternalClockSurfaceTimeline } from "@/runtime/presentation/compiled-presentation-program";
import type { PresentationPlaybackClockSource } from "@/runtime/presentation/presentation-monotonic-clock";
import { createPresentationPlaybackSession } from "@/runtime/presentation/presentation-playback-session";

export function createTestPlaybackSession(durationMs = 1000) {
  let currentMs = 0;
  const listeners = new Set<() => void>();
  const clock: PresentationPlaybackClockSource & { advanceBy(deltaMs: number): void } = {
    nowMs: () => currentMs,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    advanceBy(deltaMs: number) {
      currentMs += deltaMs;
      for (const listener of [...listeners]) listener();
    },
  };
  const timeline: CompiledInternalClockSurfaceTimeline = Object.freeze({
    surfaceId: EmbeddedNodeIdSchema.parse("srfSlide0001"),
    durationMs,
    transition: null,
    layerTracks: Object.freeze([]),
    layerTrackByOwnerId: new Map(),
    cues: Object.freeze([]),
    waits: Object.freeze([]),
    visualProgram: Object.freeze({
      surfaceId: EmbeddedNodeIdSchema.parse("srfSlide0001"),
      durationMs,
      targetById: new Map(),
      segments: Object.freeze([]),
    }),
  });
  const session = createPresentationPlaybackSession({
    timeline,
    monotonicClock: clock,
    cueExecutor: { execute: async () => ({ kind: "succeeded" as const }) },
    gatePort: { waitUntilSatisfied: () => Promise.resolve() },
    autoAdvance: false,
  });
  return { clock, session };
}

const dataId = (id: string): EmbeddedDataId => EmbeddedDataIdSchema.parse(id);
const nodeId = (id: string): EmbeddedNodeId => EmbeddedNodeIdSchema.parse(id);

export const TEST_IMAGE_DATA_URL =
  "data:image/svg+xml,%3Csvg%20xmlns%3D'http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg'%20width%3D'600'%20height%3D'400'%3E%3Crect%20width%3D'600'%20height%3D'400'%20fill%3D'%23e6f2ec'%2F%3E%3Ccircle%20cx%3D'180'%20cy%3D'160'%20r%3D'45'%20fill%3D'%234c6ef5'%2F%3E%3C%2Fsvg%3E";

// Minimal 1-sample silent PCM WAV data URL so real browsers load metadata without network I/O.
export const TEST_AUDIO_DATA_URL =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAACJWAAACABAAZGF0YQAAAAA=";

export function createTestMediaPort(
  overrides: Readonly<Record<string, string | Error>> = {},
): MediaPort {
  return {
    resolve: async (mediaId: string) => {
      const configured = overrides[mediaId];
      if (configured instanceof Error) {
        throw configured;
      }
      if (typeof configured === "string") {
        return configured;
      }
      if (mediaId.includes("audio")) {
        return TEST_AUDIO_DATA_URL;
      }
      return TEST_IMAGE_DATA_URL;
    },
    upload: async () => {
      throw new Error("Upload is not used in learner scene runtime tests.");
    },
  };
}

export const DIAGRAM_IDS = {
  scene: dataId("scnDiag00001"),
  banner: dataId("objDiagBnr01"),
  image: dataId("objDiagImg01"),
  pinNucleus: dataId("objDiagPin01"),
  pathNucleus: dataId("objDiagPth01"),
  cardNucleus: dataId("objDiagCrd01"),
  groupNucleus: dataId("grpDiagNuc01"),
  pinMito: dataId("objDiagPin02"),
  pathMito: dataId("objDiagPth02"),
  cardMito: dataId("objDiagCrd02"),
  groupMito: dataId("grpDiagMit01"),
  pinChloro: dataId("objDiagPin03"),
  pathChloro: dataId("objDiagPth03"),
  cardChloro: dataId("objDiagCrd03"),
  groupChloro: dataId("grpDiagChl01"),
} as const;

export const CLUE_IDS = {
  scene: dataId("scnClue00001"),
  banner: dataId("objClueBnr01"),
  image: dataId("objClueImg01"),
  audio: dataId("objClueAud01"),
  hotspot1: dataId("objClueHot01"),
  path1: dataId("objCluePth01"),
  card1: dataId("objClueCrd01"),
  hotspot2: dataId("objClueHot02"),
  path2: dataId("objCluePth02"),
  card2: dataId("objClueCrd02"),
  hotspot3: dataId("objClueHot03"),
  path3: dataId("objCluePth03"),
  card3: dataId("objClueCrd03"),
  lock: dataId("objClueLck01"),
  hint: dataId("objClueHnt01"),
  synthesis: dataId("objClueSyn01"),
} as const;

export function createLabelledDiagramFixture(
  options: { readonly motionTracks?: PortableSceneMotionTrackV1[] } = {},
): PortableSceneV1 {
  return {
    schemaVersion: 1,
    id: DIAGRAM_IDS.scene,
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
              attrs: { level: 3 },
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
                  text: "Cross-sectional illustration of a plant cell showing a nucleus, mitochondrion, and chloroplast.",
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
                { type: "text", text: " and coordinates transcription." },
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
                        { type: "text", text: " through cellular respiration." },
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
              content: [{ type: "text", text: "Captures light energy to drive photosynthesis." }],
            },
          ],
        },
      },
    ],
    stateVariables: [
      {
        kind: "boolean",
        id: dataId("varDiagNuc01"),
        label: "Nucleus inspected",
        initialValue: false,
      },
      {
        kind: "boolean",
        id: dataId("varDiagMit01"),
        label: "Mitochondrion inspected",
        initialValue: false,
      },
      {
        kind: "boolean",
        id: dataId("varDiagChl01"),
        label: "Chloroplast inspected",
        initialValue: false,
      },
    ],
    objects: [
      {
        kind: "content",
        id: DIAGRAM_IDS.banner,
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
        id: DIAGRAM_IDS.image,
        source: { mode: "managed", mediaId: "media-plant-cell-cross-section-v1" },
        bounds: { x: 24, y: 116, width: 600, height: 500 },
        fit: "contain",
        decorative: false,
        accessibleName: "Plant cell diagram",
        alt: "Cross-sectional diagram of a plant cell showing nucleus, mitochondria, and chloroplasts.",
        longDescriptionContentNodeId: nodeId("cntDiagDesc1"),
        initialVisibility: "visible",
      },
      {
        kind: "hotspot",
        id: DIAGRAM_IDS.pinNucleus,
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
        id: DIAGRAM_IDS.pathNucleus,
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
        id: DIAGRAM_IDS.cardNucleus,
        accessibleName: "Nucleus explanation",
        contentNodeId: nodeId("cntDiagNuc01"),
        bounds: { x: 648, y: 120, width: 328, height: 152 },
        presentation: "callout",
        tone: "accent",
        initialVisibility: "hidden",
      },
      {
        kind: "group",
        id: DIAGRAM_IDS.groupNucleus,
        decorative: false,
        accessibleName: "Nucleus callout group",
        initialVisibility: "visible",
        childIds: [DIAGRAM_IDS.pinNucleus, DIAGRAM_IDS.pathNucleus, DIAGRAM_IDS.cardNucleus],
      },
      {
        kind: "hotspot",
        id: DIAGRAM_IDS.pinMito,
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
        id: DIAGRAM_IDS.pathMito,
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
        id: DIAGRAM_IDS.cardMito,
        accessibleName: "Mitochondrion explanation",
        contentNodeId: nodeId("cntDiagMit01"),
        bounds: { x: 648, y: 288, width: 328, height: 152 },
        presentation: "callout",
        tone: "info",
        initialVisibility: "hidden",
      },
      {
        kind: "group",
        id: DIAGRAM_IDS.groupMito,
        decorative: false,
        accessibleName: "Mitochondrion callout group",
        initialVisibility: "visible",
        childIds: [DIAGRAM_IDS.pinMito, DIAGRAM_IDS.pathMito, DIAGRAM_IDS.cardMito],
      },
      {
        kind: "hotspot",
        id: DIAGRAM_IDS.pinChloro,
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
        id: DIAGRAM_IDS.pathChloro,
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
        id: DIAGRAM_IDS.cardChloro,
        accessibleName: "Chloroplast explanation",
        contentNodeId: nodeId("cntDiagChl01"),
        bounds: { x: 648, y: 456, width: 328, height: 160 },
        presentation: "callout",
        tone: "success",
        initialVisibility: "hidden",
      },
      {
        kind: "group",
        id: DIAGRAM_IDS.groupChloro,
        decorative: false,
        accessibleName: "Chloroplast callout group",
        initialVisibility: "visible",
        childIds: [DIAGRAM_IDS.pinChloro, DIAGRAM_IDS.pathChloro, DIAGRAM_IDS.cardChloro],
      },
    ],
    readingOrder: [
      DIAGRAM_IDS.banner,
      DIAGRAM_IDS.image,
      DIAGRAM_IDS.pinNucleus,
      DIAGRAM_IDS.cardNucleus,
      DIAGRAM_IDS.pinMito,
      DIAGRAM_IDS.cardMito,
      DIAGRAM_IDS.pinChloro,
      DIAGRAM_IDS.cardChloro,
    ],
    triggers: [
      {
        id: dataId("trgDiagNuc01"),
        when: { kind: "activate", sourceObjectId: DIAGRAM_IDS.pinNucleus },
        conditions: [],
        actions: [
          {
            kind: "set-visibility",
            targetObjectId: DIAGRAM_IDS.pathNucleus,
            visibility: "visible",
          },
          {
            kind: "set-visibility",
            targetObjectId: DIAGRAM_IDS.cardNucleus,
            visibility: "visible",
          },
          { kind: "emphasize", targetObjectId: DIAGRAM_IDS.cardNucleus, effect: "outline" },
          { kind: "focus", targetObjectId: DIAGRAM_IDS.cardNucleus },
          { kind: "set-state", variableId: dataId("varDiagNuc01"), value: true },
          { kind: "announce", message: "Showing Nucleus callout note.", politeness: "polite" },
        ],
      },
      {
        id: dataId("trgDiagMit01"),
        when: { kind: "activate", sourceObjectId: DIAGRAM_IDS.pinMito },
        conditions: [],
        actions: [
          { kind: "set-visibility", targetObjectId: DIAGRAM_IDS.pathMito, visibility: "visible" },
          { kind: "set-visibility", targetObjectId: DIAGRAM_IDS.cardMito, visibility: "visible" },
          { kind: "emphasize", targetObjectId: DIAGRAM_IDS.cardMito, effect: "outline" },
          { kind: "focus", targetObjectId: DIAGRAM_IDS.cardMito },
          { kind: "set-state", variableId: dataId("varDiagMit01"), value: true },
          {
            kind: "announce",
            message: "Showing Mitochondrion callout note.",
            politeness: "polite",
          },
        ],
      },
      {
        id: dataId("trgDiagChl01"),
        when: { kind: "activate", sourceObjectId: DIAGRAM_IDS.pinChloro },
        conditions: [],
        actions: [
          { kind: "set-visibility", targetObjectId: DIAGRAM_IDS.pathChloro, visibility: "visible" },
          { kind: "set-visibility", targetObjectId: DIAGRAM_IDS.cardChloro, visibility: "visible" },
          { kind: "emphasize", targetObjectId: DIAGRAM_IDS.cardChloro, effect: "pulse" },
          { kind: "focus", targetObjectId: DIAGRAM_IDS.cardChloro },
          { kind: "set-state", variableId: dataId("varDiagChl01"), value: true },
          { kind: "announce", message: "Showing Chloroplast callout note.", politeness: "polite" },
        ],
      },
    ],
    ...(options.motionTracks ? { motionTracks: options.motionTracks } : {}),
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
}

export function createTimedLabelledDiagramFixture(): PortableSceneV1 {
  return createLabelledDiagramFixture({
    motionTracks: [
      {
        id: dataId("trkDiagBnr01"),
        targetObjectId: DIAGRAM_IDS.banner,
        property: "opacity",
        keyframes: [
          { atMs: 0, value: 0, easing: "linear" },
          { atMs: 400, value: 0, easing: "linear" },
          { atMs: 1000, value: 1 },
        ],
      },
      {
        id: dataId("trkDiagBnr02"),
        targetObjectId: DIAGRAM_IDS.banner,
        property: "position",
        keyframes: [
          { atMs: 0, value: { x: 0, y: 40 }, easing: "linear" },
          { atMs: 1000, value: { x: 0, y: 0 } },
        ],
      },
      {
        id: dataId("trkDiagImg01"),
        targetObjectId: DIAGRAM_IDS.image,
        property: "scale",
        keyframes: [
          { atMs: 0, value: 0.9, easing: "linear" },
          { atMs: 1000, value: 1 },
        ],
      },
    ],
  });
}

export function createThreeClueGameFixture(
  options: { readonly useManagedImage?: boolean } = {},
): PortableSceneV1 {
  return {
    schemaVersion: 1,
    id: CLUE_IDS.scene,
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
              attrs: { level: 3 },
              content: [{ type: "text", text: "Case Briefing: The Missing Schooner" }],
            },
            {
              type: "paragraph",
              content: [
                { type: "text", text: "Search the study for " },
                { type: "text", text: "three physical clues", marks: [{ type: "bold" }] },
                { type: "text", text: ", then review the Case File." },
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
              content: [{ type: "text", text: "Crate #4 contained unshielded iron ore." }],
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
              content: [{ type: "text", text: "The needle deviates 18 degrees east near iron." }],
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
                      content: [
                        { type: "text", text: "Departure logged at 23:40 during ebb tide." },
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
        id: nodeId("cntClueLck01"),
        document: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [
                { type: "text", text: "Case File Incomplete: ", marks: [{ type: "bold" }] },
                { type: "text", text: "Uncover all three clues before closing the report." },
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
                  text: "Unshielded iron ore deflected the brass compass by 18 degrees east.",
                },
              ],
            },
          ],
        },
      },
    ],
    stateVariables: [
      { kind: "boolean", id: dataId("varClueOne01"), label: "Clue 1 found", initialValue: false },
      { kind: "boolean", id: dataId("varClueTwo01"), label: "Clue 2 found", initialValue: false },
      { kind: "boolean", id: dataId("varClueThr01"), label: "Clue 3 found", initialValue: false },
      { kind: "boolean", id: dataId("varClueSlv01"), label: "Case solved", initialValue: false },
    ],
    objects: [
      {
        kind: "content",
        id: CLUE_IDS.banner,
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
        id: CLUE_IDS.image,
        source: options.useManagedImage
          ? { mode: "managed", mediaId: "media-harbourmaster-study-v1" }
          : { mode: "external", src: "https://example.test/scenes/harbourmaster-study.png" },
        bounds: { x: 24, y: 116, width: 760, height: 500 },
        fit: "cover",
        decorative: false,
        accessibleName: "Harbourmaster's Study illustration",
        alt: "Dimly lit wooden study with a writing desk, chart table, and bookshelf.",
        initialVisibility: "visible",
      },
      {
        kind: "media",
        mediaType: "audio",
        id: CLUE_IDS.audio,
        source: { mode: "managed", mediaId: "media-harbour-watch-bell-audio-v1" },
        bounds: { x: 24, y: 632, width: 320, height: 64 },
        decorative: false,
        accessibleName: "Harbour watch audio recording",
        transcriptContentNodeId: nodeId("cntClueAud01"),
        initialVisibility: "visible",
      },
      {
        kind: "hotspot",
        id: CLUE_IDS.hotspot1,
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
        id: CLUE_IDS.path1,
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
        id: CLUE_IDS.card1,
        accessibleName: "Clue 1 journal entry",
        contentNodeId: nodeId("cntClueOne01"),
        bounds: { x: 804, y: 116, width: 372, height: 120 },
        presentation: "card",
        tone: "success",
        initialVisibility: "hidden",
      },
      {
        kind: "hotspot",
        id: CLUE_IDS.hotspot2,
        accessibleName: "Examine brass compass on the chart table",
        geometry: { kind: "ellipse", cx: 430, cy: 365, rx: 46, ry: 34 },
        visualStyle: "ring",
        tone: "warning",
        initialVisibility: "visible",
      },
      {
        kind: "path",
        id: CLUE_IDS.path2,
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
        id: CLUE_IDS.card2,
        accessibleName: "Clue 2 journal entry",
        contentNodeId: nodeId("cntClueTwo01"),
        bounds: { x: 804, y: 248, width: 372, height: 120 },
        presentation: "card",
        tone: "success",
        initialVisibility: "hidden",
      },
      {
        kind: "hotspot",
        id: CLUE_IDS.hotspot3,
        accessibleName: "Examine leather ledger on the bookshelf",
        geometry: { kind: "rect", bounds: { x: 615, y: 210, width: 112, height: 140 } },
        visualStyle: "hit-area",
        tone: "info",
        initialVisibility: "visible",
      },
      {
        kind: "path",
        id: CLUE_IDS.path3,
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
        id: CLUE_IDS.card3,
        accessibleName: "Clue 3 journal entry",
        contentNodeId: nodeId("cntClueThr01"),
        bounds: { x: 804, y: 380, width: 372, height: 132 },
        presentation: "card",
        tone: "success",
        initialVisibility: "hidden",
      },
      {
        kind: "hotspot",
        id: CLUE_IDS.lock,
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
        id: CLUE_IDS.hint,
        accessibleName: "Case file locked hint",
        contentNodeId: nodeId("cntClueLck01"),
        bounds: { x: 804, y: 524, width: 372, height: 84 },
        presentation: "callout",
        tone: "warning",
        initialVisibility: "hidden",
      },
      {
        kind: "content",
        id: CLUE_IDS.synthesis,
        accessibleName: "Case solved synthesis report",
        contentNodeId: nodeId("cntClueSyn01"),
        bounds: { x: 804, y: 524, width: 372, height: 172 },
        presentation: "card",
        tone: "accent",
        initialVisibility: "hidden",
      },
    ],
    readingOrder: [
      CLUE_IDS.banner,
      CLUE_IDS.image,
      CLUE_IDS.audio,
      CLUE_IDS.hotspot1,
      CLUE_IDS.card1,
      CLUE_IDS.hotspot2,
      CLUE_IDS.card2,
      CLUE_IDS.hotspot3,
      CLUE_IDS.card3,
      CLUE_IDS.lock,
      CLUE_IDS.hint,
      CLUE_IDS.synthesis,
    ],
    triggers: [
      {
        id: dataId("trgClueOne01"),
        when: { kind: "activate", sourceObjectId: CLUE_IDS.hotspot1 },
        conditions: [],
        actions: [
          { kind: "set-state", variableId: dataId("varClueOne01"), value: true },
          { kind: "set-visibility", targetObjectId: CLUE_IDS.path1, visibility: "visible" },
          { kind: "set-visibility", targetObjectId: CLUE_IDS.card1, visibility: "visible" },
          { kind: "set-visibility", targetObjectId: CLUE_IDS.hint, visibility: "hidden" },
          { kind: "focus", targetObjectId: CLUE_IDS.card1 },
          { kind: "announce", message: "Clue 1 found: Torn Cargo Manifest.", politeness: "polite" },
        ],
      },
      {
        id: dataId("trgClueTwo01"),
        when: { kind: "activate", sourceObjectId: CLUE_IDS.hotspot2 },
        conditions: [],
        actions: [
          { kind: "set-state", variableId: dataId("varClueTwo01"), value: true },
          { kind: "set-visibility", targetObjectId: CLUE_IDS.path2, visibility: "visible" },
          { kind: "set-visibility", targetObjectId: CLUE_IDS.card2, visibility: "visible" },
          { kind: "set-visibility", targetObjectId: CLUE_IDS.hint, visibility: "hidden" },
          { kind: "focus", targetObjectId: CLUE_IDS.card2 },
          { kind: "announce", message: "Clue 2 found: Brass Compass.", politeness: "polite" },
        ],
      },
      {
        id: dataId("trgClueThr01"),
        when: { kind: "activate", sourceObjectId: CLUE_IDS.hotspot3 },
        conditions: [],
        actions: [
          { kind: "set-state", variableId: dataId("varClueThr01"), value: true },
          { kind: "set-visibility", targetObjectId: CLUE_IDS.path3, visibility: "visible" },
          { kind: "set-visibility", targetObjectId: CLUE_IDS.card3, visibility: "visible" },
          { kind: "set-visibility", targetObjectId: CLUE_IDS.hint, visibility: "hidden" },
          { kind: "focus", targetObjectId: CLUE_IDS.card3 },
          { kind: "announce", message: "Clue 3 found: Altered Tide Ledger.", politeness: "polite" },
        ],
      },
      {
        id: dataId("trgClueLck01"),
        when: { kind: "activate", sourceObjectId: CLUE_IDS.lock },
        conditions: [{ kind: "state-not-equals", variableId: dataId("varClueOne01"), value: true }],
        actions: [
          { kind: "set-visibility", targetObjectId: CLUE_IDS.hint, visibility: "visible" },
          { kind: "focus", targetObjectId: CLUE_IDS.hint },
          {
            kind: "announce",
            message: "Keep searching: all three clues are required to unlock the Case File.",
            politeness: "polite",
          },
        ],
      },
      {
        id: dataId("trgClueLck02"),
        when: { kind: "activate", sourceObjectId: CLUE_IDS.lock },
        conditions: [{ kind: "state-not-equals", variableId: dataId("varClueTwo01"), value: true }],
        actions: [
          { kind: "set-visibility", targetObjectId: CLUE_IDS.hint, visibility: "visible" },
          { kind: "focus", targetObjectId: CLUE_IDS.hint },
          {
            kind: "announce",
            message: "Keep searching: all three clues are required to unlock the Case File.",
            politeness: "polite",
          },
        ],
      },
      {
        id: dataId("trgClueLck03"),
        when: { kind: "activate", sourceObjectId: CLUE_IDS.lock },
        conditions: [{ kind: "state-not-equals", variableId: dataId("varClueThr01"), value: true }],
        actions: [
          { kind: "set-visibility", targetObjectId: CLUE_IDS.hint, visibility: "visible" },
          { kind: "focus", targetObjectId: CLUE_IDS.hint },
          {
            kind: "announce",
            message: "Keep searching: all three clues are required to unlock the Case File.",
            politeness: "polite",
          },
        ],
      },
      {
        id: dataId("trgClueSlv01"),
        when: { kind: "activate", sourceObjectId: CLUE_IDS.lock },
        conditions: [
          { kind: "state-equals", variableId: dataId("varClueOne01"), value: true },
          { kind: "state-equals", variableId: dataId("varClueTwo01"), value: true },
          { kind: "state-equals", variableId: dataId("varClueThr01"), value: true },
        ],
        actions: [
          { kind: "set-state", variableId: dataId("varClueSlv01"), value: true },
          { kind: "set-visibility", targetObjectId: CLUE_IDS.hint, visibility: "hidden" },
          { kind: "set-visibility", targetObjectId: CLUE_IDS.synthesis, visibility: "visible" },
          { kind: "emphasize", targetObjectId: CLUE_IDS.synthesis, effect: "pulse" },
          { kind: "focus", targetObjectId: CLUE_IDS.synthesis },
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
}

export function mustCompileScene(scene: PortableSceneV1): CompiledPortableSceneProgram {
  const result = compilePortableScene(scene);
  if (result.isErr()) {
    throw new Error(`Expected scene compilation to succeed: ${JSON.stringify(result.error)}`);
  }
  return result.value.program;
}
