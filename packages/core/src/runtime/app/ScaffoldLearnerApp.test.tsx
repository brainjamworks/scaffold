// @vitest-environment happy-dom

import { slideshowResizeEntry } from "../foundation/testing/resize-observer-entry";
import { requirePresent } from "../foundation/testing/require-present";

import "@testing-library/jest-dom/vitest";

import { EmbeddedNodeIdSchema, ScaffoldDocumentContentSchema } from "@scaffold/contracts";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { JSONContent } from "@tiptap/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { prepareLearnerContent } from "@/authoring/publication/prepare-learner-content";
import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import {
  createScaffoldApplication,
  defineScaffoldExtensionPack,
  type SurfaceCapability,
} from "@/composition/application/create-scaffold-application";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createScaffoldDocumentContent } from "@/format/artifact";
import type { SurfaceAuthoringViewProps } from "../../editor/surfaces/shared/surface-view-props";
import type { SurfaceRuntimeViewProps } from "../../editor/surfaces/shared/surface-view-props";
import { SurfaceRuntimeFrame } from "@/editor/surfaces/runtime/views/SurfaceRuntimeFrame";
import type {
  ScaffoldLearnerBootstrap,
  ScaffoldLearnerHostServices,
  ScaffoldLearnerPublication,
} from "@/host/contracts";
import type { LearningEventPort } from "@/host/ports/learning-events";

import { ScaffoldLearnerApp } from "./ScaffoldLearnerApp";

const runtimeComposition = createCoreScaffoldRuntimeComposition();
const LEARNER_TEXT_SURFACE_ID = EmbeddedNodeIdSchema.parse("surface00011");
const LEARNER_MCQ_SURFACE_ID = EmbeddedNodeIdSchema.parse("surface00012");
const LEARNER_SURFACE_ID_BY_MODE = {
  slideshow: EmbeddedNodeIdSchema.parse("surface00013"),
  branching: EmbeddedNodeIdSchema.parse("surface00014"),
} as const;

class ResizeObserverStub implements ResizeObserver {
  readonly observe = vi.fn((target: Element) => {
    if (!target.matches(".sc-slideshow-player__viewport, .sc-slideshow-player__stage")) return;
    this.callback([slideshowResizeEntry(target)], this);
  });
  readonly unobserve = vi.fn();
  readonly disconnect = vi.fn();

  constructor(private readonly callback: ResizeObserverCallback) {}
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function learnerDocumentWithText(text: string): JSONContent {
  const content = createScaffoldDocumentContent({
    mode: "page",
    surfaceId: LEARNER_TEXT_SURFACE_ID,
  });
  const courseDocument = content.content?.[0];
  const surface = courseDocument?.content?.[0];

  if (!surface) {
    throw new Error("learner app test document is missing its first surface");
  }

  surface.content = [
    {
      type: "paragraph",
      content: [{ type: "text", text }],
    },
  ];

  return content;
}

function learnerDocumentWithMcq(instructions?: string): JSONContent {
  const content = createScaffoldDocumentContent({
    mode: "page",
    surfaceId: LEARNER_MCQ_SURFACE_ID,
  });
  const courseDocument = content.content?.[0];
  const surface = courseDocument?.content?.[0];

  if (!surface) {
    throw new Error("learner app test document is missing its first surface");
  }

  surface.content = [
    {
      type: "mcq",
      attrs: {
        id: "mcqRuntime01",
        assessment: {
          correctOptionId: "option000002",
          feedbackByOptionId: {},
          summaryFeedback: null,
        },
        settings: {
          feedbackMode: "on_submit",
          isGraded: true,
          showAnswer: true,
          legend: "Choose a letter",
          points: 1,
          maxAttempts: null,
        },
      },
      content: [
        { type: "assessment_title", content: [{ type: "paragraph" }] },
        {
          type: "assessment_instructions",
          content: [
            instructions === undefined
              ? { type: "paragraph" }
              : { type: "paragraph", content: [{ type: "text", text: instructions }] },
          ],
        },
        {
          type: "assessment_prompt",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "Which letter comes second?" }],
            },
          ],
        },
        {
          type: "assessment_choices_group",
          content: [selectableChoice("option000001", "A"), selectableChoice("option000002", "B")],
        },
        {
          type: "assessment_actions_group",
          content: [{ type: "assessment_hints_group" }, { type: "assessment_summary_feedback" }],
        },
      ],
    },
  ];

  return content;
}

function publishStructureFixture(content: JSONContent) {
  normalizeLearnerFixtureIds(content);
  const authoring = getCourseDocumentAuthoringEnvironmentState(
    createCourseDocumentAuthoringEnvironment({
      composition: createCoreScaffoldAuthoringComposition(),
    }),
  );
  const result = prepareLearnerContent(ScaffoldDocumentContentSchema.parse(content), {
    capabilities: authoring.capabilities,
    authoringSchema: authoring.schema,
  });
  if (result.isErr()) {
    throw new Error(`Could not prepare structure fixture: ${JSON.stringify(result.error)}`);
  }
  return result.value.learnerContent;
}

function authoredTableDocument(withHeaders: boolean): JSONContent {
  const content = learnerDocumentWithText("Monthly rainfall");
  const surface = requirePresent(content.content?.[0]?.content?.[0]);
  surface.content?.push({
    type: "table",
    content: [
      ["Month", "Rainfall (mm)"],
      ["April", "42"],
    ].map((row, index) => ({
      type: "tableRow",
      content: row.map((text) => ({
        type: withHeaders && index === 0 ? "tableHeader" : "tableCell",
        content: [{ type: "paragraph", content: [{ type: "text", text }] }],
      })),
    })),
  });
  return content;
}

function selectableChoice(id: string, text: string): JSONContent {
  return {
    type: "selectable_choice",
    attrs: { id },
    content: [
      {
        type: "selectable_choice_body",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text }],
          },
        ],
      },
    ],
  };
}

function flashcardCard(id: string, front: string, back: string): JSONContent {
  return {
    type: "flashcard_card",
    attrs: { id },
    content: [
      {
        type: "flashcard_card_front",
        content: [{ type: "paragraph", content: [{ type: "text", text: front }] }],
      },
      {
        type: "flashcard_card_back",
        content: [{ type: "paragraph", content: [{ type: "text", text: back }] }],
      },
    ],
  };
}

function learnerDocumentWithMcqAndFlashcard(): JSONContent {
  const content = learnerDocumentWithMcq();
  const surface = content.content?.[0]?.content?.[0];
  if (!surface?.content) {
    throw new Error("learner app test document is missing its first surface content");
  }
  surface.content.push({
    type: "flashcard",
    attrs: {
      id: "flash0000001",
      data: { shuffle: false },
    },
    content: [
      flashcardCard("card00000001", "First front", "First back"),
      flashcardCard("card00000002", "Second front", "Second back"),
    ],
  });
  return content;
}

function learnerDocumentForMode(mode: "slideshow" | "branching"): JSONContent {
  return mode === "slideshow"
    ? createScaffoldDocumentContent({
        mode,
        surfaceId: LEARNER_SURFACE_ID_BY_MODE[mode],
        initialCourseSectionTitle: "Introduction",
      })
    : createScaffoldDocumentContent({ mode, surfaceId: LEARNER_SURFACE_ID_BY_MODE[mode] });
}

function learnerBootstrap(
  overrides: Partial<ScaffoldLearnerBootstrap> = {},
): ScaffoldLearnerBootstrap {
  const bootstrap: ScaffoldLearnerBootstrap = {
    artifactId: overrides.artifactId ?? "artifact-learner",
    title: overrides.title ?? "Learner artifact",
    mode: overrides.mode ?? "page",
    publication:
      overrides.publication ??
      ({
        status: "supported",
        learnerContent: learnerDocumentWithText("Projected learner content"),
      } satisfies ScaffoldLearnerPublication),
    ...(overrides.initialLearnerState === undefined
      ? {}
      : { initialLearnerState: overrides.initialLearnerState }),
  };
  if (bootstrap.publication.status === "supported") {
    normalizeLearnerFixtureIds(bootstrap.publication.learnerContent);
  }
  return bootstrap;
}

function normalizeLearnerFixtureIds(content: JSONContent): void {
  const seen = new Set<string>();
  const stack = [content];
  while (stack.length > 0) {
    const node = requirePresent(stack.pop());
    if (node.type !== "doc" && node.type !== "text") {
      const id = node.attrs?.id;
      if (!EmbeddedNodeIdSchema.safeParse(id).success || seen.has(String(id))) {
        node.attrs = { ...node.attrs, id: createEmbeddedNodeId() };
      }
      seen.add(String(node.attrs?.id));
    }
    stack.push(...(node.content ?? []));
  }
}

function privateLearnerSurfaceCapability(id: string): SurfaceCapability {
  return {
    definition: {
      id,
      modes: ["page"],
      title: "Private learner Surface",
      description: "Private-pack Surface used to verify the public learner mount",
      structurePolicy: {
        fixedChildren: [{ type: "paragraph" }],
        allowRootInsertion: true,
      },
      createSurface: ({ surfaceId }) => ({
        type: "surface",
        attrs: { id: surfaceId, variant: id, settings: {} },
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Private learner Surface content" }],
          },
        ],
      }),
    },
    authoringView: { variantId: id, component: PrivateLearnerSurfaceAuthoringView },
    runtimeView: { variantId: id, component: PrivateLearnerSurfaceRuntimeView },
  };
}

function PrivateLearnerSurfaceAuthoringView(_props: SurfaceAuthoringViewProps) {
  return null;
}

function PrivateLearnerSurfaceRuntimeView(props: SurfaceRuntimeViewProps) {
  return (
    <SurfaceRuntimeFrame
      {...props}
      attributes={{ "data-private-learner-surface": props.definition.id }}
    />
  );
}

describe("ScaffoldLearnerApp", () => {
  it("withholds playback when a published presentation refers to a missing destination", async () => {
    const learnerContent = learnerDocumentForMode("slideshow");
    requirePresent(learnerContent.content?.[0]?.attrs)["presentation"] = {
      schemaVersion: 1,
      autoAdvance: false,
      allowPrevious: true,
      surfaces: [
        {
          surfaceId: LEARNER_SURFACE_ID_BY_MODE.slideshow,
          durationMs: 1000,
          layerTracks: [],
          actions: [
            {
              id: "action000001",
              kind: "trigger",
              isEnabled: true,
              atMs: 100,
              command: { kind: "navigate-surface", surfaceId: "missing00001" },
            },
          ],
        },
      ],
    };
    render(
      <ScaffoldLearnerApp
        bootstrap={learnerBootstrap({
          mode: "slideshow",
          publication: { status: "supported", learnerContent },
        })}
        composition={runtimeComposition}
        services={{}}
      />,
    );
    const mountingPlayer = screen.getByTestId("slideshow-player");
    expect(mountingPlayer).toHaveAttribute("inert");
    expect(mountingPlayer).not.toBeVisible();
    expect(await screen.findByTestId("scaffold-runtime-unavailable")).toHaveAttribute(
      "data-runtime-unavailable-reason",
      "presentation-compilation-failed",
    );
    expect(screen.queryByRole("button", { name: "Play presentation" })).toBeNull();
  });

  it("refuses historical v5 and legacy-flagged learner content without rendering playback", () => {
    for (const legacyFlag of [false, true]) {
      const legacyV5 = learnerDocumentWithText("Historical v5 content");
      requirePresent(legacyV5.content?.[0]?.attrs)["schemaVersion"] = 5;
      requirePresent(legacyV5.content?.[0]?.attrs)["requiresScaffoldPlus"] = legacyFlag;

      const v5Render = render(
        <ScaffoldLearnerApp
          bootstrap={learnerBootstrap({
            publication: { status: "supported", learnerContent: legacyV5 },
          })}
          composition={runtimeComposition}
          services={{}}
        />,
      );
      expect(screen.getByTestId("scaffold-runtime-unavailable")).toHaveAttribute(
        "data-runtime-unavailable-reason",
        "unsupported-core-format",
      );
      expect(screen.queryByText("Historical v5 content")).toBeNull();
      v5Render.unmount();

      const legacyV6 = learnerDocumentWithText("Legacy flagged content");
      requirePresent(legacyV6.content?.[0]?.attrs)["requiresScaffoldPlus"] = legacyFlag;
      const v6Render = render(
        <ScaffoldLearnerApp
          bootstrap={learnerBootstrap({
            publication: { status: "supported", learnerContent: legacyV6 },
          })}
          composition={runtimeComposition}
          services={{}}
        />,
      );
      expect(screen.getByTestId("scaffold-runtime-unavailable")).toHaveAttribute(
        "data-runtime-unavailable-reason",
        "invalid-learner-content",
      );
      expect(screen.queryByText("Legacy flagged content")).toBeNull();
      v6Render.unmount();
    }
  });

  it("renders private-pack content through the supplied runtime composition", async () => {
    const capability = privateLearnerSurfaceCapability("private-learner-surface");
    const application = createScaffoldApplication({
      packs: [
        defineScaffoldExtensionPack({
          id: "private-learner-surface-pack",
          surfaces: [capability],
        }),
      ],
    });
    const learnerContent = learnerDocumentWithText("Core content replaced by private Surface");
    requirePresent(learnerContent.content?.[0]).content = [
      capability.definition.createSurface({ surfaceId: createEmbeddedNodeId() }),
    ];

    render(
      <ScaffoldLearnerApp
        bootstrap={learnerBootstrap({
          publication: { status: "supported", learnerContent },
        })}
        composition={application.runtime}
        services={{}}
      />,
    );

    await waitFor(() =>
      expect(
        document.body.querySelector(`[data-private-learner-surface="${capability.definition.id}"]`),
      ).not.toBeNull(),
    );
    expect(screen.queryByTestId("scaffold-runtime-unavailable")).toBeNull();
  });

  it("applies an explicit host mode to learner chrome and course presentation", async () => {
    const { rerender } = render(
      <ScaffoldLearnerApp
        composition={runtimeComposition}
        bootstrap={learnerBootstrap()}
        hostColorMode="dark"
        services={{}}
      />,
    );

    await screen.findByText("Projected learner content");
    const runtimeHost = screen.getByTestId("scaffold-runtime-host");
    const courseScope = screen
      .getByTestId("course-document-runtime-renderer")
      .closest(".sc-course");
    expect(runtimeHost).toHaveAttribute("data-scaffold-color-mode", "dark");
    expect(courseScope).toHaveClass("dark", "sc-course-theme-scaffold-flow-v1");

    rerender(
      <ScaffoldLearnerApp
        composition={runtimeComposition}
        bootstrap={learnerBootstrap()}
        hostColorMode="light"
        services={{}}
      />,
    );

    await waitFor(() => {
      expect(runtimeHost).toHaveAttribute("data-scaffold-color-mode", "light");
      expect(courseScope).toHaveClass("light");
    });
  });

  it("updates learner chrome and course presentation with the browser fallback", async () => {
    const media = installColorModePreference(false);
    render(
      <ScaffoldLearnerApp
        composition={runtimeComposition}
        bootstrap={learnerBootstrap()}
        services={{}}
      />,
    );

    await screen.findByText("Projected learner content");
    const runtimeHost = screen.getByTestId("scaffold-runtime-host");
    const courseScope = screen
      .getByTestId("course-document-runtime-renderer")
      .closest(".sc-course");
    expect(runtimeHost).toHaveAttribute("data-scaffold-color-mode", "light");
    expect(courseScope).toHaveClass("light", "sc-course-theme-scaffold-flow-v1");

    act(() => media.setDark(true));

    await waitFor(() => {
      expect(runtimeHost).toHaveAttribute("data-scaffold-color-mode", "dark");
      expect(courseScope).toHaveClass("dark");
    });
  });

  it("renders projected learner content from learner bootstrap", async () => {
    render(
      <ScaffoldLearnerApp
        composition={runtimeComposition}
        bootstrap={learnerBootstrap()}
        services={{}}
      />,
    );

    expect(await screen.findByText("Projected learner content")).toBeInTheDocument();
    expect(screen.getByTestId("scaffold-runtime-host")).toBeInTheDocument();
    const runtimeRenderer = screen.getByTestId("course-document-runtime-renderer");
    expect(runtimeRenderer).toBeInTheDocument();
    expect(runtimeRenderer.closest(".sc-course")).toHaveAttribute("data-has-background", "false");
    expect(screen.queryByTestId("course-document-editor")).toBeNull();

    const editableSurface = document.body.querySelector(".ProseMirror");
    expect(editableSurface?.getAttribute("contenteditable")).toBe("false");
  });

  it.each([
    {
      publication: { status: "not-published" as const },
      reason: "not-published",
    },
    {
      publication: {
        status: "unavailable-content" as const,
        unavailableContent: [
          {
            kind: "block" as const,
            capabilityId: "plus_private_block",
            stableId: "plusblock001",
            path: ["content", 0] as const,
          },
        ],
      },
      reason: "unavailable-content",
    },
    {
      publication: {
        status: "invalid" as const,
        issues: [{ code: "invalid_document", message: "Invalid document.", path: [] }],
      },
      reason: "invalid-learner-content",
    },
    {
      publication: {
        status: "unsupported-core-format" as const,
        documentVersion: 7,
        supportedVersion: 6,
        message: "Future format.",
      },
      reason: "unsupported-core-format",
    },
  ])("preserves $publication.status learner publication refusal", ({ publication, reason }) => {
    render(
      <ScaffoldLearnerApp
        composition={runtimeComposition}
        bootstrap={learnerBootstrap({ publication })}
        services={{}}
      />,
    );

    expect(screen.getByTestId("scaffold-runtime-unavailable")).toHaveAttribute(
      "data-runtime-unavailable-reason",
      reason,
    );
    expect(screen.queryByTestId("course-document-runtime-renderer")).toBeNull();
  });

  it("renders slideshow learner content through the slideshow player", async () => {
    render(
      <ScaffoldLearnerApp
        composition={runtimeComposition}
        bootstrap={learnerBootstrap({
          mode: "slideshow",
          publication: {
            status: "supported",
            learnerContent: learnerDocumentForMode("slideshow"),
          },
        })}
        services={{}}
      />,
    );

    expect(
      (await screen.findByTestId("slideshow-player")).getAttribute("data-slideshow-sizing"),
    ).toBe("embedded");
    const runtimeRenderer = screen.getByTestId("course-document-runtime-renderer");
    expect(runtimeRenderer).toBeInTheDocument();
    expect(runtimeRenderer.closest(".sc-course")).toHaveAttribute("data-has-background", "true");
    expect(screen.getByText("1 of 1")).toBeInTheDocument();
    expect(screen.queryByTestId("scaffold-runtime-unavailable")).toBeNull();
  });

  it("allows a two-axis host to request contained slideshow fitting", async () => {
    render(
      <ScaffoldLearnerApp
        composition={runtimeComposition}
        bootstrap={learnerBootstrap({
          mode: "slideshow",
          publication: {
            status: "supported",
            learnerContent: learnerDocumentForMode("slideshow"),
          },
        })}
        services={{}}
        slideshowSizing="contained"
      />,
    );

    expect(
      (await screen.findByTestId("slideshow-player")).getAttribute("data-slideshow-sizing"),
    ).toBe("contained");
  });

  it("renders an MCQ through runtime-only block registration", async () => {
    render(
      <ScaffoldLearnerApp
        composition={runtimeComposition}
        bootstrap={learnerBootstrap({
          publication: { status: "supported", learnerContent: learnerDocumentWithMcq() },
        })}
        services={{}}
      />,
    );

    expect(await screen.findByText("Which letter comes second?")).toBeInTheDocument();
    expect(screen.getByText("A")).toBeInTheDocument();
    expect(screen.getByText("B")).toBeInTheDocument();
    expect(screen.queryByTestId("course-document-editor")).toBeNull();
  });

  it.each([
    { variant: "with a header row", withHeaders: true },
    { variant: "without a header row", withHeaders: false },
  ])("preserves a published table $variant in learner roles", async ({ withHeaders }) => {
    const learnerContent = publishStructureFixture(authoredTableDocument(withHeaders));
    render(
      <ScaffoldLearnerApp
        composition={runtimeComposition}
        bootstrap={learnerBootstrap({ publication: { status: "supported", learnerContent } })}
        services={{}}
      />,
    );

    const table = await screen.findByRole("table");
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(2);
    const [firstRow, dataRow] = rows;
    const firstRowQueries = within(requirePresent(firstRow));
    const firstRowRole = withHeaders ? "columnheader" : "cell";
    expect(firstRowQueries.getAllByRole(firstRowRole).map((cell) => cell.textContent)).toEqual([
      "Month",
      "Rainfall (mm)",
    ]);
    expect(within(table).queryAllByRole("columnheader")).toHaveLength(withHeaders ? 2 : 0);
    expect(within(table).queryAllByRole("rowheader")).toHaveLength(0);
    expect(
      within(requirePresent(dataRow))
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    ).toEqual(["April", "42"]);
  });

  it.each([
    { variant: "response instructions", instructions: "Select one letter." },
    { variant: "an empty instruction field", instructions: undefined },
    { variant: "location-only instructions", instructions: "Use the choices below." },
  ])("preserves $variant in a published learner MCQ", async ({ instructions }) => {
    const learnerContent = publishStructureFixture(learnerDocumentWithMcq(instructions));
    const question = requirePresent(learnerContent.content?.[0]?.content?.[0]?.content?.[0]);
    const field = requirePresent(
      question.content?.find(({ type }) => type === "assessment_instructions"),
    );
    expect(field.content?.[0]?.content?.[0]?.text).toBe(instructions);
    expect(question.attrs).not.toHaveProperty("assessment");

    render(
      <ScaffoldLearnerApp
        composition={runtimeComposition}
        bootstrap={learnerBootstrap({ publication: { status: "supported", learnerContent } })}
        services={{}}
      />,
    );

    const prompt = await screen.findByText("Which letter comes second?");
    const choiceA = screen.getByRole("radio", { name: "A" });
    const choiceB = screen.getByRole("radio", { name: "B" });
    const answerGroup = requirePresent(choiceA.closest("fieldset"));
    expect(answerGroup).toHaveRole("group");
    expect(answerGroup).toHaveAccessibleName("Choose a letter");
    expect(answerGroup).toContainElement(choiceB);
    expect(prompt.compareDocumentPosition(choiceA) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      choiceA.compareDocumentPosition(choiceB) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    if (instructions === undefined) {
      const slot = requirePresent(document.querySelector('[data-slot="assessment-instructions"]'));
      expect(requirePresent(slot.querySelector("[data-node-view-content]")).textContent).toBe("");
    } else {
      const instruction = screen.getByText(instructions, { exact: true });
      expect(
        instruction.compareDocumentPosition(prompt) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        instruction.compareDocumentPosition(choiceA) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it("keeps a flashcard flip local to the mount without persistence or reporting ports", async () => {
    const bootstrap = learnerBootstrap({
      publication: { status: "supported", learnerContent: learnerDocumentWithMcqAndFlashcard() },
    });
    const write = vi.spyOn(Storage.prototype, "setItem");
    const openDatabase = vi.fn();
    const fetchRequest = vi.fn();
    vi.stubGlobal("indexedDB", { open: openDatabase });
    vi.stubGlobal("fetch", fetchRequest);
    const mount = () =>
      render(
        <ScaffoldLearnerApp composition={runtimeComposition} bootstrap={bootstrap} services={{}} />,
      );
    const first = mount();
    fireEvent.click(await screen.findByRole("button", { name: /Flip card/i }));
    expect(await screen.findByRole("button", { name: /Show front/i })).toBeVisible();
    first.unmount();

    const second = mount();
    expect(await screen.findByRole("button", { name: /Flip card/i })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Show front/i })).toBeNull();
    second.unmount();
    expect(write).not.toHaveBeenCalled();
    expect(openDatabase).not.toHaveBeenCalled();
    expect(fetchRequest).not.toHaveBeenCalled();
  });

  it("passes learner host services through the runtime provider", async () => {
    const load = vi.fn(async () => null);
    const accept = vi.fn<LearningEventPort["accept"]>(async () => undefined);
    const services = {
      learnerActivity: {
        load,
        save: vi.fn(async ({ record }) => ({
          ...record,
          updatedAt: "2026-07-17T08:00:00Z",
        })),
      },
      learningEvents: {
        rootActivityId: "https://learning.example.test/artifacts/artifact-services",
        accept,
      },
    } satisfies ScaffoldLearnerHostServices;

    render(
      <ScaffoldLearnerApp
        composition={runtimeComposition}
        bootstrap={learnerBootstrap({ artifactId: "artifact-services" })}
        services={services}
      />,
    );

    await waitFor(() =>
      expect(load).toHaveBeenCalledWith({
        artifactId: "artifact-services",
      }),
    );
    await waitFor(() => expect(accept).toHaveBeenCalledTimes(2));
    expect(accept.mock.calls[0]?.[0]).toMatchObject({
      verb: { display: { en: "initialized" } },
      object: {
        id: services.learningEvents.rootActivityId,
        definition: { name: { en: "Learner artifact" } },
      },
    });
    expect(accept.mock.calls[1]?.[0]).toMatchObject({
      verb: { display: { en: "experienced" } },
    });
  });

  it("accepts a strict assessment snapshot while keeping activity state separate", async () => {
    const submit = vi.fn();
    const load = vi.fn(async () => null);
    const save = vi.fn(async ({ record }) => ({
      ...record,
      updatedAt: "2026-07-17T08:00:00Z",
    }));

    render(
      <ScaffoldLearnerApp
        composition={runtimeComposition}
        bootstrap={learnerBootstrap({
          publication: {
            status: "supported",
            learnerContent: learnerDocumentWithMcqAndFlashcard(),
          },
          initialLearnerState: {
            assessmentSnapshot: {
              snapshotVersion: 2,
              artifactId: "artifact-learner",
              problems: {
                mcqRuntime01: {
                  response: { kind: "single-select", optionId: "option000002" },
                  submitted: true,
                  attemptNumber: 1,
                  hintsShown: 0,
                  checkResult: null,
                  submissionResult: {
                    isCorrect: true,
                    score: { scaled: 1 },
                    feedback: null,
                    items: {},
                  },
                },
              },
              quizzes: {},
            },
            learnerActivitySnapshot: {
              snapshotVersion: 1,
              artifactId: "artifact-learner",
              activities: {
                flash0000001: {
                  activityKind: "flashcard",
                  data: { currentCardId: "card00000002" },
                  completed: false,
                  updatedAt: null,
                },
              },
            },
          },
        })}
        services={{
          assessment: { type: "runtime", submit },
          learnerActivity: { load, save },
        }}
      />,
    );

    await screen.findByText("Which letter comes second?");
    expect(screen.getByTestId("page-player")).toBeInTheDocument();
    expect(screen.queryByTestId("learner-activity-runtime-error")).toBeNull();

    const choiceA = screen.getByRole("radio", { name: "A" });
    const choiceB = screen.getByRole("radio", { name: "B" });
    expect(choiceA).not.toBeChecked();
    expect(choiceB).toBeChecked();

    const firstCard = document.body.querySelector(
      '[data-node="flashcard-card"][data-id="card00000001"]',
    );
    const secondCard = document.body.querySelector(
      '[data-node="flashcard-card"][data-id="card00000002"]',
    );
    expect(firstCard).toHaveClass("sc-course-flashcard-card--inactive");
    expect(secondCard).toHaveClass("sc-course-flashcard-card");
    expect(secondCard).not.toHaveClass("sc-course-flashcard-card--inactive");
    expect(screen.getByText("2 / 2")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Flip card/i }));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledWith({
      artifactId: "artifact-learner",
      blockId: "flash0000001",
      record: {
        activityKind: "flashcard",
        data: {
          currentCardId: "card00000002",
          flipped: { card00000002: true },
          mastery: {},
          total: 2,
        },
        completed: false,
      },
    });
    expect(load).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(choiceB).toBeChecked();
  });

  it("passes unknown assessment input through the strict snapshot parser", () => {
    const bootstrap = learnerBootstrap();
    Object.defineProperty(bootstrap, "initialLearnerState", {
      value: {
        assessmentSnapshot: {
          snapshotVersion: 3,
          artifactId: "artifact-learner",
          problems: {},
          quizzes: {},
        },
      },
    });

    expect(() =>
      render(
        <ScaffoldLearnerApp composition={runtimeComposition} bootstrap={bootstrap} services={{}} />,
      ),
    ).toThrow();
  });
});

function installColorModePreference(initialDark: boolean) {
  let matches = initialDark;
  class ColorModeChangeEvent extends Event implements MediaQueryListEvent {
    constructor(
      readonly matches: boolean,
      readonly media: string,
    ) {
      super("change");
    }
  }

  class ColorModeQuery extends EventTarget implements MediaQueryList {
    private readonly legacyListeners = new Set<NonNullable<MediaQueryList["onchange"]>>();
    readonly media = "(prefers-color-scheme: dark)";
    onchange: MediaQueryList["onchange"] = null;

    get matches() {
      return matches;
    }

    addListener(listener: MediaQueryList["onchange"]) {
      if (listener) this.legacyListeners.add(listener);
    }

    removeListener(listener: MediaQueryList["onchange"]) {
      if (listener) this.legacyListeners.delete(listener);
    }

    notify() {
      const event = new ColorModeChangeEvent(this.matches, this.media);
      this.dispatchEvent(event);
      this.onchange?.(event);
      for (const listener of this.legacyListeners) listener.call(this, event);
    }
  }

  const mediaQuery = new ColorModeQuery();
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => mediaQuery),
  );

  return {
    setDark(next: boolean) {
      matches = next;
      mediaQuery.notify();
    },
  };
}
