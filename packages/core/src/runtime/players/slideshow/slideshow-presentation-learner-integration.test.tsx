// @vitest-environment happy-dom

import { EmbeddedDataIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import type { Editor as TiptapEditor, JSONContent } from "@tiptap/core";
import { Result } from "better-result";
import {
  act,
  cleanup,
  fireEvent,
  render as renderTest,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import type { ControlCommandRequest } from "@/document/control-binding/control-binding";
import {
  getControlBindingRegistryForEditor as getStoredControlBindingRegistryForEditor,
  type ControlBindingRegistryPort,
} from "@/document/control-binding/control-binding-storage";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import { projectCourseStructure, type SurfaceId } from "@/document/model/course-structure";
import {
  createLearnerInteractionEventKey,
  type CompiledLearnerInteractionRule,
  type CompiledSurfaceLearnerInteractionProgram,
  type LearnerInteractionPreviewReportsPort,
  type LearnerInteractionTurnReport,
} from "@/learner-interaction/model";
import type { CompiledSurfacePresentationVisualProgram } from "@/presentation/model";
import type { PresentationWaitId } from "@/runtime/presentation/compiled-presentation-program";
import type { PresentationGateObservationSnapshot } from "@/runtime/presentation/presentation-progression-gate";
import type {
  PresentationHold,
  PresentationPlaybackPhase,
  PresentationPlaybackSession,
  PresentationPlaybackSnapshot,
} from "@/runtime/presentation/presentation-playback-session";
import {
  checkRuntimeDocumentReadiness,
  type PreparedCourseDocumentRuntimeRendererProps,
} from "@/runtime/renderer/CourseDocumentRuntimeRenderer";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import { SlideshowPlayer } from "./SlideshowPlayer";
import { createPresentationWaitSurfaceExitGuard } from "./presentation-wait-surface-exit-guard";
import type {
  SlideshowSurfaceRuntimeProgram,
  SlideshowSurfaceRuntimeProgramSource,
} from "@/composition/model/slideshow-surface-program";
import type {
  CreateSlideshowSurfaceRuntimeCompositionInput,
  SlideshowSurfaceRuntimeComposition,
} from "./slideshow-surface-runtime-composition";
import type { SurfaceExitEnvironment } from "./surface-exit-environment";
import { deriveRequiredControlBindingOwnerIds } from "./use-slideshow-surface-runtime";
import {
  fixtureDataId,
  fixtureNodeId,
  requirePresent,
  resizeObserverEntry,
} from "./slideshow-test-fixtures";

const slideshowRuntimeTestProbe = vi.hoisted(() => ({
  createComposition: undefined as
    | ((input: CreateSlideshowSurfaceRuntimeCompositionInput) => SlideshowSurfaceRuntimeComposition)
    | undefined,
  getControlBindings: undefined as
    | ((editor: TiptapEditor) => ReturnType<typeof getStoredControlBindingRegistryForEditor>)
    | undefined,
  onCompositionCreated: undefined as
    | ((composition: SlideshowSurfaceRuntimeComposition) => void)
    | undefined,
  renderContentPortal: false,
}));
const surfaceExitTestProbe = vi.hoisted(() => ({
  environment: undefined as SurfaceExitEnvironment | undefined,
}));

vi.mock("../../renderer/CourseDocumentRuntimeRenderer", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../renderer/CourseDocumentRuntimeRenderer")>();
  const { createElement, Fragment } = await import("react");
  const { createPortal } = await import("react-dom");
  const { useOverlayBoundary } = await import("@/ui/overlays/portal-host-context");
  const { useSurfaceExitEnvironmentAvailability } =
    await import("./SurfaceExitEnvironmentProvider");

  function ContentPortalProbe() {
    const boundary = useOverlayBoundary();
    if (!slideshowRuntimeTestProbe.renderContentPortal || boundary.status !== "ready") return null;
    return createPortal(
      createElement("button", { type: "button" }, "Content portal control"),
      boundary.environment.host,
    );
  }

  return {
    ...actual,
    PreparedCourseDocumentRuntimeRenderer(props: PreparedCourseDocumentRuntimeRendererProps) {
      const availability = useSurfaceExitEnvironmentAvailability();
      surfaceExitTestProbe.environment =
        availability.status === "available" ? availability.environment : undefined;
      return createElement(
        Fragment,
        null,
        createElement(actual.PreparedCourseDocumentRuntimeRenderer, props),
        createElement(ContentPortalProbe),
      );
    },
  };
});

vi.mock("./slideshow-surface-runtime-composition", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./slideshow-surface-runtime-composition")>();
  return {
    ...actual,
    createSlideshowSurfaceRuntimeComposition(input: CreateSlideshowSurfaceRuntimeCompositionInput) {
      const composition =
        slideshowRuntimeTestProbe.createComposition?.(input) ??
        actual.createSlideshowSurfaceRuntimeComposition(input);
      slideshowRuntimeTestProbe.onCompositionCreated?.(composition);
      return composition;
    },
  };
});

vi.mock("@/document/control-binding", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/document/control-binding")>();
  return {
    ...actual,
    getControlBindingRegistryForEditor(editor: TiptapEditor) {
      return (
        slideshowRuntimeTestProbe.getControlBindings?.(editor) ??
        actual.getControlBindingRegistryForEditor(editor)
      );
    },
  };
});

const runtimeComposition = createCoreScaffoldRuntimeComposition();
const FIRST_SURFACE_ID = fixtureNodeId("surfaceCtrl1");
const SECOND_SURFACE_ID = fixtureNodeId("surfaceCtrl2");
const TABS_OWNER_ID = fixtureNodeId("layoutCtrl01");
const NEVER_MOUNTED_OWNER_ID = fixtureNodeId("missingOwn01");
const OVERVIEW_SECTION_ID = fixtureNodeId("sectionCtl01");
const PRACTICE_SECTION_ID = fixtureNodeId("sectionCtl02");

class ResizeObserverStub implements ResizeObserver {
  readonly observe = vi.fn((target: Element) => {
    if (!target.matches(".sc-slideshow-player__viewport, .sc-slideshow-player__stage")) return;
    this.callback([resizeObserverEntry(target, 1024, 576)], this);
  });
  readonly unobserve = vi.fn();
  readonly disconnect = vi.fn();

  constructor(private readonly callback: ResizeObserverCallback) {}
}

beforeEach(() => {
  slideshowRuntimeTestProbe.createComposition = undefined;
  slideshowRuntimeTestProbe.getControlBindings = undefined;
  slideshowRuntimeTestProbe.onCompositionCreated = undefined;
  slideshowRuntimeTestProbe.renderContentPortal = false;
  surfaceExitTestProbe.environment = undefined;
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Slideshow Presentation learner integration", () => {
  it("deduplicates every explicit Control Binding owner without treating reveal targets as owners", () => {
    const whenOwner = fixtureNodeId("whenOwner001");
    const conditionOwner = fixtureNodeId("condition001");
    const commandOwner = fixtureNodeId("commandOwn01");
    const waitOwner = fixtureNodeId("waitOwner001");
    const cueOwner = fixtureNodeId("cueOwner0001");
    const revealTarget = fixtureNodeId("revealTgt001");
    const when = {
      ownerId: whenOwner,
      targetId: fixtureNodeId("whenTarget01"),
      type: "selected",
    } as const;
    const program: SlideshowSurfaceRuntimeProgram = {
      learnerInteractions: {
        surfaceId: FIRST_SURFACE_ID,
        rulesByEvent: new Map([
          [
            createLearnerInteractionEventKey(when),
            [
              {
                id: fixtureDataId("owner-derivation-rule"),
                when,
                conditions: [
                  {
                    ownerId: conditionOwner,
                    targetId: fixtureNodeId("conditionT01"),
                    key: "selected",
                    operator: "equals",
                    value: true,
                  },
                ],
                commands: [
                  {
                    kind: "target-command",
                    ownerId: commandOwner,
                    targetId: fixtureNodeId("commandTgt01"),
                    type: "select",
                  },
                  { kind: "reveal-target", targetId: revealTarget },
                ],
              },
            ],
          ],
        ]),
      },
      presentation: {
        autoAdvance: false,
        timeline: {
          surfaceId: FIRST_SURFACE_ID,
          durationMs: 100,
          transition: null,
          layerTracks: [],
          layerTrackByOwnerId: new Map(),
          visualProgram: emptyVisualProgram(FIRST_SURFACE_ID, 100),
          waits: [
            {
              kind: "learner-wait",
              id: fixtureDataId("owner-wait"),
              atMs: 0,
              boundary: "before-actions",
              requirement: {
                kind: "state",
                ownerId: waitOwner,
                targetId: fixtureNodeId("waitTarget01"),
                key: "selected",
                equals: true,
              },
            },
            {
              kind: "learner-wait",
              id: fixtureDataId("duplicate-wait"),
              atMs: 20,
              boundary: "before-actions",
              requirement: { kind: "event", ...when },
            },
          ],
          cues: [
            {
              id: EmbeddedDataIdSchema.parse("ownerCue0001"),
              atMs: 10,
              command: {
                kind: "target-command",
                ownerId: cueOwner,
                targetId: fixtureNodeId("cueTarget001"),
                type: "select",
              },
              seekBehavior: "consume",
            },
            {
              id: EmbeddedDataIdSchema.parse("duplicateCue"),
              atMs: 30,
              command: {
                kind: "target-command",
                ownerId: commandOwner,
                targetId: fixtureNodeId("commandTgt01"),
                type: "select",
              },
              seekBehavior: "consume",
            },
          ],
        },
      },
    };

    expect(deriveRequiredControlBindingOwnerIds(program)).toEqual([
      whenOwner,
      conditionOwner,
      commandOwner,
      waitOwner,
      cueOwner,
    ]);
    expect(deriveRequiredControlBindingOwnerIds(program)).not.toContain(revealTarget);
  });

  it("rejects a mismatched Surface program before waiting for its owners", () => {
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());
    const mismatchedProgram: SlideshowSurfaceRuntimeProgram = {
      presentation: {
        autoAdvance: false,
        timeline: {
          surfaceId: SECOND_SURFACE_ID,
          durationMs: 100,
          transition: null,
          layerTracks: [],
          layerTrackByOwnerId: new Map(),
          visualProgram: emptyVisualProgram(SECOND_SURFACE_ID, 100),
          cues: [
            {
              id: EmbeddedDataIdSchema.parse("mismatchCue1"),
              atMs: 0,
              command: {
                kind: "target-command",
                ownerId: NEVER_MOUNTED_OWNER_ID,
                targetId: OVERVIEW_SECTION_ID,
                type: "select",
              },
              seekBehavior: "consume",
            },
          ],
          waits: [],
        },
      },
    };

    expect(() =>
      renderTest(
        <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
          <SlideshowPlayer
            preparedDocument={prepared.preparedDocument}
            structure={prepared.structure}
            surfaceRuntimeProgramSource={(surfaceId) =>
              surfaceId === FIRST_SURFACE_ID ? mismatchedProgram : undefined
            }
          />
        </CourseThemeProvider>,
      ),
    ).toThrow(
      'Slideshow Presentation Timeline Surface "surfaceCtrl2" does not match active Surface "surfaceCtrl1".',
    );
  });

  it("disposes a new composition when its Presentation guard rejects Session identity", async () => {
    const presentation = createControllablePresentationSession(
      Object.freeze({ ...presentationSnapshot("completed"), surfaceId: SECOND_SURFACE_ID }),
    );
    slideshowRuntimeTestProbe.createComposition = (input) =>
      testComposition(input, presentation.session);
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());

    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) =>
            surfaceId === FIRST_SURFACE_ID
              ? configuredPresentationProgram(FIRST_SURFACE_ID)
              : undefined
          }
        />
      </CourseThemeProvider>,
    );

    await waitFor(() => expect(presentation.dispose).toHaveBeenCalledOnce());
    expect(presentation.listenerCount).toBe(0);
  });

  it.each([
    {
      name: "awaiting start",
      snapshot: presentationSnapshot("awaiting-start"),
      expectedNextEnabled: false,
      expectedContinue: false,
      expectedContentInteraction: "inert",
      expectedPromptTitle: null,
      expectedPromptInstruction: null,
    },
    {
      name: "playing",
      snapshot: presentationSnapshot("playing"),
      expectedNextEnabled: false,
      expectedContinue: false,
      expectedContentInteraction: "inert",
      expectedPromptTitle: null,
      expectedPromptInstruction: null,
    },
    {
      name: "paused",
      snapshot: presentationSnapshot("paused"),
      expectedNextEnabled: false,
      expectedContinue: false,
      expectedContentInteraction: "inert",
      expectedPromptTitle: null,
      expectedPromptInstruction: null,
    },
    {
      name: "manual hold",
      snapshot: presentationSnapshot("held", {
        kind: "manual",
        waitId: fixtureDataId("manual-hold"),
      }),
      expectedNextEnabled: false,
      expectedContinue: true,
      expectedContentInteraction: "enabled",
      expectedPromptTitle: "Presentation paused",
      expectedPromptInstruction: "Continue when you’re ready.",
    },
    {
      name: "learner waiting",
      snapshot: presentationSnapshot("held", {
        kind: "learner",
        waitId: fixtureDataId("learner-waiting"),
        status: "waiting",
      }),
      expectedNextEnabled: false,
      expectedContinue: false,
      gateObservation: "awaiting-satisfaction",
      expectedContentInteraction: "enabled",
      expectedPromptTitle: "Your turn",
      expectedPromptInstruction: "Complete the required interaction on this slide to continue.",
    },
    {
      name: "learner waiting before gate registration",
      snapshot: presentationSnapshot("held", {
        kind: "learner",
        waitId: fixtureDataId("learner-before-gate"),
        status: "waiting",
      }),
      expectedNextEnabled: false,
      expectedContinue: false,
      expectedContentInteraction: "inert",
      expectedPromptTitle: "Please wait",
      expectedPromptInstruction: "Preparing the next step…",
    },
    {
      name: "learner satisfaction observed while its turn settles",
      snapshot: presentationSnapshot("held", {
        kind: "learner",
        waitId: fixtureDataId("learner-observed"),
        status: "waiting",
      }),
      expectedNextEnabled: false,
      expectedContinue: false,
      gateObservation: "satisfaction-observed",
      expectedContentInteraction: "inert",
      expectedPromptTitle: "Please wait",
      expectedPromptInstruction: "Preparing the next step…",
    },
    {
      name: "learner ready",
      snapshot: presentationSnapshot("held", {
        kind: "learner",
        waitId: fixtureDataId("learner-ready"),
        status: "ready",
      }),
      expectedNextEnabled: false,
      expectedContinue: true,
      expectedContentInteraction: "inert",
      expectedPromptTitle: "Interaction complete",
      expectedPromptInstruction: "Continue when you’re ready.",
    },
    {
      name: "completed",
      snapshot: presentationSnapshot("completed"),
      expectedNextEnabled: true,
      expectedContinue: false,
      expectedContentInteraction: "inert",
      expectedPromptTitle: null,
      expectedPromptInstruction: null,
    },
    {
      name: "stopped",
      snapshot: presentationSnapshot("stopped"),
      expectedNextEnabled: false,
      expectedContinue: false,
      expectedContentInteraction: "inert",
      expectedPromptTitle: null,
      expectedPromptInstruction: null,
    },
  ] as const)("keeps each control single-purpose from $name", async (testCase) => {
    const presentation = createControllablePresentationSession(testCase.snapshot);
    const learner = createControllableLearnerRuntime(
      "gateObservation" in testCase ? testCase.gateObservation : "inactive",
    );
    slideshowRuntimeTestProbe.createComposition = (input) =>
      testComposition(input, presentation.session, learner.runtime);
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());
    const surfaceRuntimeProgramSource: SlideshowSurfaceRuntimeProgramSource = (surfaceId) =>
      surfaceId === FIRST_SURFACE_ID ? configuredPresentationProgram(surfaceId) : undefined;

    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={surfaceRuntimeProgramSource}
        />
      </CourseThemeProvider>,
    );

    const next = await screen.findByRole("button", { name: "Next slide" });
    const canvas = document.querySelector(".sc-slideshow-player__canvas");
    await waitFor(() =>
      expect(canvas).toHaveAttribute(
        "data-content-interaction",
        testCase.expectedContentInteraction,
      ),
    );
    if (testCase.expectedContentInteraction === "inert") {
      expect(canvas).toHaveAttribute("inert");
    } else {
      expect(canvas).not.toHaveAttribute("inert");
    }
    if (testCase.expectedNextEnabled) {
      await waitFor(() => expect(next).not.toBeDisabled());
    } else {
      await waitFor(() => expect(next).toBeDisabled());
    }
    const transportControl = await screen.findByRole("button", {
      name: testCase.snapshot.phase === "playing" ? "Pause presentation" : "Play presentation",
    });
    const continueControl = testCase.expectedContinue
      ? await screen.findByRole("button", { name: "Continue presentation" })
      : screen.queryByRole("button", { name: "Continue presentation" });
    expect(continueControl !== null).toBe(testCase.expectedContinue);
    if (testCase.expectedPromptTitle) {
      expect(screen.getByText(testCase.expectedPromptTitle)).toBeVisible();
      expect(screen.getByText(requirePresent(testCase.expectedPromptInstruction))).toBeVisible();
    } else {
      expect(document.querySelector(".sc-slideshow-player__presentation-checkpoint")).toBeNull();
    }
    if (
      testCase.snapshot.phase === "held" ||
      testCase.snapshot.phase === "completed" ||
      testCase.snapshot.phase === "stopped"
    ) {
      expect(transportControl).toBeDisabled();
    } else {
      expect(transportControl).not.toBeDisabled();
    }
    expect(presentation.play).not.toHaveBeenCalled();
    expect(presentation.advance).not.toHaveBeenCalled();

    fireEvent.click(next);

    expect(presentation.play).not.toHaveBeenCalled();
    expect(presentation.advance).not.toHaveBeenCalled();
    if (testCase.expectedNextEnabled) {
      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("2 of 2"));
    } else {
      expect(screen.getByRole("status")).toHaveTextContent("1 of 2");
    }

    if (continueControl) {
      fireEvent.click(continueControl);
      expect(presentation.advance).toHaveBeenCalledOnce();
    }
  });

  it("auto-starts each configured Surface and requests the next Surface after completion", async () => {
    const presentations = new Map<
      SurfaceId,
      ReturnType<typeof createControllablePresentationSession>
    >();
    slideshowRuntimeTestProbe.createComposition = (rawInput) => {
      const input = rawInput;
      const presentation = createControllablePresentationSession(
        Object.freeze({ ...presentationSnapshot("awaiting-start"), surfaceId: input.surfaceId }),
      );
      presentations.set(input.surfaceId, presentation);
      return testComposition(input, presentation.session);
    };
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());

    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) =>
            configuredPresentationProgram(surfaceId, true)
          }
        />
      </CourseThemeProvider>,
    );

    await waitFor(() => expect(presentations.get(FIRST_SURFACE_ID)?.play).toHaveBeenCalledOnce());
    expect(screen.getByRole("button", { name: "Next slide" })).toBeDisabled();

    act(() => {
      presentations
        .get(FIRST_SURFACE_ID)
        ?.setSnapshot(
          Object.freeze({ ...presentationSnapshot("completed"), surfaceId: FIRST_SURFACE_ID }),
        );
    });

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("2 of 2"));
    await waitFor(() => expect(presentations.get(SECOND_SURFACE_ID)?.play).toHaveBeenCalledOnce());
  });

  it("does not retry narrated autoplay after a playback refusal", async () => {
    const actual = await vi.importActual<typeof import("./slideshow-surface-runtime-composition")>(
      "./slideshow-surface-runtime-composition",
    );
    const media = createPendingNarrationAudio();
    media.play.mockRejectedValueOnce(new DOMException("gesture required", "NotAllowedError"));
    slideshowRuntimeTestProbe.createComposition = (rawInput) =>
      actual.createSlideshowSurfaceRuntimeComposition({
        ...rawInput,
        createNarrationAudioElement: () => media.audio,
      });
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());
    const programSource: SlideshowSurfaceRuntimeProgramSource = (surfaceId) => {
      if (surfaceId !== FIRST_SURFACE_ID) return undefined;
      const program = configuredPresentationProgram(surfaceId, true);
      return {
        presentation: {
          ...requirePresent(program.presentation),
          timeline: {
            ...requirePresent(program.presentation).timeline,
            narration: {
              source: {
                mode: "external",
                src: "https://media.example.test/narration.mp3",
              },
            },
          },
        },
      };
    };
    const mounted = renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={programSource}
        />
      </CourseThemeProvider>,
    );

    try {
      await waitFor(() => expect(media.audio.src).toContain("narration.mp3"));
      await act(async () => {
        media.confirmMetadata(10);
        for (let index = 0; index < 20; index += 1) await Promise.resolve();
      });
      await waitFor(() => expect(media.play).toHaveBeenCalledOnce());
      await act(async () => {
        for (let index = 0; index < 20; index += 1) await Promise.resolve();
      });
      expect(media.play).toHaveBeenCalledOnce();
    } finally {
      mounted.unmount();
    }
  });

  it("keeps an author-preview Surface paused even when authored auto-advance is enabled", async () => {
    const presentation = createControllablePresentationSession(
      presentationSnapshot("awaiting-start"),
    );
    slideshowRuntimeTestProbe.createComposition = (rawInput) =>
      testComposition(rawInput, presentation.session);
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());

    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) =>
            configuredPresentationProgram(surfaceId, true)
          }
          autoPlayPresentation={false}
        />
      </CourseThemeProvider>,
    );

    await screen.findByRole("button", { name: "Play presentation" });
    expect(presentation.play).not.toHaveBeenCalled();
  });

  it("keeps an auto-advancing manual Wait behind explicit Continue", async () => {
    const presentation = createControllablePresentationSession(
      presentationSnapshot("held", {
        kind: "manual",
        waitId: fixtureDataId("auto-manual-hold"),
      }),
    );
    slideshowRuntimeTestProbe.createComposition = (input) =>
      testComposition(input, presentation.session);
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());

    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) =>
            surfaceId === FIRST_SURFACE_ID
              ? configuredPresentationProgram(surfaceId, true)
              : undefined
          }
        />
      </CourseThemeProvider>,
    );

    expect(await screen.findByRole("button", { name: "Continue presentation" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Next slide" })).toBeDisabled();
    expect(presentation.play).not.toHaveBeenCalled();
    expect(presentation.advance).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "announces the first checkpoint and restores focus only if Continue still owns it (tab away: %s)",
    async (tabAway) => {
      const user = userEvent.setup();
      const presentation = createControllablePresentationSession(presentationSnapshot("paused"));
      slideshowRuntimeTestProbe.createComposition = (input) =>
        testComposition(input, presentation.session);
      const prepared = prepareSlideshowDocument(tabsSlideshowDocument());

      renderTest(
        <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
          <SlideshowPlayer
            preparedDocument={prepared.preparedDocument}
            structure={prepared.structure}
            surfaceRuntimeProgramSource={(surfaceId) =>
              surfaceId === FIRST_SURFACE_ID ? configuredPresentationProgram(surfaceId) : undefined
            }
          />
          <button type="button">Outside player</button>
        </CourseThemeProvider>,
      );

      const next = await screen.findByRole("button", { name: "Next slide" });
      expect(next).toBeDisabled();
      const player = screen.getByTestId("slideshow-player");
      const checkpointAnnouncement = '.sc-slideshow-player__viewport > [aria-live="polite"]';
      const announcement = player.querySelector(checkpointAnnouncement);
      expect(announcement).toBeEmptyDOMElement();

      act(() =>
        presentation.setSnapshot(
          presentationSnapshot("held", {
            kind: "manual",
            waitId: fixtureDataId("focus-manual-hold"),
          }),
        ),
      );
      const continueControl = await screen.findByRole("button", { name: "Continue presentation" });
      expect(player.querySelector(checkpointAnnouncement)).toBe(announcement);
      expect(announcement).toHaveTextContent("Presentation paused. Continue when you’re ready.");
      continueControl.focus();
      await user.keyboard("{Enter}");
      expect(presentation.advance).toHaveBeenCalledOnce();

      const outside = screen.getByRole("button", { name: "Outside player" });
      if (tabAway) {
        await user.tab({ shift: true });
        expect(continueControl).not.toHaveFocus();
        outside.focus();
      }

      act(() => presentation.setSnapshot(presentationSnapshot("paused")));
      const expectedFocus = tabAway ? outside : screen.getByTestId("slideshow-controls");
      await waitFor(() => expect(expectedFocus).toHaveFocus());
      expect(continueControl).not.toBeInTheDocument();

      expect(player.querySelector(checkpointAnnouncement)).toBe(announcement);
      expect(announcement).toBeEmptyDOMElement();
    },
  );

  it("closes mounted content when the active learner gate observes satisfaction", async () => {
    const presentation = createControllablePresentationSession(
      presentationSnapshot("held", {
        kind: "learner",
        waitId: fixtureDataId("observed-wait"),
        status: "waiting",
      }),
    );
    const learner = createControllableLearnerRuntime("awaiting-satisfaction");
    slideshowRuntimeTestProbe.createComposition = (input) =>
      testComposition(input, presentation.session, learner.runtime);
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());

    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) =>
            surfaceId === FIRST_SURFACE_ID
              ? configuredPresentationProgram(FIRST_SURFACE_ID)
              : undefined
          }
        />
      </CourseThemeProvider>,
    );

    const canvas = await waitFor(() => {
      const candidate = document.querySelector(".sc-slideshow-player__canvas");
      expect(candidate).toHaveAttribute("data-content-interaction", "enabled");
      return candidate;
    });
    const contentOwner = document.querySelector<HTMLElement>(
      '[data-slideshow-overlay-owner="content"]',
    );
    const chromeOwner = document.querySelector<HTMLElement>(
      '[data-slideshow-overlay-owner="chrome"]',
    );
    expect(canvas).not.toHaveAttribute("inert");
    expect(contentOwner).not.toHaveAttribute("inert");
    expect(chromeOwner).not.toHaveAttribute("inert");

    act(() => learner.setSnapshot("satisfaction-observed"));

    await waitFor(() => expect(canvas).toHaveAttribute("inert"));
    expect(canvas).toHaveAttribute("data-content-interaction", "inert");
    expect(contentOwner).toHaveAttribute("inert");
    expect(chromeOwner).not.toHaveAttribute("inert");
  });

  it("evacuates focus from a closing content portal without moving chrome focus", async () => {
    const presentation = createControllablePresentationSession(
      presentationSnapshot("held", {
        kind: "learner",
        waitId: fixtureDataId("portal-focus-wait"),
        status: "waiting",
      }),
    );
    const learner = createControllableLearnerRuntime("awaiting-satisfaction");
    slideshowRuntimeTestProbe.renderContentPortal = true;
    slideshowRuntimeTestProbe.createComposition = (input) =>
      testComposition(input, presentation.session, learner.runtime);
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());

    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) =>
            surfaceId === FIRST_SURFACE_ID
              ? configuredPresentationProgram(FIRST_SURFACE_ID)
              : undefined
          }
        />
      </CourseThemeProvider>,
    );

    const portalControl = await screen.findByRole("button", { name: "Content portal control" });
    const canvas = document.querySelector(".sc-slideshow-player__canvas");
    await waitFor(() => expect(canvas).not.toHaveAttribute("inert"));
    portalControl.focus();
    expect(document.activeElement).toBe(portalControl);

    act(() => learner.setSnapshot("satisfaction-observed"));

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByTestId("slideshow-controls")),
    );
    expect(portalControl.closest('[data-slideshow-overlay-owner="content"]')).toHaveAttribute(
      "inert",
    );

    act(() => learner.setSnapshot("awaiting-satisfaction"));
    const chromeControl = screen.getByRole("button", {
      name: "Introduction, Course Section 1 of 1",
    });
    chromeControl.focus();
    expect(document.activeElement).toBe(chromeControl);

    act(() => learner.setSnapshot("satisfaction-observed"));

    await waitFor(() => expect(canvas).toHaveAttribute("inert"));
    expect(document.activeElement).toBe(chromeControl);
  });

  it("opens only for a fresh gate registration after backward Presentation passage", async () => {
    const waitId = fixtureDataId("reentered-wait");
    const presentation = createControllablePresentationSession(
      presentationSnapshot("held", { kind: "learner", waitId, status: "waiting" }),
    );
    const learner = createControllableLearnerRuntime("awaiting-satisfaction");
    slideshowRuntimeTestProbe.createComposition = (input) =>
      testComposition(input, presentation.session, learner.runtime);
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());
    const { unmount } = renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) =>
            surfaceId === FIRST_SURFACE_ID
              ? configuredPresentationProgram(FIRST_SURFACE_ID)
              : undefined
          }
        />
      </CourseThemeProvider>,
    );
    const canvas = document.querySelector(".sc-slideshow-player__canvas");

    await waitFor(() => expect(canvas).not.toHaveAttribute("inert"));
    expect(learner.listenerCount).toBe(1);

    act(() => learner.setSnapshot("satisfaction-observed"));
    await waitFor(() => expect(canvas).toHaveAttribute("inert"));

    act(() => {
      learner.setSnapshot("inactive");
      presentation.setSnapshot(presentationSnapshot("paused"));
    });
    expect(canvas).toHaveAttribute("inert");

    act(() =>
      presentation.setSnapshot(
        presentationSnapshot("held", { kind: "learner", waitId, status: "waiting" }),
      ),
    );
    expect(canvas).toHaveAttribute("inert");

    act(() => learner.setSnapshot("awaiting-satisfaction"));
    await waitFor(() => expect(canvas).not.toHaveAttribute("inert"));

    act(() => {
      learner.setSnapshot("inactive");
      presentation.setSnapshot(presentationSnapshot("completed"));
    });
    await waitFor(() => expect(canvas).toHaveAttribute("inert"));

    act(() => presentation.setSnapshot(presentationSnapshot("stopped")));
    expect(canvas).toHaveAttribute("inert");

    unmount();
    expect(learner.listenerCount).toBe(0);
  });

  it("keeps configured Next pending until the exact owner readiness request completes", async () => {
    const cancelReadiness = vi.fn();
    const notifyWhenOwnersMounted = vi.fn(
      (_ownerIds: readonly EmbeddedNodeId[], _listener: () => void) => cancelReadiness,
    );
    const createComposition = vi.fn();
    slideshowRuntimeTestProbe.getControlBindings = () => ({
      get: vi.fn(),
      register: vi.fn(),
      notifyWhenOwnersMounted,
    });
    slideshowRuntimeTestProbe.createComposition = createComposition;
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());
    const configuredProgram: SlideshowSurfaceRuntimeProgram = {
      presentation: {
        autoAdvance: false,
        timeline: {
          surfaceId: FIRST_SURFACE_ID,
          durationMs: 100,
          transition: null,
          layerTracks: [],
          layerTrackByOwnerId: new Map(),
          visualProgram: emptyVisualProgram(FIRST_SURFACE_ID, 100),
          waits: [],
          cues: [
            {
              id: EmbeddedDataIdSchema.parse("pendingCue01"),
              atMs: 0,
              command: {
                kind: "target-command",
                ownerId: TABS_OWNER_ID,
                targetId: OVERVIEW_SECTION_ID,
                type: "select",
              },
              seekBehavior: "reconstruct-state",
            },
          ],
        },
      },
    };
    const { unmount } = renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) =>
            surfaceId === FIRST_SURFACE_ID ? configuredProgram : undefined
          }
        />
      </CourseThemeProvider>,
    );

    const next = await screen.findByRole("button", { name: "Next slide" });
    await waitFor(() => expect(notifyWhenOwnersMounted).toHaveBeenCalledOnce());
    expect(notifyWhenOwnersMounted.mock.calls[0]?.[0]).toEqual([TABS_OWNER_ID]);
    expect(next).toBeDisabled();
    expect(document.querySelector(".sc-slideshow-player__canvas")).toHaveAttribute("inert");

    fireEvent.click(next);

    expect(screen.getByRole("status")).toHaveTextContent("1 of 2");
    expect(createComposition).not.toHaveBeenCalled();
    unmount();
    expect(cancelReadiness).toHaveBeenCalledOnce();
  });

  it("keeps an expected advance refusal at the current checkpoint", async () => {
    const presentation = createControllablePresentationSession(
      presentationSnapshot("held", {
        kind: "manual",
        waitId: fixtureDataId("refused-advance"),
      }),
    );
    presentation.advance.mockImplementation(() =>
      Result.err({ reason: "not-at-checkpoint", phase: "held" }),
    );
    slideshowRuntimeTestProbe.createComposition = (input) =>
      testComposition(input, presentation.session);
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());

    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) =>
            surfaceId === FIRST_SURFACE_ID ? configuredPresentationProgram(surfaceId) : undefined
          }
        />
      </CourseThemeProvider>,
    );

    const next = await screen.findByRole("button", { name: "Next slide" });
    const continueControl = await screen.findByRole("button", {
      name: "Continue presentation",
    });
    expect(next).toBeDisabled();

    await userEvent.click(continueControl);

    expect(presentation.advance).toHaveBeenCalledOnce();
    expect(screen.getByRole("status")).toHaveTextContent("1 of 2");
    expect(next).toBeDisabled();
  });

  it("runs learner-only Tabs rules while Next remains ordinary navigation", async () => {
    const user = userEvent.setup();
    const reports: LearnerInteractionTurnReport[] = [];
    const portProbe: { current: LearnerInteractionPreviewReportsPort | null } = { current: null };
    const learnerInteractions = createTabsLearnerWaitProgram().learnerInteractions;
    if (!learnerInteractions) throw new Error("Expected the Tabs learner program.");
    const learnerOnlyProgram: SlideshowSurfaceRuntimeProgram = { learnerInteractions };
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());

    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) =>
            surfaceId === FIRST_SURFACE_ID ? learnerOnlyProgram : undefined
          }
          onLearnerInteractionReportsPortChange={(port) => {
            portProbe.current = port;
          }}
        />
      </CourseThemeProvider>,
    );

    const next = await screen.findByRole("button", { name: "Next slide" });
    await waitFor(() => expect(next).not.toBeDisabled());
    expect(document.querySelector(".sc-slideshow-player__canvas")).not.toHaveAttribute("inert");
    await waitFor(() => expect(portProbe.current).not.toBeNull());
    const unsubscribeReports = requirePresent(portProbe.current).subscribeReports((report) =>
      reports.push(report),
    );
    await user.click(screen.getByRole("tab", { name: "Practice" }));
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
        "aria-selected",
        "true",
      ),
    );
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      event: { targetId: PRACTICE_SECTION_ID, type: "selected" },
      ruleEvaluations: [{ kind: "matched", ruleId: fixtureDataId("practice-selected-rule") }],
      commandExecutions: [{ outcome: { kind: "succeeded" } }],
    });
    expect(next).not.toBeDisabled();

    await user.click(next);

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("2 of 2"));
    unsubscribeReports();
  });

  it("navigates a configured Surface with no Presentation", async () => {
    slideshowRuntimeTestProbe.createComposition = (input) => testComposition(input);
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());

    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) =>
            surfaceId === FIRST_SURFACE_ID ? Object.freeze({}) : undefined
          }
        />
      </CourseThemeProvider>,
    );

    const next = await screen.findByRole("button", { name: "Next slide" });
    await waitFor(() => expect(next).not.toBeDisabled());
    expect(document.querySelector(".sc-slideshow-player__canvas")).not.toHaveAttribute("inert");
    await userEvent.click(next);

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("2 of 2"));
  });

  it.each(["no source", "no matching record"] as const)(
    "preserves ordinary navigation with $0",
    async (configuration) => {
      const createComposition = vi.fn();
      slideshowRuntimeTestProbe.createComposition = createComposition;
      const prepared = prepareSlideshowDocument(tabsSlideshowDocument());

      renderTest(
        <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
          <SlideshowPlayer
            preparedDocument={prepared.preparedDocument}
            structure={prepared.structure}
            {...(configuration === "no matching record"
              ? { surfaceRuntimeProgramSource: () => undefined }
              : {})}
          />
        </CourseThemeProvider>,
      );

      const next = await screen.findByRole("button", { name: "Next slide" });
      expect(next).not.toBeDisabled();
      await userEvent.click(next);

      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("2 of 2"));
      expect(createComposition).not.toHaveBeenCalled();
    },
  );

  it("disposes the outgoing Surface owner before installing its replacement", async () => {
    const user = userEvent.setup();
    const lifecycle = createCompositionLifecycleProbe();
    slideshowRuntimeTestProbe.createComposition = lifecycle.createComposition;
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());
    const programs = new Map<SurfaceId, SlideshowSurfaceRuntimeProgram>([
      [FIRST_SURFACE_ID, Object.freeze({})],
      [SECOND_SURFACE_ID, Object.freeze({})],
    ]);
    const { unmount } = renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) => programs.get(surfaceId)}
        />
      </CourseThemeProvider>,
    );

    await waitFor(() => expect(lifecycle.events).toEqual([`create:${FIRST_SURFACE_ID}`]));
    expect(lifecycle.learners[0]?.listenerCount).toBe(1);
    await user.click(screen.getByRole("button", { name: "Next slide" }));

    await waitFor(() =>
      expect(lifecycle.events).toEqual([
        `create:${FIRST_SURFACE_ID}`,
        `dispose:${FIRST_SURFACE_ID}`,
        `create:${SECOND_SURFACE_ID}`,
      ]),
    );
    expect(lifecycle.maximumActiveOwners).toBe(1);
    expect(lifecycle.activeOwners).toBe(1);
    expect(lifecycle.learners[0]?.listenerCount).toBe(0);
    expect(lifecycle.learners[1]?.listenerCount).toBe(1);

    unmount();

    expect(lifecycle.events).toEqual([
      `create:${FIRST_SURFACE_ID}`,
      `dispose:${FIRST_SURFACE_ID}`,
      `create:${SECOND_SURFACE_ID}`,
      `dispose:${SECOND_SURFACE_ID}`,
    ]);
    expect(lifecycle.activeOwners).toBe(0);
    expect(lifecycle.learners[1]?.listenerCount).toBe(0);
  });

  it("detaches outgoing Presentation snapshots before the incoming Surface is authoritative", async () => {
    const outgoingPresentation = createControllablePresentationSession(
      presentationSnapshot("completed"),
    );
    const outgoingLearner = createControllableLearnerRuntime("inactive");
    slideshowRuntimeTestProbe.createComposition = (rawInput) => {
      const input = rawInput;
      return testComposition(
        input,
        input.surfaceId === FIRST_SURFACE_ID ? outgoingPresentation.session : undefined,
        input.surfaceId === FIRST_SURFACE_ID ? outgoingLearner.runtime : inactiveLearnerRuntime(),
      );
    };
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());
    const programs = new Map<SurfaceId, SlideshowSurfaceRuntimeProgram>([
      [FIRST_SURFACE_ID, configuredPresentationProgram(FIRST_SURFACE_ID)],
      [SECOND_SURFACE_ID, Object.freeze({})],
    ]);
    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) => programs.get(surfaceId)}
        />
      </CourseThemeProvider>,
    );

    const next = await screen.findByRole("button", { name: "Next slide" });
    await waitFor(() => expect(outgoingPresentation.listenerCount).toBe(3));
    await waitFor(() => expect(outgoingLearner.listenerCount).toBe(1));
    const staleGuardListener = outgoingPresentation.capturedListeners[0];
    const stalePresentationListener = outgoingPresentation.capturedListeners[1];
    const staleGateListener = outgoingLearner.capturedListeners[0];
    if (!staleGuardListener) throw new Error("Expected the outgoing guard subscription.");
    if (!stalePresentationListener || !staleGateListener) {
      throw new Error("Expected outgoing Presentation and gate projection subscriptions.");
    }
    await userEvent.click(next);

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("2 of 2"));
    await waitFor(() => expect(outgoingPresentation.listenerCount).toBe(0));
    expect(outgoingLearner.listenerCount).toBe(0);
    expect(outgoingPresentation.dispose).toHaveBeenCalledOnce();

    act(() => outgoingPresentation.setSnapshot(presentationSnapshot("awaiting-start")));

    expect(screen.getByRole("status")).toHaveTextContent("2 of 2");

    outgoingPresentation.replaceSnapshot(
      presentationWaitingSnapshot(FIRST_SURFACE_ID, fixtureDataId("stale-wait01")),
    );
    act(() => staleGuardListener());
    act(() => {
      outgoingLearner.replaceSnapshot("satisfaction-observed");
      stalePresentationListener();
      staleGateListener();
    });

    expect(surfaceExitEnvironment().getSnapshot()).toEqual({
      status: "allowed",
      surfaceId: SECOND_SURFACE_ID,
      blockers: [],
    });
    expect(document.querySelector(".sc-slideshow-player__canvas")).not.toHaveAttribute("inert");
    expect(screen.getByRole("button", { name: "Previous slide" })).not.toBeDisabled();
  });

  it("replaces the Surface owner when the renderer creates a new Editor", async () => {
    const presentations: ReturnType<typeof createControllablePresentationSession>[] = [];
    const lifecycle = createCompositionLifecycleProbe(() => {
      const presentation = createControllablePresentationSession(presentationSnapshot("completed"));
      presentations.push(presentation);
      return presentation.session;
    });
    slideshowRuntimeTestProbe.createComposition = lifecycle.createComposition;
    const firstPrepared = prepareSlideshowDocument(tabsSlideshowDocument());
    const secondPrepared = prepareSlideshowDocument(tabsSlideshowDocument());
    const program = configuredPresentationProgram(FIRST_SURFACE_ID);
    const onRendererReady = vi.fn();
    const source: SlideshowSurfaceRuntimeProgramSource = (surfaceId) =>
      surfaceId === FIRST_SURFACE_ID ? program : undefined;
    const { rerender, unmount } = renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={firstPrepared.preparedDocument}
          structure={firstPrepared.structure}
          surfaceRuntimeProgramSource={source}
          onRendererReady={onRendererReady}
        />
      </CourseThemeProvider>,
    );
    await waitFor(() => expect(onRendererReady).toHaveBeenCalledOnce());
    await waitFor(() => expect(lifecycle.events).toEqual([`create:${FIRST_SURFACE_ID}`]));
    await waitFor(() => expect(presentations[0]?.listenerCount).toBe(3));
    expect(lifecycle.learners[0]?.listenerCount).toBe(1);

    rerender(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={secondPrepared.preparedDocument}
          structure={secondPrepared.structure}
          surfaceRuntimeProgramSource={source}
          onRendererReady={onRendererReady}
        />
      </CourseThemeProvider>,
    );

    await waitFor(() => expect(onRendererReady).toHaveBeenCalledTimes(2));
    expect(onRendererReady.mock.calls[0]?.[0]).not.toBe(onRendererReady.mock.calls[1]?.[0]);
    await waitFor(() =>
      expect(lifecycle.events).toEqual([
        `create:${FIRST_SURFACE_ID}`,
        `dispose:${FIRST_SURFACE_ID}`,
        `create:${FIRST_SURFACE_ID}`,
      ]),
    );
    expect(lifecycle.maximumActiveOwners).toBe(1);
    expect(presentations[0]?.listenerCount).toBe(0);
    expect(presentations[0]?.dispose).toHaveBeenCalledOnce();
    expect(presentations.at(-1)?.listenerCount).toBe(3);
    expect(lifecycle.learners[0]?.listenerCount).toBe(0);
    expect(lifecycle.learners.at(-1)?.listenerCount).toBe(1);

    unmount();
    expect(lifecycle.activeOwners).toBe(0);
    expect(presentations.at(-1)?.listenerCount).toBe(0);
    expect(presentations.at(-1)?.dispose).toHaveBeenCalledOnce();
    expect(lifecycle.learners.at(-1)?.listenerCount).toBe(0);
  });

  it("ignores cancelled readiness from a replaced Editor", async () => {
    const readinessRequests: Array<{
      readonly listener: () => void;
      readonly cancel: ReturnType<typeof vi.fn>;
    }> = [];
    slideshowRuntimeTestProbe.getControlBindings = () => ({
      get: vi.fn(),
      register: vi.fn(),
      notifyWhenOwnersMounted: vi.fn(
        (_ownerIds: readonly EmbeddedNodeId[], listener: () => void) => {
          const cancel = vi.fn();
          readinessRequests.push({ listener, cancel });
          return cancel;
        },
      ),
    });
    const createComposition = vi.fn((input: CreateSlideshowSurfaceRuntimeCompositionInput) =>
      testComposition(input),
    );
    slideshowRuntimeTestProbe.createComposition = createComposition;
    const firstPrepared = prepareSlideshowDocument(tabsSlideshowDocument());
    const secondPrepared = prepareSlideshowDocument(tabsSlideshowDocument());
    const pendingProgram = presentationProgramWithOwner(FIRST_SURFACE_ID, TABS_OWNER_ID);
    const source: SlideshowSurfaceRuntimeProgramSource = (surfaceId) =>
      surfaceId === FIRST_SURFACE_ID ? pendingProgram : undefined;
    const { rerender, unmount } = renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={firstPrepared.preparedDocument}
          structure={firstPrepared.structure}
          surfaceRuntimeProgramSource={source}
        />
      </CourseThemeProvider>,
    );
    await waitFor(() => expect(readinessRequests).toHaveLength(1));

    rerender(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={secondPrepared.preparedDocument}
          structure={secondPrepared.structure}
          surfaceRuntimeProgramSource={source}
        />
      </CourseThemeProvider>,
    );

    await waitFor(() => expect(readinessRequests).toHaveLength(2));
    expect(readinessRequests[0]?.cancel).toHaveBeenCalledOnce();
    act(() => readinessRequests[0]?.listener());
    expect(createComposition).not.toHaveBeenCalled();

    act(() => readinessRequests[1]?.listener());
    await waitFor(() => expect(createComposition).toHaveBeenCalledOnce());

    unmount();
    expect(readinessRequests[1]?.cancel).toHaveBeenCalledOnce();
  });

  it("retains one active Surface owner across a Strict Mode-style effect reconnect", async () => {
    const presentations: ReturnType<typeof createControllablePresentationSession>[] = [];
    const lifecycle = createCompositionLifecycleProbe(() => {
      const presentation = createControllablePresentationSession(presentationSnapshot("completed"));
      presentations.push(presentation);
      return presentation.session;
    });
    slideshowRuntimeTestProbe.createComposition = lifecycle.createComposition;
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());
    const program = configuredPresentationProgram(FIRST_SURFACE_ID);
    const source: SlideshowSurfaceRuntimeProgramSource = (surfaceId) =>
      surfaceId === FIRST_SURFACE_ID ? program : undefined;
    const { rerender, unmount } = renderTest(
      <StrictMode>
        <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
          <SlideshowPlayer
            preparedDocument={prepared.preparedDocument}
            structure={prepared.structure}
            surfaceRuntimeProgramSource={source}
          />
        </CourseThemeProvider>
      </StrictMode>,
    );
    await waitFor(() => expect(lifecycle.events).toEqual([`create:${FIRST_SURFACE_ID}`]));
    await waitFor(() => expect(presentations[0]?.listenerCount).toBe(3));
    expect(lifecycle.learners[0]?.listenerCount).toBe(1);
    const reprojectedStructure = projectCourseStructure(prepared.preparedDocument.content);
    if (!reprojectedStructure || reprojectedStructure.mode !== "slideshow") {
      throw new Error("Expected a reprojected Slideshow structure.");
    }

    rerender(
      <StrictMode>
        <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
          <SlideshowPlayer
            preparedDocument={prepared.preparedDocument}
            structure={reprojectedStructure}
            surfaceRuntimeProgramSource={source}
          />
        </CourseThemeProvider>
      </StrictMode>,
    );

    await waitFor(() => expect(lifecycle.events.length).toBeGreaterThanOrEqual(3));
    await waitFor(() => expect(presentations.at(-1)?.listenerCount).toBe(3));
    expect(lifecycle.events.slice(0, 3)).toEqual([
      `create:${FIRST_SURFACE_ID}`,
      `dispose:${FIRST_SURFACE_ID}`,
      `create:${FIRST_SURFACE_ID}`,
    ]);
    expect(lifecycle.maximumActiveOwners).toBe(1);
    expect(lifecycle.activeOwners).toBe(1);
    expect(presentations[0]?.listenerCount).toBe(0);
    expect(presentations[0]?.dispose).toHaveBeenCalledOnce();
    expect(presentations.at(-1)?.listenerCount).toBe(3);
    expect(lifecycle.learners[0]?.listenerCount).toBe(0);
    expect(lifecycle.learners.at(-1)?.listenerCount).toBe(1);

    unmount();

    expect(lifecycle.activeOwners).toBe(0);
    expect(lifecycle.disposals).toBe(lifecycle.creations);
    expect(presentations.at(-1)?.listenerCount).toBe(0);
    expect(presentations.at(-1)?.dispose).toHaveBeenCalledOnce();
    expect(lifecycle.learners.at(-1)?.listenerCount).toBe(0);
  });

  it("blocks Previous and Course Section navigation until the active learner Wait passes", async () => {
    const user = userEvent.setup();
    const prepared = prepareSlideshowDocument(sectionedTabsSlideshowDocument());
    const programs = new Map<SurfaceId, SlideshowSurfaceRuntimeProgram>([
      [FIRST_SURFACE_ID, createTabsLearnerWaitProgram()],
    ]);
    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) => programs.get(surfaceId)}
        />
      </CourseThemeProvider>,
    );

    const next = await screen.findByRole("button", { name: "Next slide" });
    await waitFor(() => expect(next).not.toBeDisabled());
    await user.click(next);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("2 of 2"));
    await user.click(await screen.findByRole("button", { name: "Play presentation" }));
    await waitFor(() => expect(next).toBeDisabled());
    expect(screen.getByRole("status")).toHaveTextContent("2 of 2");

    const courseSectionButton = screen.getByRole("button", {
      name: "Practice, Course Section 2 of 2",
    });
    const previous = screen.getByRole("button", { name: "Previous slide" });
    expect(courseSectionButton).toBeDisabled();
    expect(previous).toBeDisabled();
    expect(
      screen.getByText("Complete the required interaction before moving to another slide."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Practice" }));

    await waitFor(() => expect(courseSectionButton).not.toBeDisabled());
    expect(previous).not.toBeDisabled();
    expect(
      screen.queryByText("Complete the required interaction before moving to another slide."),
    ).toBeNull();

    await user.click(previous);

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 of 2"));
  });

  it("lets the satisfying authored Tabs branch replace the outgoing Presentation", async () => {
    const user = userEvent.setup();
    const onActiveSurfaceChange = vi.fn();
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());
    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) =>
            surfaceId === FIRST_SURFACE_ID
              ? createTabsLearnerNavigationProgram("selected")
              : undefined
          }
          onActiveSurfaceChange={onActiveSurfaceChange}
        />
      </CourseThemeProvider>,
    );

    const next = await screen.findByRole("button", { name: "Next slide" });
    expect(next).toBeDisabled();
    await user.click(await screen.findByRole("button", { name: "Play presentation" }));
    await waitFor(() =>
      expect(
        screen.getByText("Complete the required interaction before moving to another slide."),
      ).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("tab", { name: "Practice" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("2 of 2"));
    expect(onActiveSurfaceChange).toHaveBeenLastCalledWith(SECOND_SURFACE_ID);
    expect(surfaceExitEnvironment().getSnapshot()).toEqual({
      status: "allowed",
      surfaceId: SECOND_SURFACE_ID,
      blockers: [],
    });
    expect(
      screen.queryByText("Complete the required interaction before moving to another slide."),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Previous slide" })).not.toBeDisabled();
  });

  it("keeps unrelated authored navigation blocked by the active learner Wait", async () => {
    const user = userEvent.setup();
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());
    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) =>
            surfaceId === FIRST_SURFACE_ID
              ? createTabsLearnerNavigationProgram("expanded")
              : undefined
          }
        />
      </CourseThemeProvider>,
    );

    const next = await screen.findByRole("button", { name: "Next slide" });
    expect(next).toBeDisabled();
    await user.click(await screen.findByRole("button", { name: "Play presentation" }));
    await waitFor(() => expect(next).toBeDisabled());

    await user.click(screen.getByRole("tab", { name: "Practice" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 of 2"));
    expect(next).toBeDisabled();
    expect(
      screen.getByText("Complete the required interaction before moving to another slide."),
    ).toBeInTheDocument();
  });

  it("keeps an independent blocker authoritative after a satisfying authored branch", async () => {
    const user = userEvent.setup();
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());
    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) =>
            surfaceId === FIRST_SURFACE_ID
              ? createTabsLearnerNavigationProgram("selected")
              : undefined
          }
        />
      </CourseThemeProvider>,
    );
    await waitFor(() => expect(surfaceExitTestProbe.environment).toBeDefined());
    const unregisterIndependentBlocker = surfaceExitEnvironment().registerGuard({
      ownerId: "quiz-test",
      surfaceId: FIRST_SURFACE_ID,
      getSnapshot: () => ({
        status: "blocked",
        blocker: {
          reason: "quiz-not-complete",
          ownerId: "quiz-test",
          surfaceId: FIRST_SURFACE_ID,
          attemptStatus: "in_progress",
        },
      }),
      subscribe: () => () => undefined,
    });

    const next = await screen.findByRole("button", { name: "Next slide" });
    expect(next).toBeDisabled();
    await user.click(await screen.findByRole("button", { name: "Play presentation" }));
    await waitFor(() =>
      expect(
        screen.getByText("Complete the required interactions before moving to another slide."),
      ).toBeInTheDocument(),
    );
    expect(next).toBeDisabled();

    await user.click(screen.getByRole("tab", { name: "Practice" }));

    const continueControl = await screen.findByRole("button", {
      name: "Continue presentation",
    });
    expect(next).toBeDisabled();
    await user.click(continueControl);
    expect(next).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("1 of 2");
    expect(
      screen.getByText("Complete this quiz before moving to another slide."),
    ).toBeInTheDocument();
    expect(surfaceExitEnvironment().getSnapshot()).toMatchObject({
      status: "blocked",
      surfaceId: FIRST_SURFACE_ID,
      blockers: [{ reason: "quiz-not-complete", ownerId: "quiz-test" }],
    });

    unregisterIndependentBlocker();
  });

  it("holds a time-zero Presentation for one committed Tabs learner turn before navigation", async () => {
    const user = userEvent.setup();
    const readyEditors: TiptapEditor[] = [];
    const commandEntered = deferred<void>();
    const commandCompletion = deferred<void>();
    let deferNextCommand = false;
    let canvas: Element | null = null;
    let canvasWasInertAtCommandEntry = false;
    slideshowRuntimeTestProbe.getControlBindings = (editor) => {
      const registry = getStoredControlBindingRegistryForEditor(editor);
      let wrappedTabsBinding: ReturnType<typeof registry.get>;
      const wrappedRegistry: ControlBindingRegistryPort = {
        register: (binding) => registry.register(binding),
        notifyWhenOwnersMounted: (ownerIds, listener) =>
          registry.notifyWhenOwnersMounted(ownerIds, listener),
        get(ownerId) {
          const binding = registry.get(ownerId);
          if (ownerId !== TABS_OWNER_ID || !binding?.commandExecutor) return binding;
          if (wrappedTabsBinding) return wrappedTabsBinding;
          const commandExecutor = binding.commandExecutor;
          wrappedTabsBinding = Object.freeze({
            ...binding,
            commandExecutor: Object.freeze({
              async execute(request: ControlCommandRequest) {
                if (!deferNextCommand) return commandExecutor.execute(request);
                deferNextCommand = false;
                canvasWasInertAtCommandEntry = canvas?.hasAttribute("inert") ?? false;
                commandEntered.resolve();
                await commandCompletion.promise;
                return commandExecutor.execute(request);
              },
            }),
          });
          return wrappedTabsBinding;
        },
      };
      return wrappedRegistry;
    };
    const program = createTabsLearnerWaitProgram();
    const surfaceRuntimeProgramSource: SlideshowSurfaceRuntimeProgramSource = vi.fn((surfaceId) =>
      surfaceId === FIRST_SURFACE_ID ? program : undefined,
    );
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());

    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          artifactId="artifact-tabs-learner-wait"
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={surfaceRuntimeProgramSource}
          onRendererReady={(editor) => readyEditors.push(editor)}
        />
      </CourseThemeProvider>,
    );

    await waitFor(() => expect(readyEditors).toHaveLength(1));
    const next = screen.getByRole("button", { name: "Next slide" });
    const play = await screen.findByRole("button", { name: "Play presentation" });
    expect(next).toBeDisabled();
    canvas = document.querySelector(".sc-slideshow-player__canvas");
    expect(canvas).toHaveAttribute("inert");
    expect(screen.getByRole("status")).toHaveTextContent("1 of 2");

    await user.click(play);

    await waitFor(() => expect(next).toBeDisabled());
    expect(canvas).not.toHaveAttribute("inert");
    expect(screen.getByRole("status")).toHaveTextContent("1 of 2");
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");

    const overview = screen.getByRole("tab", { name: "Overview" });
    const practice = screen.getByRole("tab", { name: "Practice" });
    deferNextCommand = true;
    const practiceClick = user.click(practice);
    await commandEntered.promise;

    expect(canvasWasInertAtCommandEntry).toBe(true);
    expect(canvas).toHaveAttribute("inert");
    expect(next).toBeDisabled();
    commandCompletion.resolve();
    await practiceClick;

    await waitFor(() => {
      expect(overview).toHaveAttribute("aria-selected", "true");
      expect(next).toBeDisabled();
      expect(canvas).toHaveAttribute("inert");
      expect(document.activeElement).toBe(screen.getByTestId("slideshow-controls"));
    });
    const continueControl = screen.getByRole("button", { name: "Continue presentation" });

    await user.tab();

    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Introduction, Course Section 1 of 1" }),
    );
    expect(canvas?.contains(document.activeElement)).toBe(false);

    await user.click(continueControl);

    expect(screen.getByRole("status")).toHaveTextContent("1 of 2");
    await waitFor(() => expect(next).not.toBeDisabled());

    await user.click(next);

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("2 of 2"));
    expect(readyEditors).toHaveLength(1);
    expect(surfaceRuntimeProgramSource).toHaveBeenCalledWith(FIRST_SURFACE_ID);
    expect(surfaceRuntimeProgramSource).toHaveBeenCalledWith(SECOND_SURFACE_ID);
  });

  it("continues an auto-advancing learner Wait from inert mounted content", async () => {
    const user = userEvent.setup();
    const program = createTabsLearnerWaitProgram(true);
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());

    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) =>
            surfaceId === FIRST_SURFACE_ID ? program : undefined
          }
        />
      </CourseThemeProvider>,
    );

    const next = await screen.findByRole("button", { name: "Next slide" });
    const canvas = document.querySelector(".sc-slideshow-player__canvas");
    expect(next).toBeDisabled();
    expect(canvas).toHaveAttribute("inert");

    await waitFor(() => {
      expect(next).toBeDisabled();
      expect(canvas).not.toHaveAttribute("inert");
    });

    await user.click(screen.getByRole("tab", { name: "Practice" }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("2 of 2");
    });
    expect(canvas).not.toHaveAttribute("inert");
  });

  it("keeps real Seek Restart and Stop lifecycle passage inert until a fresh gate opens", async () => {
    const user = userEvent.setup();
    const program = createTabsLearnerWaitProgram(false, 100);
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());
    let composition: SlideshowSurfaceRuntimeComposition | undefined;
    slideshowRuntimeTestProbe.onCompositionCreated = (candidate) => {
      composition = candidate;
    };

    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) =>
            surfaceId === FIRST_SURFACE_ID ? program : undefined
          }
        />
      </CourseThemeProvider>,
    );

    const play = await screen.findByRole("button", { name: "Play presentation" });
    const canvas = document.querySelector(".sc-slideshow-player__canvas");
    await waitFor(() => expect(composition?.presentationControls).toBeDefined());
    const activeComposition = composition;
    const session = activeComposition?.presentationControls;
    const learnerRuntime = activeComposition?.learnerRuntime;
    if (!session || !learnerRuntime || !activeComposition?.seek) {
      throw new Error("Expected a mounted real Surface runtime.");
    }
    const seek = (timeMs: number) => requirePresent(activeComposition.seek)(timeMs);

    await user.click(play);
    await waitFor(() => expect(canvas).not.toHaveAttribute("inert"));
    expect(learnerRuntime.getGateObservationSnapshot()).toEqual({
      status: "awaiting-satisfaction",
    });

    await act(async () => {
      const result = await seek(100);
      if (result.isErr())
        throw new Error(`Expected Seek to succeed, received ${result.error.reason}.`);
    });

    await waitFor(() => expect(canvas).toHaveAttribute("inert"));
    expect(learnerRuntime.getGateObservationSnapshot()).toEqual({ status: "inactive" });
    expect(session.getSnapshot()).toMatchObject({ phase: "completed", position: { timeMs: 100 } });

    await act(async () => {
      const result = await session.restart();
      if (result.isErr()) {
        throw new Error(`Expected Restart to succeed, received ${result.error.reason}.`);
      }
    });

    expect(canvas).toHaveAttribute("inert");
    expect(learnerRuntime.getGateObservationSnapshot()).toEqual({ status: "inactive" });
    expect(session.getSnapshot()).toMatchObject({
      phase: "awaiting-start",
      position: { timeMs: 0 },
    });

    await user.click(screen.getByRole("button", { name: "Play presentation" }));

    await waitFor(() => expect(canvas).not.toHaveAttribute("inert"));
    expect(learnerRuntime.getGateObservationSnapshot()).toEqual({
      status: "awaiting-satisfaction",
    });

    act(() => session.stop());

    await waitFor(() => expect(canvas).toHaveAttribute("inert"));
    expect(learnerRuntime.getGateObservationSnapshot()).toEqual({ status: "inactive" });
    expect(session.getSnapshot()).toMatchObject({ phase: "stopped" });
  });

  it("reopens or completes a mounted state Wait from its authoritative post-turn value", async () => {
    const user = userEvent.setup();
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());
    const { unmount } = renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) =>
            surfaceId === FIRST_SURFACE_ID ? createTabsStateWaitProgram(true) : undefined
          }
        />
      </CourseThemeProvider>,
    );

    const firstNext = await screen.findByRole("button", { name: "Next slide" });
    const firstCanvas = document.querySelector(".sc-slideshow-player__canvas");
    await user.click(await screen.findByRole("button", { name: "Play presentation" }));
    await waitFor(() => expect(firstCanvas).not.toHaveAttribute("inert"));

    await user.click(screen.getByRole("tab", { name: "Practice" }));

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(firstCanvas).not.toHaveAttribute("inert");
      expect(firstNext).toBeDisabled();
    });
    unmount();

    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) =>
            surfaceId === FIRST_SURFACE_ID ? createTabsStateWaitProgram(false) : undefined
          }
        />
      </CourseThemeProvider>,
    );

    const secondNext = await screen.findByRole("button", { name: "Next slide" });
    const secondCanvas = document.querySelector(".sc-slideshow-player__canvas");
    await user.click(await screen.findByRole("button", { name: "Play presentation" }));
    await waitFor(() => expect(secondCanvas).not.toHaveAttribute("inert"));

    await user.click(screen.getByRole("tab", { name: "Practice" }));

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Practice" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(secondCanvas).toHaveAttribute("inert");
      expect(secondNext).toBeDisabled();
    });
    await user.click(screen.getByRole("button", { name: "Continue presentation" }));
    await waitFor(() => expect(secondNext).not.toBeDisabled());
  });

  it("executes zero-time cues only after Play while projecting baseline and initializing the learner program at mount", async () => {
    const user = userEvent.setup();
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());
    const onReportsPortChange =
      vi.fn<(port: LearnerInteractionPreviewReportsPort | null) => void>();
    const cueReports: string[] = [];
    let activeComposition: SlideshowSurfaceRuntimeComposition | undefined;
    slideshowRuntimeTestProbe.onCompositionCreated = (candidate) => {
      activeComposition = candidate;
    };
    const zeroTimeProgram: SlideshowSurfaceRuntimeProgram = Object.freeze({
      learnerInteractions: {
        surfaceId: FIRST_SURFACE_ID,
        rulesByEvent: new Map(),
      },
      presentation: Object.freeze({
        autoAdvance: false,
        timeline: Object.freeze({
          surfaceId: FIRST_SURFACE_ID,
          durationMs: 1_000,
          transition: null,
          layerTracks: Object.freeze([]),
          layerTrackByOwnerId: new Map(),
          visualProgram: emptyVisualProgram(FIRST_SURFACE_ID, 1_000),
          cues: Object.freeze([
            Object.freeze({
              id: EmbeddedDataIdSchema.parse("zeroRecon001"),
              atMs: 0,
              command: Object.freeze({
                kind: "target-command" as const,
                ownerId: TABS_OWNER_ID,
                targetId: PRACTICE_SECTION_ID,
                type: "select",
              }),
              seekBehavior: "reconstruct-state" as const,
            }),
            Object.freeze({
              id: EmbeddedDataIdSchema.parse("zeroCons0001"),
              atMs: 0,
              command: Object.freeze({
                kind: "target-command" as const,
                ownerId: TABS_OWNER_ID,
                targetId: PRACTICE_SECTION_ID,
                type: "select",
              }),
              seekBehavior: "consume" as const,
            }),
          ]),
          waits: Object.freeze([]),
        }),
      }),
    });

    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) =>
            surfaceId === FIRST_SURFACE_ID ? zeroTimeProgram : undefined
          }
          onLearnerInteractionReportsPortChange={onReportsPortChange}
        />
      </CourseThemeProvider>,
    );

    const play = await screen.findByRole("button", { name: "Play presentation" });
    expect(play).toBeEnabled();
    await waitFor(() =>
      expect(onReportsPortChange).toHaveBeenCalledWith(
        expect.objectContaining({ subscribeReports: expect.any(Function) }),
      ),
    );
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Practice" })).toHaveAttribute("aria-selected", "false");
    expect(activeComposition?.presentationControls?.getSnapshot()).toMatchObject({
      phase: "awaiting-start",
      position: { timeMs: 0, side: "before-actions" },
    });
    const unsubscribeReports = activeComposition?.presentationControls?.subscribeCueReports(
      (report) => cueReports.push(report.cueId),
    );

    await user.click(play);

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Practice" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(cueReports).toEqual(["zeroRecon001", "zeroCons0001"]);
    });
    unsubscribeReports?.();
  });

  it("mounts controls, baseline and learner program during slow narration and keeps failed narration fallback reachable", async () => {
    const user = userEvent.setup();
    const actual = await vi.importActual<typeof import("./slideshow-surface-runtime-composition")>(
      "./slideshow-surface-runtime-composition",
    );
    const media = createPendingNarrationAudio();
    slideshowRuntimeTestProbe.createComposition = (rawInput) =>
      actual.createSlideshowSurfaceRuntimeComposition({
        ...rawInput,
        createNarrationAudioElement: () => media.audio,
      });
    const onReportsPortChange =
      vi.fn<(port: LearnerInteractionPreviewReportsPort | null) => void>();
    const prepared = prepareSlideshowDocument(tabsSlideshowDocument());
    const slowNarratedProgram: SlideshowSurfaceRuntimeProgram = Object.freeze({
      learnerInteractions: {
        surfaceId: FIRST_SURFACE_ID,
        rulesByEvent: new Map(),
      },
      presentation: Object.freeze({
        autoAdvance: false,
        timeline: Object.freeze({
          surfaceId: FIRST_SURFACE_ID,
          durationMs: 2_000,
          transition: null,
          layerTracks: Object.freeze([]),
          layerTrackByOwnerId: new Map(),
          narration: Object.freeze({
            source: Object.freeze({
              mode: "external" as const,
              src: "https://media.example.test/slow-narration.mp3",
            }),
          }),
          visualProgram: emptyVisualProgram(FIRST_SURFACE_ID, 2_000),
          cues: Object.freeze([
            Object.freeze({
              id: EmbeddedDataIdSchema.parse("slowZeroCue1"),
              atMs: 0,
              command: Object.freeze({
                kind: "target-command" as const,
                ownerId: TABS_OWNER_ID,
                targetId: PRACTICE_SECTION_ID,
                type: "select",
              }),
              seekBehavior: "reconstruct-state" as const,
            }),
          ]),
          waits: Object.freeze([]),
        }),
      }),
    });

    renderTest(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <SlideshowPlayer
          preparedDocument={prepared.preparedDocument}
          structure={prepared.structure}
          surfaceRuntimeProgramSource={(surfaceId) =>
            surfaceId === FIRST_SURFACE_ID ? slowNarratedProgram : undefined
          }
          onLearnerInteractionReportsPortChange={onReportsPortChange}
        />
      </CourseThemeProvider>,
    );

    const play = await screen.findByRole("button", { name: "Play presentation" });
    expect(play).toBeEnabled();
    expect(screen.getByText("Loading narration…")).toBeVisible();
    await waitFor(() =>
      expect(onReportsPortChange).toHaveBeenCalledWith(
        expect.objectContaining({ subscribeReports: expect.any(Function) }),
      ),
    );
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Practice" })).toHaveAttribute("aria-selected", "false");

    await waitFor(() => expect(media.audio.src).toContain("slow-narration.mp3"));
    act(() => {
      media.fail(4);
    });

    expect(await screen.findByText(/Narration is unavailable/)).toBeVisible();
    const fallback = screen.getByRole("button", { name: "Continue without narration" });
    expect(fallback).toBeEnabled();
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");

    await user.click(fallback);

    await waitFor(() => {
      expect(screen.queryByText(/Narration is unavailable/)).toBeNull();
      expect(screen.queryByText("Loading narration…")).toBeNull();
      expect(screen.getByRole("tab", { name: "Practice" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });
  });
});

function createTabsLearnerWaitProgram(
  autoAdvance = false,
  durationMs = 0,
): SlideshowSurfaceRuntimeProgram {
  const practiceSelected = {
    ownerId: TABS_OWNER_ID,
    targetId: PRACTICE_SECTION_ID,
    type: "selected",
  } as const;
  const overviewSelected = {
    ownerId: TABS_OWNER_ID,
    targetId: OVERVIEW_SECTION_ID,
    type: "selected",
  } as const;
  const practiceRule: CompiledLearnerInteractionRule = Object.freeze({
    id: fixtureDataId("practice-selected-rule"),
    when: practiceSelected,
    conditions: Object.freeze([
      {
        ownerId: TABS_OWNER_ID,
        targetId: PRACTICE_SECTION_ID,
        key: "selected",
        operator: "equals",
        value: true,
      },
    ] as const),
    commands: Object.freeze([
      {
        kind: "target-command",
        ownerId: TABS_OWNER_ID,
        targetId: OVERVIEW_SECTION_ID,
        type: "select",
      },
    ] as const),
  });
  const programmaticEventLeakRule: CompiledLearnerInteractionRule = Object.freeze({
    id: fixtureDataId("programmatic-event-leak-detector"),
    when: overviewSelected,
    conditions: Object.freeze([]),
    commands: Object.freeze([
      {
        kind: "reveal-target",
        targetId: PRACTICE_SECTION_ID,
      },
    ] as const),
  });
  const learnerInteractions: CompiledSurfaceLearnerInteractionProgram = Object.freeze({
    surfaceId: FIRST_SURFACE_ID,
    rulesByEvent: new Map([
      [createLearnerInteractionEventKey(practiceSelected), Object.freeze([practiceRule])],
      [
        createLearnerInteractionEventKey(overviewSelected),
        Object.freeze([programmaticEventLeakRule]),
      ],
    ]),
  });

  return Object.freeze({
    learnerInteractions,
    presentation: Object.freeze({
      autoAdvance,
      timeline: Object.freeze({
        surfaceId: FIRST_SURFACE_ID,
        durationMs,
        transition: null,
        layerTracks: Object.freeze([]),
        layerTrackByOwnerId: new Map(),
        visualProgram: emptyVisualProgram(FIRST_SURFACE_ID, durationMs),
        cues: Object.freeze([
          {
            id: EmbeddedDataIdSchema.parse("selectStart1"),
            atMs: 0,
            command: {
              kind: "target-command",
              ownerId: TABS_OWNER_ID,
              targetId: OVERVIEW_SECTION_ID,
              type: "select",
            },
            seekBehavior: "reconstruct-state" as const,
          },
        ] as const),
        waits: Object.freeze([
          {
            kind: "learner-wait",
            id: fixtureDataId("practicWait1"),
            atMs: 0,
            boundary: "before-actions",
            requirement: { kind: "event", ...practiceSelected },
          },
        ] as const),
      }),
    }),
  });
}

function createTabsStateWaitProgram(
  revertPracticeSelection: boolean,
): SlideshowSurfaceRuntimeProgram {
  const practiceSelected = {
    ownerId: TABS_OWNER_ID,
    targetId: PRACTICE_SECTION_ID,
    type: "selected",
  } as const;
  const revertPracticeRule: CompiledLearnerInteractionRule = Object.freeze({
    id: fixtureDataId("revert-practice-selection"),
    when: practiceSelected,
    conditions: Object.freeze([]),
    commands: Object.freeze([
      Object.freeze({
        kind: "target-command" as const,
        ownerId: TABS_OWNER_ID,
        targetId: OVERVIEW_SECTION_ID,
        type: "select",
      }),
    ] as const),
  });
  const learnerInteractions: CompiledSurfaceLearnerInteractionProgram | undefined =
    revertPracticeSelection
      ? Object.freeze({
          surfaceId: FIRST_SURFACE_ID,
          rulesByEvent: new Map([
            [
              createLearnerInteractionEventKey(practiceSelected),
              Object.freeze([revertPracticeRule]),
            ],
          ]),
        })
      : undefined;

  return Object.freeze({
    ...(learnerInteractions ? { learnerInteractions } : {}),
    presentation: Object.freeze({
      autoAdvance: false,
      timeline: Object.freeze({
        surfaceId: FIRST_SURFACE_ID,
        durationMs: 0,
        transition: null,
        layerTracks: Object.freeze([]),
        layerTrackByOwnerId: new Map(),
        visualProgram: emptyVisualProgram(FIRST_SURFACE_ID, 0),
        cues: Object.freeze([
          Object.freeze({
            id: EmbeddedDataIdSchema.parse("selectState1"),
            atMs: 0,
            command: Object.freeze({
              kind: "target-command" as const,
              ownerId: TABS_OWNER_ID,
              targetId: OVERVIEW_SECTION_ID,
              type: "select",
            }),
            seekBehavior: "reconstruct-state" as const,
          }),
        ]),
        waits: Object.freeze([
          Object.freeze({
            kind: "learner-wait" as const,
            id: fixtureDataId("stateWait001"),
            atMs: 0,
            boundary: "before-actions",
            requirement: Object.freeze({
              kind: "state" as const,
              ownerId: TABS_OWNER_ID,
              targetId: PRACTICE_SECTION_ID,
              key: "selected",
              equals: true,
            }),
          }),
        ]),
      }),
    }),
  });
}

function createTabsLearnerNavigationProgram(
  learnerWaitEventType: string,
): SlideshowSurfaceRuntimeProgram {
  const practiceSelected = {
    ownerId: TABS_OWNER_ID,
    targetId: PRACTICE_SECTION_ID,
    type: "selected",
  } as const;
  const learnerInteractions: CompiledSurfaceLearnerInteractionProgram = Object.freeze({
    surfaceId: FIRST_SURFACE_ID,
    rulesByEvent: new Map([
      [
        createLearnerInteractionEventKey(practiceSelected),
        Object.freeze([
          Object.freeze({
            id: fixtureDataId("practice-navigation-rule"),
            when: practiceSelected,
            conditions: Object.freeze([]),
            commands: Object.freeze([
              { kind: "navigate-surface" as const, surfaceId: SECOND_SURFACE_ID },
            ] as const),
          }),
        ]),
      ],
    ]),
  });

  return Object.freeze({
    learnerInteractions,
    presentation: Object.freeze({
      autoAdvance: false,
      timeline: Object.freeze({
        surfaceId: FIRST_SURFACE_ID,
        durationMs: 0,
        transition: null,
        layerTracks: Object.freeze([]),
        layerTrackByOwnerId: new Map(),
        visualProgram: emptyVisualProgram(FIRST_SURFACE_ID, 0),
        cues: Object.freeze([
          Object.freeze({
            id: EmbeddedDataIdSchema.parse("selectStart1"),
            atMs: 0,
            command: Object.freeze({
              kind: "target-command" as const,
              ownerId: TABS_OWNER_ID,
              targetId: OVERVIEW_SECTION_ID,
              type: "select",
            }),
            seekBehavior: "reconstruct-state" as const,
          }),
        ]),
        waits: Object.freeze([
          Object.freeze({
            kind: "learner-wait" as const,
            id: fixtureDataId("branchWait01"),
            atMs: 0,
            boundary: "before-actions",
            requirement: Object.freeze({
              kind: "event" as const,
              ownerId: TABS_OWNER_ID,
              targetId: PRACTICE_SECTION_ID,
              type: learnerWaitEventType,
            }),
          }),
        ]),
      }),
    }),
  });
}

function prepareSlideshowDocument(content: JSONContent) {
  const readiness = checkRuntimeDocumentReadiness(content, runtimeComposition);
  if (readiness.status !== "supported") {
    throw new Error(`Expected a prepared Slideshow fixture, received ${readiness.status}.`);
  }
  const structure = projectCourseStructure(readiness.preparedDocument.content);
  if (!structure || structure.mode !== "slideshow") {
    throw new Error("Expected a projected Slideshow fixture.");
  }
  return { preparedDocument: readiness.preparedDocument, structure };
}

function tabsSlideshowDocument(): JSONContent {
  const content = createScaffoldDocumentContent({
    mode: "slideshow",
    initialCourseSectionTitle: "Introduction",
    surfaceId: FIRST_SURFACE_ID,
  });
  const courseDocument = content.content?.[0];
  if (!courseDocument) throw new Error("Slideshow fixture is missing its courseDocument.");

  courseDocument.content = [
    { type: "courseSection", attrs: { id: "courseSect01", title: "Introduction" } },
    slideWithTabs(),
    {
      type: "surface",
      attrs: {
        id: SECOND_SURFACE_ID,
        variant: "slide-content",
        settings: slideContentSettings(),
      },
      content: [
        {
          type: "slide_title",
          attrs: { id: "titleCtrl002" },
          content: [{ type: "text", text: "Next slide" }],
        },
        {
          type: "region",
          attrs: { id: "regionCtrl02", role: "main" },
          content: [createLayerWithContent([paragraph("paraCtrl0003", "Second Surface")])],
        },
      ],
    },
  ];
  return content;
}

function sectionedTabsSlideshowDocument(): JSONContent {
  const content = tabsSlideshowDocument();
  const courseDocument = content.content?.[0];
  const secondSurface = courseDocument?.content?.pop();
  const tabsSurface = courseDocument?.content?.pop();
  if (!courseDocument || !secondSurface || !tabsSurface) {
    throw new Error("Sectioned Slideshow fixture is missing its Surfaces.");
  }
  courseDocument.content?.push(
    secondSurface,
    { type: "courseSection", attrs: { id: "courseSect02", title: "Practice" } },
    tabsSurface,
  );
  return content;
}

function slideWithTabs(): JSONContent {
  return {
    type: "surface",
    attrs: {
      id: FIRST_SURFACE_ID,
      variant: "slide-content",
      settings: slideContentSettings(),
    },
    content: [
      {
        type: "slide_title",
        attrs: { id: "titleCtrl001" },
        content: [{ type: "text", text: "Tabs learner Wait" }],
      },
      {
        type: "region",
        attrs: { id: "regionCtrl01", role: "main" },
        content: [
          createLayerWithContent([
            {
              type: "layout",
              attrs: {
                id: TABS_OWNER_ID,
                variant: "tabs",
                options: { variant: "default", label: "Lesson sections" },
              },
              content: [
                tabSection(OVERVIEW_SECTION_ID, "Overview", "paraCtrl0001"),
                tabSection(PRACTICE_SECTION_ID, "Practice", "paraCtrl0002"),
              ],
            },
          ]),
        ],
      },
    ],
  };
}

function tabSection(id: EmbeddedNodeId, label: string, paragraphId: string): JSONContent {
  return {
    type: "section",
    attrs: { id, options: { label } },
    content: [createLayerWithContent([paragraph(paragraphId, label)])],
  };
}

function paragraph(id: string, text: string): JSONContent {
  return {
    type: "paragraph",
    attrs: { id },
    content: [{ type: "text", text }],
  };
}

function slideContentSettings() {
  return {
    header: { enabled: false },
    footer: { enabled: false },
    slideTitle: { enabled: true },
  } as const;
}

function configuredPresentationProgram(
  surfaceId: SurfaceId,
  autoAdvance = false,
): SlideshowSurfaceRuntimeProgram {
  return Object.freeze({
    presentation: Object.freeze({
      autoAdvance,
      timeline: Object.freeze({
        surfaceId,
        durationMs: 100,
        transition: null,
        layerTracks: Object.freeze([]),
        layerTrackByOwnerId: new Map(),
        visualProgram: emptyVisualProgram(surfaceId, 100),
        cues: Object.freeze([]),
        waits: Object.freeze([]),
      }),
    }),
  });
}

function presentationProgramWithOwner(
  surfaceId: SurfaceId,
  ownerId: EmbeddedNodeId,
): SlideshowSurfaceRuntimeProgram {
  return Object.freeze({
    presentation: Object.freeze({
      autoAdvance: false,
      timeline: Object.freeze({
        surfaceId,
        durationMs: 100,
        transition: null,
        layerTracks: Object.freeze([]),
        layerTrackByOwnerId: new Map(),
        visualProgram: emptyVisualProgram(surfaceId, 100),
        waits: Object.freeze([]),
        cues: Object.freeze([
          Object.freeze({
            id: EmbeddedDataIdSchema.parse("ownerReady01"),
            atMs: 0,
            command: Object.freeze({
              kind: "target-command" as const,
              ownerId,
              targetId: OVERVIEW_SECTION_ID,
              type: "select",
            }),
            seekBehavior: "reconstruct-state" as const,
          }),
        ]),
      }),
    }),
  });
}

function presentationSnapshot(
  phase: PresentationPlaybackPhase,
  hold?: PresentationHold,
): PresentationPlaybackSnapshot {
  const base = {
    runNumber: 1,
    surfaceId: FIRST_SURFACE_ID,
    position: Object.freeze({
      timeMs: phase === "completed" ? 100 : 0,
      side: phase === "awaiting-start" ? ("before-actions" as const) : ("after-actions" as const),
    }),
    advancement: phase === "playing" ? ("advancing" as const) : ("suspended" as const),
    durationMs: 100,
    outstandingLearnerWait: null,
  } as const;
  if (phase === "held") {
    if (!hold) throw new Error("A held Presentation test snapshot requires hold detail.");
    return Object.freeze({ ...base, phase, hold: Object.freeze(hold) });
  }
  if (hold) throw new Error(`A ${phase} Presentation test snapshot cannot contain hold detail.`);
  return Object.freeze({ ...base, phase });
}

function emptyVisualProgram(
  surfaceId: SurfaceId,
  durationMs: number,
): CompiledSurfacePresentationVisualProgram {
  return Object.freeze({
    surfaceId,
    durationMs,
    targetById: new Map(),
    segments: Object.freeze([]),
  });
}

function createPendingNarrationAudio() {
  const audio = document.createElement("audio");
  const native = {
    currentTime: 0,
    duration: Number.NaN,
    ended: false,
    error: null as MediaError | null,
    paused: true,
  };
  Object.defineProperties(audio, {
    currentTime: {
      configurable: true,
      get: () => native.currentTime,
      set: (value: number) => {
        native.currentTime = value;
      },
    },
    duration: { configurable: true, get: () => native.duration },
    ended: { configurable: true, get: () => native.ended },
    error: { configurable: true, get: () => native.error },
    paused: { configurable: true, get: () => native.paused },
  });
  Object.defineProperty(audio, "load", { configurable: true, value: vi.fn() });
  const play = vi.fn(
    () =>
      new Promise<void>(() => {
        // Unexpected retries stay pending so the regression remains bounded.
      }),
  );
  Object.defineProperty(audio, "play", { configurable: true, value: play });
  Object.defineProperty(audio, "pause", {
    configurable: true,
    value: vi.fn(() => {
      native.paused = true;
    }),
  });

  return {
    audio,
    play,
    confirmMetadata(durationSeconds: number) {
      native.duration = durationSeconds;
      audio.dispatchEvent(new Event("loadedmetadata"));
    },
    fail(code: number) {
      native.error = {
        code,
        message: "",
        MEDIA_ERR_ABORTED: 1,
        MEDIA_ERR_NETWORK: 2,
        MEDIA_ERR_DECODE: 3,
        MEDIA_ERR_SRC_NOT_SUPPORTED: 4,
      };
      audio.dispatchEvent(new Event("error"));
    },
  };
}

function presentationWaitingSnapshot(
  surfaceId: SurfaceId,
  waitId: PresentationWaitId,
): PresentationPlaybackSnapshot {
  return Object.freeze({
    phase: "held",
    runNumber: 1,
    surfaceId,
    position: Object.freeze({ timeMs: 0, side: "before-actions" }),
    advancement: "suspended",
    durationMs: 100,
    hold: Object.freeze({ kind: "learner", waitId, status: "waiting" }),
    outstandingLearnerWait: Object.freeze({
      waitId,
      position: Object.freeze({ timeMs: 0, side: "before-actions" }),
    }),
  });
}

function createControllablePresentationSession(initialSnapshot: PresentationPlaybackSnapshot) {
  let snapshot = initialSnapshot;
  const listeners = new Set<() => void>();
  const capturedListeners: Array<() => void> = [];
  const play = vi.fn();
  const advance = vi.fn<PresentationPlaybackSession["advance"]>(() => Result.ok());
  const dispose = vi.fn();
  const session: PresentationPlaybackSession = {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      capturedListeners.push(listener);
      return () => listeners.delete(listener);
    },
    subscribeCueReports: () => () => undefined,
    play,
    pause: vi.fn(),
    resolveSeekPosition: vi.fn(() => Result.ok({ timeMs: 0, side: "before-actions" as const })),
    seek: vi.fn(),
    advance,
    restart: vi.fn(),
    stop: vi.fn(),
    dispose,
  };
  return {
    session,
    play,
    advance,
    dispose,
    capturedListeners,
    replaceSnapshot(nextSnapshot: PresentationPlaybackSnapshot) {
      snapshot = nextSnapshot;
    },
    setSnapshot(nextSnapshot: PresentationPlaybackSnapshot) {
      snapshot = nextSnapshot;
      for (const listener of [...listeners]) listener();
    },
    get listenerCount() {
      return listeners.size;
    },
  };
}

function surfaceExitEnvironment(): SurfaceExitEnvironment {
  const environment = surfaceExitTestProbe.environment;
  if (!environment) {
    throw new Error("Slideshow renderer did not receive the Surface Exit Environment.");
  }
  return environment;
}

function testComposition(
  input: CreateSlideshowSurfaceRuntimeCompositionInput,
  presentationSession?: PresentationPlaybackSession,
  learnerRuntime: SlideshowSurfaceRuntimeComposition["learnerRuntime"] = inactiveLearnerRuntime(),
): SlideshowSurfaceRuntimeComposition {
  const presentationControls = presentationSession
    ? presentationControlsFrom(presentationSession)
    : undefined;
  return Object.freeze({
    surfaceId: input.surfaceId,
    learnerRuntime,
    setExecutionEnabled: vi.fn(),
    ...(presentationSession && presentationControls
      ? {
          presentationControls,
          presentationSurfaceExitGuard: createPresentationWaitSurfaceExitGuard({
            surfaceId: input.surfaceId,
            session: presentationSession,
          }),
        }
      : {}),
    dispose() {
      presentationSession?.dispose();
    },
  });
}

function createCompositionLifecycleProbe(
  createPresentationSession: (
    surfaceId: SurfaceId,
  ) => PresentationPlaybackSession | undefined = () => undefined,
) {
  const events: string[] = [];
  let activeOwners = 0;
  let maximumActiveOwners = 0;
  let creations = 0;
  let disposals = 0;
  const learners: ReturnType<typeof createControllableLearnerRuntime>[] = [];
  const createComposition = (
    input: CreateSlideshowSurfaceRuntimeCompositionInput,
  ): SlideshowSurfaceRuntimeComposition => {
    const { surfaceId } = input;
    creations += 1;
    activeOwners += 1;
    maximumActiveOwners = Math.max(maximumActiveOwners, activeOwners);
    events.push(`create:${surfaceId}`);
    const presentationSession = createPresentationSession(surfaceId);
    const learner = createControllableLearnerRuntime("inactive");
    learners.push(learner);
    let disposed = false;
    return Object.freeze({
      surfaceId,
      learnerRuntime: learner.runtime,
      setExecutionEnabled: vi.fn(),
      ...(presentationSession
        ? {
            presentationControls: presentationControlsFrom(presentationSession),
            presentationSurfaceExitGuard: createPresentationWaitSurfaceExitGuard({
              surfaceId,
              session: presentationSession,
            }),
          }
        : {}),
      dispose() {
        if (disposed) return;
        disposed = true;
        presentationSession?.dispose();
        disposals += 1;
        activeOwners -= 1;
        events.push(`dispose:${surfaceId}`);
      },
    });
  };
  return {
    events,
    learners,
    createComposition,
    get activeOwners() {
      return activeOwners;
    },
    get maximumActiveOwners() {
      return maximumActiveOwners;
    },
    get creations() {
      return creations;
    },
    get disposals() {
      return disposals;
    },
  };
}

function presentationControlsFrom(session: PresentationPlaybackSession) {
  return Object.freeze({
    getSnapshot: () => session.getSnapshot(),
    getNarrationSnapshot: () => null,
    getTranscriptState: () => null,
    subscribe: (listener: () => void) => session.subscribe(listener),
    subscribeCueReports: (
      listener: Parameters<PresentationPlaybackSession["subscribeCueReports"]>[0],
    ) => session.subscribeCueReports(listener),
    play: async () => {
      session.play();
      return Result.ok();
    },
    pause: () => session.pause(),
    advance: async () => session.advance(),
    continueWithoutNarration: () => undefined,
    restart: async () => {
      session.restart();
      return Result.ok(
        Object.freeze({
          kind: "applied" as const,
          position: Object.freeze({ timeMs: 0, side: "before-actions" as const }),
          cueReports: Object.freeze([]),
        }),
      );
    },
    returnToOutstandingCheckpoint: async () =>
      Result.err(
        Object.freeze({
          reason: "no-outstanding-learner-wait" as const,
          surfaceId: fixtureNodeId(session.getSnapshot().surfaceId),
        }),
      ),
    stop: () => session.stop(),
  });
}

function inactiveLearnerRuntime(): SlideshowSurfaceRuntimeComposition["learnerRuntime"] {
  return createControllableLearnerRuntime("inactive").runtime;
}

function createControllableLearnerRuntime(
  initialStatus: PresentationGateObservationSnapshot["status"],
) {
  let snapshot: PresentationGateObservationSnapshot = Object.freeze({ status: initialStatus });
  const listeners = new Set<() => void>();
  const capturedListeners: Array<() => void> = [];
  const runtime: SlideshowSurfaceRuntimeComposition["learnerRuntime"] = Object.freeze({
    getGateObservationSnapshot: () => snapshot,
    subscribeGateObservation(listener: () => void) {
      listeners.add(listener);
      capturedListeners.push(listener);
      return () => listeners.delete(listener);
    },
    setExecutionEnabled: vi.fn(),
    subscribeReports: () => () => undefined,
    dispose() {},
    async waitUntilSatisfied() {
      throw new Error("This test runtime does not execute learner requirements");
    },
  });

  return {
    runtime,
    capturedListeners,
    replaceSnapshot(status: PresentationGateObservationSnapshot["status"]) {
      snapshot = Object.freeze({ status });
    },
    setSnapshot(status: PresentationGateObservationSnapshot["status"]) {
      snapshot = Object.freeze({ status });
      for (const listener of [...listeners]) listener();
    },
    get listenerCount() {
      return listeners.size;
    },
  };
}

function deferred<Value>() {
  let resolve!: (value: Value | PromiseLike<Value>) => void;
  const promise = new Promise<Value>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}
