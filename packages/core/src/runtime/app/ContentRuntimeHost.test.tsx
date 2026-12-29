// @vitest-environment happy-dom

import { slideshowResizeEntry } from "../foundation/testing/resize-observer-entry";
import { requirePresent } from "../foundation/testing/require-present";

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  EmbeddedNodeIdSchema,
  type EmbeddedNodeId,
  EmbeddedDataIdSchema,
  LearnerInteractionConfigurationV1Schema,
  type LearnerActivitySnapshot,
  ScaffoldDocumentContentSchema,
  type ScaffoldDocumentContent,
} from "@scaffold/contracts";
import { Result, type Result as ResultType } from "better-result";
import userEvent from "@testing-library/user-event";
import type { JSONContent } from "@tiptap/core";
import { Profiler, StrictMode, useCallback, useMemo, useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  createScaffoldApplication,
  defineScaffoldExtensionPack,
  type SurfaceCapability,
} from "@/composition/application/create-scaffold-application";
import { getScaffoldCapabilitiesForEditor } from "@/composition/extensions/scaffold-capabilities-storage";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createLayerWithContent } from "@/document/model/layers/layer-construction";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { emptyCalloutData } from "@/editor/blocks/presentation/callout/content";
import { SCAFFOLD_DOCUMENT_FORMAT_VERSION } from "@/schemas/course-document";
import { builtInSurfaceVariantRegistry } from "@/editor/surfaces/model/built-in-surface-variant-definitions";
import type { SurfaceAuthoringViewProps } from "../../editor/surfaces/shared/surface-view-props";
import type { SurfaceRuntimeViewProps } from "../../editor/surfaces/shared/surface-view-props";
import { SurfaceRuntimeFrame } from "@/editor/surfaces/runtime/views/SurfaceRuntimeFrame";
import type { ScaffoldColorMode } from "@/theme/state/color-mode";
import type { LearnerActivityPort } from "@/host/ports/learner-activity";
import type { LearningEventPort } from "@/host/ports/learning-events";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";
import {
  LEARNING_EVENT_ACTIVITY_TYPES,
  LEARNING_EVENT_EXTENSIONS,
  createLayoutSectionActivityId as createLearningEventLayoutSectionActivityId,
  createSurfaceActivityId as createLearningEventSurfaceActivityId,
} from "../learning-events/catalogue";

import {
  ContentRuntimeHost as PublicContentRuntimeHost,
  ContentRuntimeHostWithSurfaceExitPolicy,
  type AuthorPreviewRuntimeMount,
  type ContentRuntimeHostProps,
} from "./ContentRuntimeHost";
import type { LearnerInteractionPreviewReportsPort } from "@/learner-interaction/model";
import type { PresentationPreviewPlaybackPort } from "@/presentation/model";
import type { SlideshowSurfaceRuntimeProgramSource } from "@/composition/model/slideshow-surface-program";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import type { PreparedAuthorPreview } from "@/editor/shell/authoring/author-preview-preparation";
import {
  AuthorPreviewSessionController,
  type AuthorPreviewFailure,
} from "@/editor/shell/authoring/author-preview-session-controller";

const runtimeComposition = createCoreScaffoldRuntimeComposition();

function MountedAuthorPreviewSession({
  controller,
  onPlaybackPortChange,
  onReportsPortChange,
}: {
  readonly controller: AuthorPreviewSessionController;
  readonly onPlaybackPortChange?: (port: PresentationPreviewPlaybackPort | null) => void;
  readonly onReportsPortChange?: (port: LearnerInteractionPreviewReportsPort | null) => void;
}) {
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const active =
    snapshot.status === "preview" ||
    snapshot.status === "refreshing" ||
    snapshot.status === "refresh-failed"
      ? snapshot.active
      : null;
  const requestSurfaceChange = useCallback(
    (surfaceId: EmbeddedNodeId) => {
      void controller.showSurface(surfaceId);
    },
    [controller],
  );
  const runtimeGeneration = active?.runtimeGeneration ?? null;
  const connectPlayback = useCallback(
    (port: PresentationPreviewPlaybackPort | null) => {
      onPlaybackPortChange?.(port);
      if (runtimeGeneration !== null) {
        controller.connectPresentationPlayback(runtimeGeneration, port);
      }
    },
    [controller, onPlaybackPortChange, runtimeGeneration],
  );
  const connectReports = useCallback(
    (port: LearnerInteractionPreviewReportsPort | null) => {
      onReportsPortChange?.(port);
      if (runtimeGeneration !== null) {
        controller.connectLearnerInteractionReports(runtimeGeneration, port);
      }
    },
    [controller, onReportsPortChange, runtimeGeneration],
  );
  const learnerContent = active?.content.learnerContent ?? null;
  const publication = useMemo(
    () => (learnerContent ? ({ status: "supported", learnerContent } as const) : null),
    [learnerContent],
  );
  if (!active) return null;
  return (
    <ContentRuntimeHostWithSurfaceExitPolicy
      artifactId="artifact-real-author-preview"
      composition={runtimeComposition}
      publication={requirePresent(publication)}
      authorPreviewRuntimeMount={{
        initialSurfaceId: active.surfaceId,
        executionEnabled: snapshot.status === "preview",
        onSurfaceChangeRequest: requestSurfaceChange,
        ...(active.program ? { programSource: active.program } : {}),
        onPresentationPlaybackPortChange: connectPlayback,
        onLearnerInteractionReportsPortChange: connectReports,
      }}
      surfaceExitPolicy="observe-only"
    />
  );
}

type TestContentRuntimeHostProps = Omit<ContentRuntimeHostProps, "publication"> & {
  readonly initialContent: JSONContent | null;
};

const fixturePublications = new WeakMap<JSONContent, ContentRuntimeHostProps["publication"]>();

function ContentRuntimeHost({ initialContent, ...props }: TestContentRuntimeHostProps) {
  let publication: ContentRuntimeHostProps["publication"];
  if (initialContent) {
    const cached = fixturePublications.get(initialContent);
    if (cached) publication = cached;
    else {
      normalizeRuntimeFixtureIds(initialContent);
      publication = { status: "supported", learnerContent: initialContent };
      fixturePublications.set(initialContent, publication);
    }
  } else {
    publication = {
      status: "invalid",
      issues: [{ code: "missing_content", message: "Learner publication is missing.", path: [] }],
    };
  }
  return <PublicContentRuntimeHost {...props} publication={publication} />;
}

function normalizeRuntimeFixtureIds(content: JSONContent): void {
  const seen = new Set<string>();
  const stack = [content];
  while (stack.length > 0) {
    const node = requirePresent(stack.pop());
    if (node.type !== "doc" && node.type !== "text") {
      const existingId = node.attrs?.id;
      let id = EmbeddedNodeIdSchema.safeParse(existingId).success
        ? String(existingId)
        : runtimeFixtureId(String(existingId ?? node.type));
      if (seen.has(id)) id = createEmbeddedNodeId();
      node.attrs = { ...node.attrs, id };
      seen.add(id);
    }
    stack.push(...(node.content ?? []));
  }
}

function runtimeFixtureId(source: string): EmbeddedNodeId {
  let hash = 2166136261;
  for (const character of source) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  const prefix = source
    .replace(/[^A-Za-z0-9_-]/g, "_")
    .slice(0, 7)
    .padEnd(7, "_");
  const suffix = (hash >>> 0).toString(36).slice(-4).padStart(4, "0");
  return EmbeddedNodeIdSchema.parse(`${prefix}_${suffix}`);
}
const DEFAULT_RUNTIME_SURFACE_ID = EmbeddedNodeIdSchema.parse("surface00001");
const FIRST_SLIDESHOW_SURFACE_ID = EmbeddedNodeIdSchema.parse("surface00002");
const SECOND_SLIDESHOW_SURFACE_ID = EmbeddedNodeIdSchema.parse("surface00003");
const THIRD_SLIDESHOW_SURFACE_ID = EmbeddedNodeIdSchema.parse("surface00004");
const COURSE_SECTION_ID = EmbeddedNodeIdSchema.parse("section00001");
const SECOND_COURSE_SECTION_ID = EmbeddedNodeIdSchema.parse("section00002");
const LEARNER_TABS_ID = EmbeddedNodeIdSchema.parse("layout000001");
const LEARNER_OVERVIEW_ID = EmbeddedNodeIdSchema.parse("overview0001");
const LEARNER_PRACTICE_ID = EmbeddedNodeIdSchema.parse("practice0001");

const runtimeStoreFactories = vi.hoisted(() => ({
  assessment: vi.fn<typeof import("../assessment/assessment-store").createAssessmentStore>(),
  learnerActivity: vi.fn<typeof import("../learner-activity/store").createLearnerActivityStore>(),
}));

const runtimePlayerSelectionCalls = vi.hoisted(() => vi.fn());
const documentEstablishmentCalls = vi.hoisted(() => vi.fn());
const surfaceRuntimeLifecycle = vi.hoisted(() => ({
  created: vi.fn(),
  disposed: vi.fn(),
}));

vi.mock("@/document/model/establishment/establish-authoring-document", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/document/model/establishment/establish-authoring-document")
    >();
  return {
    ...actual,
    establishAuthoringDocument: (...args: Parameters<typeof actual.establishAuthoringDocument>) => {
      documentEstablishmentCalls(...args);
      return actual.establishAuthoringDocument(...args);
    },
  };
});

vi.mock("../players/player-selection", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../players/player-selection")>();
  return {
    ...actual,
    selectRuntimePlayer: (...args: Parameters<typeof actual.selectRuntimePlayer>) => {
      runtimePlayerSelectionCalls(...args);
      return actual.selectRuntimePlayer(...args);
    },
  };
});

vi.mock("../players/slideshow/slideshow-surface-runtime-composition", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../players/slideshow/slideshow-surface-runtime-composition")
    >();
  return {
    ...actual,
    createSlideshowSurfaceRuntimeComposition: (
      ...args: Parameters<typeof actual.createSlideshowSurfaceRuntimeComposition>
    ) => {
      const composition = actual.createSlideshowSurfaceRuntimeComposition(...args);
      const owner = {};
      let disposed = false;
      surfaceRuntimeLifecycle.created(args[0].program, owner);
      return Object.freeze({
        ...composition,
        dispose() {
          composition.dispose();
          if (disposed) return;
          disposed = true;
          surfaceRuntimeLifecycle.disposed(owner);
        },
      });
    },
  };
});

vi.mock("../assessment/assessment-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../assessment/assessment-store")>();
  runtimeStoreFactories.assessment.mockImplementation(actual.createAssessmentStore);
  return {
    ...actual,
    createAssessmentStore: runtimeStoreFactories.assessment,
  };
});

vi.mock("../learner-activity/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../learner-activity/store")>();
  runtimeStoreFactories.learnerActivity.mockImplementation(actual.createLearnerActivityStore);
  return {
    ...actual,
    createLearnerActivityStore: runtimeStoreFactories.learnerActivity,
  };
});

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
  runtimeStoreFactories.assessment.mockClear();
  runtimeStoreFactories.learnerActivity.mockClear();
  documentEstablishmentCalls.mockClear();
  runtimePlayerSelectionCalls.mockClear();
  surfaceRuntimeLifecycle.created.mockClear();
  surfaceRuntimeLifecycle.disposed.mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function createLearningEventPort(
  rootActivityId = "https://learning.example.test/artifacts/runtime",
): LearningEventPort & {
  accept: ReturnType<typeof vi.fn<LearningEventPort["accept"]>>;
} {
  return {
    rootActivityId,
    accept: vi.fn<LearningEventPort["accept"]>(async () => undefined),
  };
}

function learningEventVerbs(port: ReturnType<typeof createLearningEventPort>): string[] {
  return port.accept.mock.calls.map(([event]) => event.verb.display.en ?? "");
}

function runtimeDocumentWithBlock(block: JSONContent): JSONContent {
  const content = runtimeDocumentContent();
  const courseDocument = content.content?.[0];
  const surface = courseDocument?.content?.[0];

  if (!surface) {
    throw new Error("runtime test document is missing its first surface");
  }

  surface.content = [block];

  return content;
}

function runtimeDocumentWithLayout(kind: "tabs" | "paginated"): JSONContent {
  const layoutId = kind === "tabs" ? "layout-tabs" : "layout-pages";
  const sectionIds = kind === "tabs" ? ["tab-one", "tab-two"] : ["page-one", "page-two"];
  const labels = kind === "tabs" ? ["Overview", "Practice"] : ["First page", "Second page"];

  return runtimeDocumentWithBlock({
    type: "layout",
    attrs: {
      id: layoutId,
      variant: kind,
      ...(kind === "tabs" ? { options: { variant: "default", label: "Lesson sections" } } : {}),
    },
    content: sectionIds.map((id, index) => ({
      type: "section",
      attrs: {
        id,
        role: kind === "tabs" ? "tab-panel" : "page",
        options: { label: labels[index] },
      },
      content: [createLayerWithContent([{ type: "paragraph" }])],
    })),
  });
}

function runtimeAccordionLayout(layoutId: string, sectionPrefix: string): JSONContent {
  return {
    type: "layout",
    attrs: {
      id: layoutId,
      variant: "accordion",
      options: {
        variant: "default",
        label: "Topics",
        allowMultiple: true,
      },
    },
    content: [
      {
        type: "section",
        attrs: {
          id: `${sectionPrefix}-one`,
          role: "accordion-panel",
          options: { defaultOpen: true },
        },
        content: [
          {
            type: "accordion_section_title",
            content: [paragraph("Before class")],
          },
          {
            type: "accordion_section_panel",
            content: [createLayerWithContent([paragraph("Before class content")])],
          },
        ],
      },
      {
        type: "section",
        attrs: {
          id: `${sectionPrefix}-two`,
          role: "accordion-panel",
          options: { defaultOpen: false },
        },
        content: [
          {
            type: "accordion_section_title",
            content: [paragraph("After class")],
          },
          {
            type: "accordion_section_panel",
            content: [createLayerWithContent([paragraph("After class content")])],
          },
        ],
      },
    ],
  };
}

function runtimeDocumentWithAccordion(): JSONContent {
  return runtimeDocumentWithBlock(runtimeAccordionLayout("layout-accordion", "accordion"));
}

function runtimeResourceLinkBlock(): JSONContent {
  return {
    type: "resource_link",
    attrs: {
      id: "resource-link-runtime",
      data: {
        url: "https://example.com/private-resource?token=SECRET",
        kind: "article",
        showDescription: true,
      },
    },
    content: [
      {
        type: "resource_link_title",
        content: [paragraph("Private resource")],
      },
      {
        type: "resource_link_description",
        content: [paragraph("Resource description")],
      },
    ],
  };
}

function slideshowDocumentWithTabs(): JSONContent {
  const content = runtimeDocumentContent({
    mode: "slideshow",
    surfaceIds: [FIRST_SLIDESHOW_SURFACE_ID, SECOND_SLIDESHOW_SURFACE_ID],
  });
  const courseDocument = content.content?.[0];
  const definition = builtInSurfaceVariantRegistry.get("slide-content");
  if (!courseDocument || !definition) {
    throw new Error("runtime slideshow test document is missing its slide definition");
  }
  const courseSection = courseDocument.content?.find((node) => node.type === "courseSection");
  if (!courseSection) {
    throw new Error("runtime slideshow test document is missing its Course Section");
  }
  const firstSurface = definition.createSurface({ surfaceId: FIRST_SLIDESHOW_SURFACE_ID });
  const secondSurface = definition.createSurface({ surfaceId: SECOND_SLIDESHOW_SURFACE_ID });
  courseDocument.content = [courseSection, firstSurface, secondSurface];
  const firstRegion = firstSurface.content?.find((node) => node.type === "region");
  const secondRegion = secondSurface.content?.find((node) => node.type === "region");

  if (!firstRegion || !secondRegion) {
    throw new Error("runtime slideshow test document is missing its content regions");
  }

  firstRegion.content = [
    createLayerWithContent([
      {
        type: "layout",
        attrs: {
          id: "layout-slide-one",
          variant: "tabs",
          options: { variant: "default", label: "First slide sections" },
        },
        content: [
          {
            type: "section",
            attrs: { id: "tab-slide-one", role: "tab-panel", options: { label: "First tab" } },
            content: [createLayerWithContent([{ type: "paragraph" }])],
          },
        ],
      },
    ]),
  ];
  secondRegion.content = [
    createLayerWithContent([
      {
        type: "layout",
        attrs: {
          id: "layout-slide-two",
          variant: "tabs",
          options: { variant: "default", label: "Second slide sections" },
        },
        content: [
          {
            type: "section",
            attrs: { id: "tab-slide-two", role: "tab-panel", options: { label: "Second tab" } },
            content: [createLayerWithContent([{ type: "paragraph" }])],
          },
        ],
      },
    ]),
  ];

  return content;
}

function slideshowDocumentWithPortableLearnerRules(): JSONContent {
  const content = createScaffoldDocumentContent({
    mode: "slideshow",
    initialCourseSectionTitle: "Interactions",
    surfaceId: FIRST_SLIDESHOW_SURFACE_ID,
  });
  const courseDocument = content.content?.[0];
  const definition = builtInSurfaceVariantRegistry.get("slide-content");
  if (!courseDocument?.attrs || !courseDocument.content?.[0] || !definition) {
    throw new Error("runtime learner rule fixture is incomplete");
  }
  const firstSurface = definition.createSurface({ surfaceId: FIRST_SLIDESHOW_SURFACE_ID });
  const secondSurface = definition.createSurface({ surfaceId: SECOND_SLIDESHOW_SURFACE_ID });
  const firstRegion = firstSurface.content?.find((node) => node.type === "region");
  if (!firstRegion) throw new Error("runtime learner rule fixture has no content region");
  firstRegion.content = [
    createLayerWithContent([
      {
        type: "layout",
        attrs: {
          id: LEARNER_TABS_ID,
          variant: "tabs",
          options: { variant: "default", label: "Lesson sections" },
        },
        content: [
          {
            type: "section",
            attrs: {
              id: LEARNER_OVERVIEW_ID,
              role: "tab-panel",
              options: { label: "Overview" },
            },
            content: [createLayerWithContent([{ type: "paragraph" }])],
          },
          {
            type: "section",
            attrs: {
              id: LEARNER_PRACTICE_ID,
              role: "tab-panel",
              options: { label: "Practice" },
            },
            content: [createLayerWithContent([{ type: "paragraph" }])],
          },
        ],
      },
    ]),
  ];
  courseDocument.content = [courseDocument.content[0], firstSurface, secondSurface];
  courseDocument.attrs["learnerInteractions"] = {
    schemaVersion: 1,
    surfaces: [
      {
        surfaceId: FIRST_SLIDESHOW_SURFACE_ID,
        rules: [
          {
            id: "rule00000001",
            isEnabled: true,
            when: { targetId: LEARNER_PRACTICE_ID, type: "selected" },
            conditions: [],
            commands: [
              {
                kind: "target-command",
                command: { targetId: LEARNER_OVERVIEW_ID, type: "select" },
              },
            ],
          },
          {
            id: "rule00000002",
            isEnabled: true,
            when: { targetId: LEARNER_OVERVIEW_ID, type: "selected" },
            conditions: [],
            commands: [{ kind: "navigate-surface", surfaceId: SECOND_SLIDESHOW_SURFACE_ID }],
          },
          {
            id: "rule00000003",
            isEnabled: false,
            when: { targetId: LEARNER_PRACTICE_ID, type: "missing-event" },
            conditions: [],
            commands: [{ kind: "reveal-target", targetId: LEARNER_PRACTICE_ID }],
          },
        ],
      },
    ],
  };
  return content;
}

function slideshowDocumentWithPortableSelectionRule({
  ruleId,
  eventTargetId,
  selectedTargetId,
}: {
  readonly ruleId: string;
  readonly eventTargetId: EmbeddedNodeId;
  readonly selectedTargetId: EmbeddedNodeId;
}): JSONContent {
  const content = slideshowDocumentWithPortableLearnerRules();
  const courseDocument = content.content?.[0];
  if (!courseDocument?.attrs) {
    throw new Error("runtime learner replacement fixture is incomplete");
  }
  courseDocument.attrs["learnerInteractions"] = {
    schemaVersion: 1,
    surfaces: [
      {
        surfaceId: FIRST_SLIDESHOW_SURFACE_ID,
        rules: [
          {
            id: ruleId,
            isEnabled: true,
            when: { targetId: eventTargetId, type: "selected" },
            conditions: [],
            commands: [
              {
                kind: "target-command",
                command: { targetId: selectedTargetId, type: "select" },
              },
            ],
          },
        ],
      },
    ],
  };
  return content;
}

function slideshowDocumentWithAccordions(): JSONContent {
  const content = slideshowDocumentWithTabs();
  const surfaces = content.content?.[0]?.content?.filter((node) => node.type === "surface");
  const firstRegion = surfaces?.[0]?.content?.find((node) => node.type === "region");
  const secondRegion = surfaces?.[1]?.content?.find((node) => node.type === "region");

  if (!firstRegion || !secondRegion) {
    throw new Error("runtime accordion slideshow is missing its content regions");
  }

  firstRegion.content = [
    createLayerWithContent([runtimeAccordionLayout("layout-accordion-one", "accordion-slide-one")]),
  ];
  secondRegion.content = [
    createLayerWithContent([runtimeAccordionLayout("layout-accordion-two", "accordion-slide-two")]),
  ];

  return content;
}

function runtimeDocumentContent({
  mode = "page",
  surfaceIds = [DEFAULT_RUNTIME_SURFACE_ID],
}: {
  mode?: "page" | "slideshow" | "branching";
  surfaceIds?: Array<EmbeddedNodeId | null>;
} = {}): JSONContent {
  if (mode === "branching") {
    const pageDefinition = builtInSurfaceVariantRegistry.get("page-default");
    if (!pageDefinition) throw new Error("runtime page definition is missing");
    return {
      type: "doc",
      content: [
        {
          type: "courseDocument",
          attrs: {
            id: createEmbeddedNodeId(),
            schemaVersion: SCAFFOLD_DOCUMENT_FORMAT_VERSION,
            mode: "branching",
            surfaceSize: "fluid",
            overflowMode: "grow",
            theme: createDefaultPersistedCourseTheme(),
          },
          content: surfaceIds.map((id) => {
            if (id === null) {
              return { type: "surface", attrs: {}, content: [{ type: "paragraph" }] };
            }
            return pageDefinition.createSurface({ surfaceId: id });
          }),
        },
      ],
    };
  }

  const content =
    mode === "slideshow"
      ? createScaffoldDocumentContent({ mode, initialCourseSectionTitle: "Section" })
      : createScaffoldDocumentContent({ mode });
  const courseDocument = content.content?.[0];

  if (!courseDocument) {
    throw new Error("runtime test document is missing courseDocument");
  }

  courseDocument.attrs = { ...courseDocument.attrs, mode };
  const definition = builtInSurfaceVariantRegistry.get(
    mode === "slideshow" ? "slide-cover" : "page-default",
  );
  if (!definition) throw new Error("runtime test definition is missing");
  const surfaces = surfaceIds.map((id) => {
    if (id === null) {
      return { type: "surface", attrs: {}, content: [{ type: "paragraph" }] };
    }
    return definition.createSurface({ surfaceId: id });
  });
  if (mode === "slideshow") {
    const courseSection = courseDocument.content?.find((node) => node.type === "courseSection");
    if (!courseSection) {
      throw new Error("runtime slideshow test document is missing its Course Section");
    }
    courseDocument.content = [courseSection, ...surfaces];
  } else {
    courseDocument.content = surfaces;
  }

  return content;
}

function sectionedRuntimeSlideshowContent(): JSONContent {
  const content = runtimeDocumentContent({
    mode: "slideshow",
    surfaceIds: [
      FIRST_SLIDESHOW_SURFACE_ID,
      SECOND_SLIDESHOW_SURFACE_ID,
      THIRD_SLIDESHOW_SURFACE_ID,
    ],
  });
  const courseDocument = content.content?.[0];
  if (!courseDocument?.content) {
    throw new Error("sectioned runtime slideshow fixture is missing Course Document content");
  }
  const [firstSurface, secondSurface, thirdSurface] = courseDocument.content.filter(
    (node) => node.type === "surface",
  );
  courseDocument.content = [
    {
      type: "courseSection",
      attrs: { id: COURSE_SECTION_ID, title: "Introduction" },
    },
    requirePresent(firstSurface),
    requirePresent(secondSurface),
    {
      type: "courseSection",
      attrs: { id: SECOND_COURSE_SECTION_ID, title: "Practice" },
    },
    requirePresent(thirdSurface),
  ];
  return content;
}

function frameAttrs(widthPercent: number): JSONContent["attrs"] {
  return {
    align: "center",
    aspectRatio: null,
    widthMode: "percent",
    widthPercent,
  };
}

function paragraph(text: string): JSONContent {
  return { type: "paragraph", content: [{ type: "text", text }] };
}

function assessmentActions(): JSONContent {
  return {
    type: "assessment_actions_group",
    content: [{ type: "assessment_hints_group" }, { type: "assessment_summary_feedback" }],
  };
}

function selectableChoice(id: string, text: string): JSONContent {
  return {
    type: "selectable_choice",
    attrs: { id },
    content: [{ type: "selectable_choice_body", content: [paragraph(text)] }],
  };
}

function assessmentShellContent(response: JSONContent): JSONContent[] {
  return [
    { type: "assessment_title", content: [{ type: "paragraph" }] },
    { type: "assessment_instructions", content: [{ type: "paragraph" }] },
    { type: "assessment_prompt", content: [{ type: "paragraph" }] },
    response,
    assessmentActions(),
  ];
}

function runtimeMcqBlock(): JSONContent {
  return {
    type: "mcq",
    attrs: {
      id: "mcq000000001",
      assessment: {
        correctOptionId: "choice000002",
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
    content: assessmentShellContent({
      type: "assessment_choices_group",
      content: [selectableChoice("choice000001", "A"), selectableChoice("choice000002", "B")],
    }),
  };
}

function runtimeMatchingBlock(): JSONContent {
  const pair = (
    pairId: string,
    itemId: string,
    targetId: string,
    item: string,
    target: string,
  ): JSONContent => ({
    type: "matching_pair",
    attrs: { id: pairId },
    content: [
      { type: "matching_item", attrs: { id: itemId }, content: [paragraph(item)] },
      { type: "matching_target", attrs: { id: targetId }, content: [paragraph(target)] },
    ],
  });

  return {
    type: "matching",
    attrs: {
      id: "matching0001",
      assessment: {
        feedbackByItemId: {},
        summaryFeedback: null,
      },
      settings: {
        feedbackMode: "on_submit",
        isGraded: true,
        showAnswer: true,
        legend: "Match terms",
        points: 1,
        maxAttempts: null,
      },
    },
    content: assessmentShellContent({
      type: "matching_pairs_group",
      content: [
        pair("pair00000001", "item00000001", "target000001", "Term A", "Target A"),
        pair("pair00000002", "item00000002", "target000002", "Term B", "Target B"),
      ],
    }),
  };
}

function runtimeImageHotspotBlock(): JSONContent {
  return {
    type: "image_hotspot",
    attrs: {
      id: "hotspot00001",
      assessment: {
        gradingMode: "partial-credit",
        correctHotspotIds: ["hotspot00001"],
        feedbackByHotspotId: {},
        missFeedback: null,
        summaryFeedback: null,
      },
      settings: {
        feedbackMode: "on_submit",
        isGraded: true,
        showAnswer: true,
        legend: "Select the target region",
        points: 1,
        maxAttempts: null,
      },
    },
    content: assessmentShellContent({
      type: "image_hotspot_canvas",
      attrs: {
        data: {
          image: {
            mode: "external",
            src: "https://example.com/runtime-hotspot.png",
            alt: "Runtime hotspot",
          },
          hotspots: [{ id: "hotspot00001", centerX: 20, centerY: 20, radius: 8, label: "A" }],
          maxClicks: null,
          debug: false,
        },
      },
    }),
  };
}

function surfaceById(surfaceId: EmbeddedNodeId): HTMLElement {
  const surface = document.body.querySelector(`[data-node="surface"][data-id="${surfaceId}"]`);

  if (!(surface instanceof HTMLElement)) {
    throw new Error(`surface ${surfaceId} was not rendered`);
  }

  return surface;
}

function calloutBlock(widthPercent: number): JSONContent {
  return {
    type: "callout",
    attrs: {
      id: "callout00001",
      data: emptyCalloutData(),
      frame: frameAttrs(widthPercent),
    },
    content: [
      { type: "callout_title", content: [paragraph("Runtime callout")] },
      { type: "callout_prompt", content: [paragraph("Projected in runtime.")] },
    ],
  };
}

function privateRuntimeSurfaceCapability(id: string): SurfaceCapability {
  return {
    definition: {
      id,
      modes: ["slideshow"],
      title: "Private runtime Surface",
      description: "Private-pack Surface used to verify mounted runtime composition",
      structurePolicy: {
        fixedChildren: [{ type: "paragraph" }],
        allowRootInsertion: true,
      },
      createSurface: ({ surfaceId }) => ({
        type: "surface",
        attrs: { id: surfaceId, variant: id, settings: {} },
        content: [paragraph("Private runtime content")],
      }),
    },
    authoringView: { variantId: id, component: PrivateSurfaceAuthoringView },
    runtimeView: { variantId: id, component: PrivateSurfaceRuntimeView },
  };
}

function PrivateSurfaceAuthoringView(_props: SurfaceAuthoringViewProps) {
  return null;
}

function PrivateSurfaceRuntimeView(props: SurfaceRuntimeViewProps) {
  return (
    <SurfaceRuntimeFrame
      {...props}
      attributes={{ "data-private-runtime-surface": props.definition.id }}
    />
  );
}

describe("ContentRuntimeHost", () => {
  it("compiles portable learner rules after renderer readiness without a programmatic second turn", async () => {
    const user = userEvent.setup();

    render(
      <ContentRuntimeHost
        artifactId="artifact-portable-interactions"
        composition={runtimeComposition}
        initialContent={slideshowDocumentWithPortableLearnerRules()}
      />,
    );

    await user.click(await screen.findByRole("tab", { name: "Practice" }));

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
        "aria-selected",
        "true",
      ),
    );
    expect(screen.getByRole("status")).toHaveTextContent("1 of 2");
  });

  it("replaces and disposes locally compiled portable learner programs", async () => {
    const user = userEvent.setup();
    const initialContent = slideshowDocumentWithPortableSelectionRule({
      ruleId: "rule00000004",
      eventTargetId: LEARNER_PRACTICE_ID,
      selectedTargetId: LEARNER_OVERVIEW_ID,
    });
    const replacementContent = slideshowDocumentWithPortableSelectionRule({
      ruleId: "rule00000005",
      eventTargetId: LEARNER_OVERVIEW_ID,
      selectedTargetId: LEARNER_PRACTICE_ID,
    });
    const { rerender, unmount } = render(
      <ContentRuntimeHost
        artifactId="artifact-portable-interaction-replacement"
        composition={runtimeComposition}
        initialContent={initialContent}
      />,
    );

    await waitFor(() => expect(surfaceRuntimeLifecycle.created).toHaveBeenCalled());
    await user.click(await screen.findByRole("tab", { name: "Practice" }));
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
        "aria-selected",
        "true",
      ),
    );
    const outgoingOwner = surfaceRuntimeLifecycle.created.mock.lastCall?.[1];
    const creationCountBeforeReplacement = surfaceRuntimeLifecycle.created.mock.calls.length;

    rerender(
      <ContentRuntimeHost
        artifactId="artifact-portable-interaction-replacement"
        composition={runtimeComposition}
        initialContent={replacementContent}
      />,
    );

    await waitFor(() =>
      expect(surfaceRuntimeLifecycle.disposed).toHaveBeenCalledWith(outgoingOwner),
    );
    await waitFor(() =>
      expect(surfaceRuntimeLifecycle.created.mock.calls.length).toBeGreaterThan(
        creationCountBeforeReplacement,
      ),
    );

    await user.click(await screen.findByRole("tab", { name: "Practice" }));
    expect(screen.getByRole("tab", { name: "Practice" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "false");

    await user.click(screen.getByRole("tab", { name: "Overview" }));
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Practice" })).toHaveAttribute(
        "aria-selected",
        "true",
      ),
    );
    const replacementOwner = surfaceRuntimeLifecycle.created.mock.lastCall?.[1];

    unmount();

    expect(surfaceRuntimeLifecycle.disposed).toHaveBeenCalledWith(replacementOwner);
  });

  it("routes previous and next author navigation through the real Preview Session", async () => {
    const user = userEvent.setup();
    const content = presentationPreviewDocument();
    normalizeRuntimeFixtureIds(content);
    const programSource = requirePresent(
      presentationAuthorPreviewRuntimeMount(SECOND_SLIDESHOW_SURFACE_ID, [
        FIRST_SLIDESHOW_SURFACE_ID,
        SECOND_SLIDESHOW_SURFACE_ID,
      ]).programSource,
    );
    const services = {} as PreparedAuthorPreview["services"];
    const controller = new AuthorPreviewSessionController({
      prepare: async (_input, retainedServices) =>
        Result.ok({
          content: { learnerContent: content, assessmentGroups: [], assessmentTargets: [] },
          services: retainedServices ?? services,
          program: programSource,
        }),
    });
    await controller.enter(
      {
        revision: 1,
        artifact: {
          id: "artifact-real-author-preview",
          title: "Navigation",
          mode: "slideshow",
          content: ScaffoldDocumentContentSchema.parse(content),
        },
      },
      SECOND_SLIDESHOW_SURFACE_ID,
    );

    const { unmount } = render(<MountedAuthorPreviewSession controller={controller} />);

    await waitFor(() =>
      expect(controller.transport.getSnapshot()).toMatchObject({
        status: "ready",
        surfaceId: SECOND_SLIDESHOW_SURFACE_ID,
      }),
    );
    expect(controller.transport.getSnapshot()).toMatchObject({
      status: "ready",
      surfaceId: SECOND_SLIDESHOW_SURFACE_ID,
      phase: "awaiting-start",
      currentTimeMs: 0,
    });
    expect(surfaceById(SECOND_SLIDESHOW_SURFACE_ID)).toHaveAttribute(
      "data-runtime-surface-visible",
      "true",
    );

    expect(controller.transport.play(SECOND_SLIDESHOW_SURFACE_ID).isOk()).toBe(true);
    expect(controller.transport.getSnapshot()).toMatchObject({ phase: "playing" });
    const seek = await controller.transport.seek(SECOND_SLIDESHOW_SURFACE_ID, 500);
    expect(seek).toMatchObject({ value: { kind: "applied", timeMs: 500 } });
    expect(controller.transport.getSnapshot()).toMatchObject({
      phase: "paused",
      currentTimeMs: 500,
    });

    await user.click(screen.getByRole("button", { name: "Previous slide" }));
    await waitFor(() =>
      expect(controller.transport.getSnapshot()).toMatchObject({
        status: "ready",
        surfaceId: FIRST_SLIDESHOW_SURFACE_ID,
      }),
    );
    expect(controller.getSnapshot()).toMatchObject({
      status: "preview",
      active: { surfaceId: FIRST_SLIDESHOW_SURFACE_ID },
    });

    expect(controller.transport.play(FIRST_SLIDESHOW_SURFACE_ID).isOk()).toBe(true);
    await waitFor(
      () => expect(screen.getByRole("button", { name: "Next slide" })).not.toBeDisabled(),
      { timeout: 2_000 },
    );
    await user.click(screen.getByRole("button", { name: "Next slide" }));
    await waitFor(() =>
      expect(controller.transport.getSnapshot()).toMatchObject({
        status: "ready",
        surfaceId: SECOND_SLIDESHOW_SURFACE_ID,
      }),
    );
    expect(controller.getSnapshot()).toMatchObject({
      status: "preview",
      active: { surfaceId: SECOND_SLIDESHOW_SURFACE_ID },
    });

    unmount();
    controller.dispose();
  });

  it("gates the retained real runtime through pending and failed refresh, then recovers paused", async () => {
    const user = userEvent.setup();
    const content = slideshowDocumentWithPortableLearnerRules();
    normalizeRuntimeFixtureIds(content);
    const presentationSource = requirePresent(
      presentationAuthorPreviewRuntimeMount(FIRST_SLIDESHOW_SURFACE_ID, [
        FIRST_SLIDESHOW_SURFACE_ID,
        SECOND_SLIDESHOW_SURFACE_ID,
      ]).programSource,
    );
    const interactionSource = learnerInteractionPreviewProgramSource();
    const programSource: SlideshowSurfaceRuntimeProgramSource = (surfaceId) => {
      const presentation = presentationSource(surfaceId);
      const baseInteractions = interactionSource(surfaceId);
      let learnerInteractions: typeof baseInteractions;
      if (baseInteractions?.learnerInteractions) {
        const rulesByEvent = new Map(baseInteractions.learnerInteractions.rulesByEvent);
        rulesByEvent.set(JSON.stringify([LEARNER_TABS_ID, LEARNER_PRACTICE_ID, "selected"]), [
          {
            id: EmbeddedDataIdSchema.parse("rule00000001"),
            when: {
              ownerId: LEARNER_TABS_ID,
              targetId: LEARNER_PRACTICE_ID,
              type: "selected",
            },
            conditions: [],
            commands: [
              {
                kind: "navigate-surface",
                surfaceId: SECOND_SLIDESHOW_SURFACE_ID,
              },
            ],
          },
        ]);
        learnerInteractions = {
          learnerInteractions: { ...baseInteractions.learnerInteractions, rulesByEvent },
        };
      }
      if (!presentation && !learnerInteractions) return undefined;
      return { ...presentation, ...learnerInteractions };
    };
    const services = {} as PreparedAuthorPreview["services"];
    const pendingRefresh = deferred<ResultType<PreparedAuthorPreview, AuthorPreviewFailure>>();
    let preparationCall = 0;
    const controller = new AuthorPreviewSessionController({
      prepare: async (input, retainedServices) => {
        preparationCall += 1;
        if (preparationCall === 2) return pendingRefresh.promise;
        return Result.ok({
          content: {
            learnerContent: input.document,
            assessmentGroups: [],
            assessmentTargets: [],
          },
          services: retainedServices ?? services,
          program: programSource,
        });
      },
    });
    const documentSnapshot = (revision: number, document: ScaffoldDocumentContent) => ({
      revision,
      artifact: {
        id: "artifact-real-author-preview",
        title: "Refresh gate",
        mode: "slideshow" as const,
        content: document,
      },
    });
    await controller.enter(
      documentSnapshot(1, ScaffoldDocumentContentSchema.parse(content)),
      FIRST_SLIDESHOW_SURFACE_ID,
    );

    const retainedPlayback: { current: PresentationPreviewPlaybackPort | null } = { current: null };
    const staleRuntimeReports = vi.fn();
    let unsubscribeStaleReports: () => void = () => undefined;
    const { unmount } = render(
      <MountedAuthorPreviewSession
        controller={controller}
        onPlaybackPortChange={(port) => {
          retainedPlayback.current ??= port;
        }}
        onReportsPortChange={(port) => {
          if (!port || staleRuntimeReports.mock.calls.length > 0) return;
          unsubscribeStaleReports();
          unsubscribeStaleReports = port.subscribeReports(staleRuntimeReports);
        }}
      />,
    );

    await waitFor(() =>
      expect(controller.transport.getSnapshot()).toMatchObject({
        status: "ready",
        surfaceId: FIRST_SLIDESHOW_SURFACE_ID,
      }),
    );
    expect(retainedPlayback.current).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Play presentation" }));
    expect(requirePresent(retainedPlayback.current).getSnapshot()).toMatchObject({
      phase: "playing",
    });
    const initialRuntimeOwner = surfaceRuntimeLifecycle.created.mock.lastCall?.[1];
    const initialRuntimeCount = surfaceRuntimeLifecycle.created.mock.calls.length;

    const changedJson = structuredClone(content);
    const changedAttrs = requirePresent(changedJson.content?.[0]?.attrs);
    const changedConfiguration = LearnerInteractionConfigurationV1Schema.parse(
      changedAttrs["learnerInteractions"],
    );
    const firstRule = changedConfiguration.surfaces[0].rules[0];
    firstRule.isEnabled = false;
    changedAttrs["learnerInteractions"] = changedConfiguration;
    act(() => {
      controller.observeDocument({
        status: "valid",
        snapshot: documentSnapshot(2, ScaffoldDocumentContentSchema.parse(changedJson)),
      });
    });

    expect(controller.getSnapshot()).toMatchObject({ status: "refreshing" });
    expect(requirePresent(retainedPlayback.current).getSnapshot()).toMatchObject({
      phase: "paused",
    });
    const play = screen.getByRole("button", { name: "Play presentation" });
    expect(play).toBeDisabled();
    expect(requirePresent(retainedPlayback.current).play().isOk()).toBe(true);
    expect(requirePresent(retainedPlayback.current).getSnapshot()).toMatchObject({
      phase: "paused",
    });
    document.querySelectorAll<HTMLElement>("[inert]").forEach((element) => {
      element.removeAttribute("inert");
    });
    await user.click(screen.getByRole("tab", { name: "Overview" }));
    await user.click(screen.getByRole("tab", { name: "Practice" }));
    await Promise.resolve();
    expect(staleRuntimeReports).not.toHaveBeenCalled();
    expect(requirePresent(retainedPlayback.current).getSnapshot()).toMatchObject({
      phase: "paused",
    });

    act(() => {
      pendingRefresh.resolve(
        Result.err({ reason: "preview-runtime-unavailable", cause: "offline" }),
      );
    });
    await waitFor(() =>
      expect(controller.getSnapshot()).toMatchObject({ status: "refresh-failed" }),
    );
    expect(screen.getByRole("button", { name: "Play presentation" })).toBeDisabled();
    expect(requirePresent(retainedPlayback.current).play().isOk()).toBe(true);
    expect(requirePresent(retainedPlayback.current).getSnapshot()).toMatchObject({
      phase: "paused",
    });
    document.querySelectorAll<HTMLElement>("[inert]").forEach((element) => {
      element.removeAttribute("inert");
    });
    await user.click(screen.getByRole("tab", { name: "Overview" }));
    await user.click(screen.getByRole("tab", { name: "Practice" }));
    await Promise.resolve();
    expect(staleRuntimeReports).not.toHaveBeenCalled();
    expect(surfaceRuntimeLifecycle.disposed).not.toHaveBeenCalledWith(initialRuntimeOwner);

    const recoveredReports = vi.fn();
    controller.reports.subscribeReports(recoveredReports);
    act(() => {
      controller.observeDocument({
        status: "valid",
        snapshot: documentSnapshot(3, ScaffoldDocumentContentSchema.parse(content)),
      });
    });
    await waitFor(() =>
      expect(controller.transport.getSnapshot()).toMatchObject({
        status: "ready",
        surfaceId: FIRST_SLIDESHOW_SURFACE_ID,
        phase: "awaiting-start",
        currentTimeMs: 0,
      }),
    );
    expect(controller.getSnapshot()).toMatchObject({
      status: "preview",
      active: { surfaceId: FIRST_SLIDESHOW_SURFACE_ID, services },
    });
    expect(screen.getByRole("button", { name: "Play presentation" })).not.toBeDisabled();
    await waitFor(() =>
      expect(surfaceRuntimeLifecycle.disposed).toHaveBeenCalledWith(initialRuntimeOwner),
    );
    expect(surfaceRuntimeLifecycle.created).toHaveBeenCalledTimes(initialRuntimeCount + 1);
    expect(runtimeStoreFactories.assessment).toHaveBeenCalledTimes(1);
    expect(runtimeStoreFactories.learnerActivity).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("tab", { name: "Overview" }));
    await user.click(screen.getByRole("tab", { name: "Practice" }));
    await waitFor(() => expect(recoveredReports).toHaveBeenCalled());
    await waitFor(() =>
      expect(controller.transport.getSnapshot()).toMatchObject({
        status: "ready",
        surfaceId: SECOND_SLIDESHOW_SURFACE_ID,
      }),
    );
    expect(controller.getSnapshot()).toMatchObject({
      status: "preview",
      active: { surfaceId: SECOND_SLIDESHOW_SURFACE_ID },
    });

    unsubscribeStaleReports();
    unmount();
    controller.dispose();
  });

  it("resets only the current author-preview Surface while retaining the course attempt", async () => {
    const content = presentationPreviewDocument();
    normalizeRuntimeFixtureIds(content);
    const ports: PresentationPreviewPlaybackPort[] = [];
    const onPortChange = vi.fn((port: PresentationPreviewPlaybackPort | null) => {
      if (port) ports.push(port);
    });
    const initialMount = presentationAuthorPreviewRuntimeMount(FIRST_SLIDESHOW_SURFACE_ID, [
      FIRST_SLIDESHOW_SURFACE_ID,
      SECOND_SLIDESHOW_SURFACE_ID,
    ]);
    const { rerender } = render(
      <ContentRuntimeHostWithSurfaceExitPolicy
        artifactId="artifact-preview-refresh"
        composition={runtimeComposition}
        publication={{ status: "supported", learnerContent: content }}
        authorPreviewRuntimeMount={{
          ...initialMount,
          onPresentationPlaybackPortChange: onPortChange,
        }}
        surfaceExitPolicy="observe-only"
      />,
    );

    await waitFor(() => expect(ports).toHaveLength(1));
    expect(runtimeStoreFactories.assessment).toHaveBeenCalledTimes(1);
    expect(runtimeStoreFactories.learnerActivity).toHaveBeenCalledTimes(1);
    const initialRuntimeOwner = surfaceRuntimeLifecycle.created.mock.lastCall?.[1];
    const initialRuntimeCount = surfaceRuntimeLifecycle.created.mock.calls.length;
    expect(requirePresent(ports[0]).play().isOk()).toBe(true);
    const replacementMount = presentationAuthorPreviewRuntimeMount(FIRST_SLIDESHOW_SURFACE_ID, [
      FIRST_SLIDESHOW_SURFACE_ID,
      SECOND_SLIDESHOW_SURFACE_ID,
    ]);
    rerender(
      <ContentRuntimeHostWithSurfaceExitPolicy
        artifactId="artifact-preview-refresh"
        composition={runtimeComposition}
        publication={{ status: "supported", learnerContent: content }}
        authorPreviewRuntimeMount={{
          ...replacementMount,
          onPresentationPlaybackPortChange: onPortChange,
        }}
        surfaceExitPolicy="observe-only"
      />,
    );

    await waitFor(() => expect(ports).toHaveLength(2));
    await waitFor(() =>
      expect(surfaceRuntimeLifecycle.disposed).toHaveBeenCalledWith(initialRuntimeOwner),
    );
    expect(surfaceRuntimeLifecycle.created).toHaveBeenCalledTimes(initialRuntimeCount + 1);
    expect(runtimeStoreFactories.assessment).toHaveBeenCalledTimes(1);
    expect(runtimeStoreFactories.learnerActivity).toHaveBeenCalledTimes(1);
    expect(ports[1]).not.toBe(ports[0]);
    expect(requirePresent(ports[1]).getSnapshot()).toMatchObject({
      phase: "awaiting-start",
      currentTimeMs: 0,
      surfaceId: FIRST_SLIDESHOW_SURFACE_ID,
    });
  });

  it("connects real learner turn reports without a Presentation transport", async () => {
    const user = userEvent.setup();
    const content = slideshowDocumentWithPortableLearnerRules();
    normalizeRuntimeFixtureIds(content);
    const reportsPort: { current: LearnerInteractionPreviewReportsPort | null } = { current: null };
    const onReportsPortChange = vi.fn((port: LearnerInteractionPreviewReportsPort | null) => {
      reportsPort.current = port;
    });
    const onPresentationPortChange = vi.fn();
    const { unmount } = render(
      <ContentRuntimeHostWithSurfaceExitPolicy
        artifactId="artifact-interaction-preview"
        authorPreviewRuntimeMount={{
          initialSurfaceId: FIRST_SLIDESHOW_SURFACE_ID,
          executionEnabled: true,
          onSurfaceChangeRequest: vi.fn(),
          programSource: learnerInteractionPreviewProgramSource(),
          onLearnerInteractionReportsPortChange: onReportsPortChange,
          onPresentationPlaybackPortChange: onPresentationPortChange,
        }}
        composition={runtimeComposition}
        publication={{ status: "supported", learnerContent: content }}
        surfaceExitPolicy="observe-only"
      />,
    );

    await waitFor(() => expect(reportsPort.current).not.toBeNull());
    const reportListener = vi.fn();
    requirePresent(reportsPort.current).subscribeReports(reportListener);
    await user.click(screen.getByRole("tab", { name: "Practice" }));

    await waitFor(() => expect(reportListener).toHaveBeenCalledOnce());
    expect(reportListener.mock.calls[0]?.[0]).toMatchObject({
      event: { targetId: LEARNER_PRACTICE_ID, type: "selected" },
      ruleEvaluations: [{ kind: "matched", ruleId: "rule00000001" }],
      commandExecutions: [
        {
          address: { ruleId: "rule00000001", commandIndex: 0 },
          outcome: { kind: "succeeded" },
        },
      ],
    });
    expect(onPresentationPortChange).not.toHaveBeenCalled();

    unmount();
    expect(onReportsPortChange).toHaveBeenLastCalledWith(null);
  });
  it("renders a private Surface with its supplied runtime composition", async () => {
    const capability = privateRuntimeSurfaceCapability("private-runtime-surface");
    const application = createScaffoldApplication({
      packs: [
        defineScaffoldExtensionPack({
          id: "private-runtime-surface-pack",
          surfaces: [capability],
        }),
      ],
    });
    const content = runtimeDocumentContent({ mode: "slideshow" });
    requirePresent(content.content?.[0]).content = [
      { type: "courseSection", attrs: { id: COURSE_SECTION_ID, title: "Private content" } },
      capability.definition.createSurface({ surfaceId: createEmbeddedNodeId() }),
    ];
    const onEditorReady = vi.fn();
    render(
      <ContentRuntimeHost
        artifactId="private-runtime-artifact"
        composition={application.runtime}
        initialContent={content}
        onEditorReady={onEditorReady}
      />,
    );

    await waitFor(() => expect(onEditorReady).toHaveBeenCalledTimes(1));
    expect(
      document.body.querySelector(`[data-private-runtime-surface="${capability.definition.id}"]`),
    ).not.toBeNull();
    expect(getScaffoldCapabilitiesForEditor(requirePresent(onEditorReady.mock.calls[0])[0])).toBe(
      application.runtime.capabilities,
    );
    expect(screen.getByTestId("slideshow-player")).toBeInTheDocument();
    expect(
      document.body.querySelector(`[data-private-runtime-surface="${capability.definition.id}"]`),
    ).not.toBeNull();
  });

  it("renders page content through the runtime renderer surface", async () => {
    const onEditorReady = vi.fn();

    render(
      <ContentRuntimeHost
        composition={runtimeComposition}
        artifactId="artifact-1"
        initialContent={runtimeDocumentContent()}
        onEditorReady={onEditorReady}
      />,
    );

    await waitFor(() => expect(onEditorReady).toHaveBeenCalledTimes(1));

    expect(screen.getByTestId("scaffold-runtime-host")).toBeInTheDocument();
    expect(screen.getByTestId("page-player")).toBeInTheDocument();
    expect(screen.getByTestId("course-document-runtime-renderer")).toBeInTheDocument();
    expect(screen.queryByTestId("course-document-editor")).toBeNull();
    expect(screen.getByRole("region", { name: "Course content" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Page canvas" })).toBeNull();

    const editableSurface = document.body.querySelector(".ProseMirror");
    expect(editableSurface?.getAttribute("contenteditable")).toBe("false");
  });

  it("mounts independent assessment and learner activity stores for valid content", () => {
    render(
      <ContentRuntimeHost
        composition={runtimeComposition}
        artifactId="artifact-1"
        initialContent={runtimeDocumentContent()}
      />,
    );

    expect(screen.getByTestId("scaffold-runtime-host")).toBeInTheDocument();
    expect(screen.getByTestId("page-player")).toBeInTheDocument();
    expect(runtimeStoreFactories.assessment).toHaveBeenCalledTimes(1);
    expect(runtimeStoreFactories.learnerActivity).toHaveBeenCalledTimes(1);
  });

  it("injects one recording-unavailable session accessor into both authoritative stores", () => {
    render(
      <ContentRuntimeHost
        composition={runtimeComposition}
        artifactId="artifact-1"
        initialContent={runtimeDocumentContent()}
      />,
    );

    const assessmentOptions = requirePresent(runtimeStoreFactories.assessment.mock.calls[0]?.[0]);
    const learnerActivityOptions = requirePresent(
      runtimeStoreFactories.learnerActivity.mock.calls[0]?.[0],
    );

    expect(assessmentOptions.getLearningEventSession).toEqual(expect.any(Function));
    expect(learnerActivityOptions.getLearningEventSession).toEqual(expect.any(Function));
    expect(assessmentOptions.getLearningEventSession?.()).toBeNull();
    expect(learnerActivityOptions.getLearningEventSession?.()).toBeNull();
  });

  it("initializes Learning Events only when valid content has a ready renderer", async () => {
    const port = createLearningEventPort();
    const onEditorReady = vi.fn();

    render(
      <ScaffoldServicesProvider ports={{ learningEvents: port }}>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-1"
          courseTitle="Course One"
          initialContent={runtimeDocumentContent()}
          onEditorReady={onEditorReady}
        />
      </ScaffoldServicesProvider>,
    );

    await waitFor(() => expect(onEditorReady).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(port.accept).toHaveBeenCalledTimes(2));

    expect(port.accept.mock.calls[0]?.[0]).toMatchObject({
      verb: { display: { en: "initialized" } },
      object: {
        id: port.rootActivityId,
        definition: { name: { en: "Course One" } },
      },
    });
    expect(port.accept.mock.calls[1]?.[0]).toMatchObject({
      verb: { display: { en: "experienced" } },
      object: {
        id: createLearningEventSurfaceActivityId(port.rootActivityId, DEFAULT_RUNTIME_SURFACE_ID),
        definition: {
          type: LEARNING_EVENT_ACTIVITY_TYPES.surface,
          extensions: {
            [LEARNING_EVENT_EXTENSIONS.surfaceKind]: "page",
            [LEARNING_EVENT_EXTENSIONS.surfacePosition]: 1,
            [LEARNING_EVENT_EXTENSIONS.surfaceCount]: 1,
          },
        },
      },
    });
  });

  it("starts one general Learning Event session without dual emission", async () => {
    const port = createLearningEventPort();

    render(
      <ScaffoldServicesProvider ports={{ learningEvents: port }}>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-general-events"
          courseTitle="General Events"
          initialContent={runtimeDocumentContent()}
        />
      </ScaffoldServicesProvider>,
    );

    await waitFor(() => expect(learningEventVerbs(port)).toEqual(["initialized", "experienced"]));
    expect(
      port.accept.mock.calls.filter(([event]) => event.verb.display.en === "initialized"),
    ).toHaveLength(1);
  });

  it("reports surface and layout experiences through the Learning Event session", async () => {
    const port = createLearningEventPort();

    render(
      <ScaffoldServicesProvider ports={{ learningEvents: port }}>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-reporter-only"
          initialContent={runtimeDocumentWithLayout("tabs")}
        />
      </ScaffoldServicesProvider>,
    );

    await waitFor(() =>
      expect(learningEventVerbs(port)).toEqual(["initialized", "experienced", "experienced"]),
    );
  });

  it("records every active slideshow surface transition as experienced", async () => {
    const user = userEvent.setup();
    const port = createLearningEventPort();

    render(
      <ScaffoldServicesProvider ports={{ learningEvents: port }}>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-slideshow"
          initialContent={runtimeDocumentContent({
            mode: "slideshow",
            surfaceIds: [FIRST_SLIDESHOW_SURFACE_ID, SECOND_SLIDESHOW_SURFACE_ID],
          })}
        />
      </ScaffoldServicesProvider>,
    );

    await waitFor(() => expect(learningEventVerbs(port)).toEqual(["initialized", "experienced"]));
    await user.click(screen.getByRole("button", { name: "Next slide" }));
    await waitFor(() =>
      expect(learningEventVerbs(port)).toEqual(["initialized", "experienced", "experienced"]),
    );
    await user.click(screen.getByRole("button", { name: "Previous slide" }));
    await waitFor(() =>
      expect(learningEventVerbs(port)).toEqual([
        "initialized",
        "experienced",
        "experienced",
        "experienced",
      ]),
    );

    expect(
      port.accept.mock.calls.slice(1).map(([event]) => ({
        id: event.object.id,
        extensions: event.object.definition?.extensions,
      })),
    ).toStrictEqual([
      {
        id: createLearningEventSurfaceActivityId(port.rootActivityId, FIRST_SLIDESHOW_SURFACE_ID),
        extensions: {
          [LEARNING_EVENT_EXTENSIONS.surfaceKind]: "slide",
          [LEARNING_EVENT_EXTENSIONS.surfacePosition]: 1,
          [LEARNING_EVENT_EXTENSIONS.surfaceCount]: 2,
        },
      },
      {
        id: createLearningEventSurfaceActivityId(port.rootActivityId, SECOND_SLIDESHOW_SURFACE_ID),
        extensions: {
          [LEARNING_EVENT_EXTENSIONS.surfaceKind]: "slide",
          [LEARNING_EVENT_EXTENSIONS.surfacePosition]: 2,
          [LEARNING_EVENT_EXTENSIONS.surfaceCount]: 2,
        },
      },
      {
        id: createLearningEventSurfaceActivityId(port.rootActivityId, FIRST_SLIDESHOW_SURFACE_ID),
        extensions: {
          [LEARNING_EVENT_EXTENSIONS.surfaceKind]: "slide",
          [LEARNING_EVENT_EXTENSIONS.surfacePosition]: 1,
          [LEARNING_EVENT_EXTENSIONS.surfaceCount]: 2,
        },
      },
    ]);
  });

  it("records only active Surface experiences across Course Section navigation", async () => {
    const user = userEvent.setup();
    const port = createLearningEventPort();

    render(
      <ScaffoldServicesProvider ports={{ learningEvents: port }}>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-slideshow"
          initialContent={sectionedRuntimeSlideshowContent()}
        />
      </ScaffoldServicesProvider>,
    );

    await waitFor(() => expect(learningEventVerbs(port)).toEqual(["initialized", "experienced"]));
    await user.click(screen.getByRole("button", { name: "Introduction, Course Section 1 of 2" }));
    await user.click(
      screen.getByRole("menuitemradio", { name: "Practice, Course Section 2 of 2" }),
    );
    await user.click(screen.getByRole("button", { name: "Previous slide" }));
    await user.click(screen.getByRole("button", { name: "Next slide" }));
    await user.click(screen.getByRole("button", { name: "Practice, Course Section 2 of 2" }));
    await user.click(
      screen.getByRole("menuitemradio", { name: "Introduction, Course Section 1 of 2" }),
    );

    await waitFor(() =>
      expect(learningEventVerbs(port)).toEqual([
        "initialized",
        "experienced",
        "experienced",
        "experienced",
        "experienced",
        "experienced",
      ]),
    );
    expect(
      port.accept.mock.calls.slice(1).map(([event]) => ({
        id: event.object.id,
        extensions: event.object.definition?.extensions,
      })),
    ).toStrictEqual(
      [
        FIRST_SLIDESHOW_SURFACE_ID,
        THIRD_SLIDESHOW_SURFACE_ID,
        SECOND_SLIDESHOW_SURFACE_ID,
        THIRD_SLIDESHOW_SURFACE_ID,
        FIRST_SLIDESHOW_SURFACE_ID,
      ].map((surfaceId) => {
        const surfacePosition = [
          FIRST_SLIDESHOW_SURFACE_ID,
          SECOND_SLIDESHOW_SURFACE_ID,
          THIRD_SLIDESHOW_SURFACE_ID,
        ].indexOf(surfaceId);
        return {
          id: createLearningEventSurfaceActivityId(port.rootActivityId, surfaceId),
          extensions: {
            [LEARNING_EVENT_EXTENSIONS.surfaceKind]: "slide",
            [LEARNING_EVENT_EXTENSIONS.surfacePosition]: surfacePosition + 1,
            [LEARNING_EVENT_EXTENSIONS.surfaceCount]: 3,
          },
        };
      }),
    );
  });

  it("records initial and changed active tab sections as experienced", async () => {
    const user = userEvent.setup();
    const port = createLearningEventPort();

    render(
      <ScaffoldServicesProvider ports={{ learningEvents: port }}>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-tabs"
          initialContent={runtimeDocumentWithLayout("tabs")}
        />
      </ScaffoldServicesProvider>,
    );

    const layoutSectionEvents = () =>
      port.accept.mock.calls
        .map(([event]) => event)
        .filter(
          (event) => event.object.definition?.type === LEARNING_EVENT_ACTIVITY_TYPES.layoutSection,
        );

    await waitFor(() => expect(layoutSectionEvents()).toHaveLength(1));
    await user.click(screen.getByRole("tab", { name: "Overview" }));
    expect(layoutSectionEvents()).toHaveLength(1);
    await user.click(screen.getByRole("tab", { name: "Practice" }));
    await waitFor(() => expect(layoutSectionEvents()).toHaveLength(2));
    await user.click(screen.getByRole("tab", { name: "Overview" }));
    await waitFor(() => expect(layoutSectionEvents()).toHaveLength(3));

    expect(
      layoutSectionEvents().map((event) => ({
        id: event.object.id,
        extensions: event.object.definition?.extensions,
      })),
    ).toStrictEqual([
      {
        id: createLearningEventLayoutSectionActivityId(
          port.rootActivityId,
          runtimeFixtureId("layout-tabs"),
          runtimeFixtureId("tab-one"),
        ),
        extensions: {
          [LEARNING_EVENT_EXTENSIONS.layoutKind]: "tabs",
          [LEARNING_EVENT_EXTENSIONS.layoutSectionPosition]: 1,
          [LEARNING_EVENT_EXTENSIONS.layoutSectionCount]: 2,
        },
      },
      {
        id: createLearningEventLayoutSectionActivityId(
          port.rootActivityId,
          runtimeFixtureId("layout-tabs"),
          runtimeFixtureId("tab-two"),
        ),
        extensions: {
          [LEARNING_EVENT_EXTENSIONS.layoutKind]: "tabs",
          [LEARNING_EVENT_EXTENSIONS.layoutSectionPosition]: 2,
          [LEARNING_EVENT_EXTENSIONS.layoutSectionCount]: 2,
        },
      },
      {
        id: createLearningEventLayoutSectionActivityId(
          port.rootActivityId,
          runtimeFixtureId("layout-tabs"),
          runtimeFixtureId("tab-one"),
        ),
        extensions: {
          [LEARNING_EVENT_EXTENSIONS.layoutKind]: "tabs",
          [LEARNING_EVENT_EXTENSIONS.layoutSectionPosition]: 1,
          [LEARNING_EVENT_EXTENSIONS.layoutSectionCount]: 2,
        },
      },
    ]);
  });

  it("records initial and changed active paginated sections as experienced", async () => {
    const user = userEvent.setup();
    const port = createLearningEventPort();

    render(
      <ScaffoldServicesProvider ports={{ learningEvents: port }}>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-pages"
          initialContent={runtimeDocumentWithLayout("paginated")}
        />
      </ScaffoldServicesProvider>,
    );

    const layoutSectionEvents = () =>
      port.accept.mock.calls
        .map(([event]) => event)
        .filter(
          (event) => event.object.definition?.type === LEARNING_EVENT_ACTIVITY_TYPES.layoutSection,
        );

    await waitFor(() => expect(layoutSectionEvents()).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(layoutSectionEvents()).toHaveLength(2));
    await user.click(screen.getByRole("button", { name: "Previous page" }));
    await waitFor(() => expect(layoutSectionEvents()).toHaveLength(3));

    expect(
      layoutSectionEvents().map((event) => ({
        id: event.object.id,
        extensions: event.object.definition?.extensions,
      })),
    ).toStrictEqual([
      {
        id: createLearningEventLayoutSectionActivityId(
          port.rootActivityId,
          "layout-pages",
          runtimeFixtureId("page-one"),
        ),
        extensions: {
          [LEARNING_EVENT_EXTENSIONS.layoutKind]: "paginated",
          [LEARNING_EVENT_EXTENSIONS.layoutSectionPosition]: 1,
          [LEARNING_EVENT_EXTENSIONS.layoutSectionCount]: 2,
        },
      },
      {
        id: createLearningEventLayoutSectionActivityId(
          port.rootActivityId,
          "layout-pages",
          runtimeFixtureId("page-two"),
        ),
        extensions: {
          [LEARNING_EVENT_EXTENSIONS.layoutKind]: "paginated",
          [LEARNING_EVENT_EXTENSIONS.layoutSectionPosition]: 2,
          [LEARNING_EVENT_EXTENSIONS.layoutSectionCount]: 2,
        },
      },
      {
        id: createLearningEventLayoutSectionActivityId(
          port.rootActivityId,
          "layout-pages",
          runtimeFixtureId("page-one"),
        ),
        extensions: {
          [LEARNING_EVENT_EXTENSIONS.layoutKind]: "paginated",
          [LEARNING_EVENT_EXTENSIONS.layoutSectionPosition]: 1,
          [LEARNING_EVENT_EXTENSIONS.layoutSectionCount]: 2,
        },
      },
    ]);
  });

  it("records layout sections only when their slideshow surface is presented", async () => {
    const user = userEvent.setup();
    const port = createLearningEventPort();

    render(
      <ScaffoldServicesProvider ports={{ learningEvents: port }}>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-slide-tabs"
          initialContent={slideshowDocumentWithTabs()}
        />
      </ScaffoldServicesProvider>,
    );

    const layoutSectionIds = () =>
      port.accept.mock.calls
        .map(([event]) => event)
        .filter(
          (event) => event.object.definition?.type === LEARNING_EVENT_ACTIVITY_TYPES.layoutSection,
        )
        .map((event) => event.object.id);

    await waitFor(() =>
      expect(layoutSectionIds()).toStrictEqual([
        createLearningEventLayoutSectionActivityId(
          port.rootActivityId,
          runtimeFixtureId("layout-slide-one"),
          runtimeFixtureId("tab-slide-one"),
        ),
      ]),
    );

    await user.click(screen.getByRole("button", { name: "Next slide" }));

    await waitFor(() =>
      expect(layoutSectionIds()).toStrictEqual([
        createLearningEventLayoutSectionActivityId(
          port.rootActivityId,
          runtimeFixtureId("layout-slide-one"),
          runtimeFixtureId("tab-slide-one"),
        ),
        createLearningEventLayoutSectionActivityId(
          port.rootActivityId,
          runtimeFixtureId("layout-slide-two"),
          runtimeFixtureId("tab-slide-two"),
        ),
      ]),
    );

    await user.click(screen.getByRole("button", { name: "Previous slide" }));

    await waitFor(() =>
      expect(layoutSectionIds()).toStrictEqual([
        createLearningEventLayoutSectionActivityId(
          port.rootActivityId,
          runtimeFixtureId("layout-slide-one"),
          runtimeFixtureId("tab-slide-one"),
        ),
        createLearningEventLayoutSectionActivityId(
          port.rootActivityId,
          runtimeFixtureId("layout-slide-two"),
          runtimeFixtureId("tab-slide-two"),
        ),
        createLearningEventLayoutSectionActivityId(
          port.rootActivityId,
          runtimeFixtureId("layout-slide-one"),
          runtimeFixtureId("tab-slide-one"),
        ),
      ]),
    );
  });

  it("records accordion sections when they open and not when they close", async () => {
    const user = userEvent.setup();
    const port = createLearningEventPort();

    render(
      <ScaffoldServicesProvider ports={{ learningEvents: port }}>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-accordion"
          initialContent={runtimeDocumentWithAccordion()}
        />
      </ScaffoldServicesProvider>,
    );

    const layoutSectionEvents = () =>
      port.accept.mock.calls
        .map(([event]) => event)
        .filter(
          (event) => event.object.definition?.type === LEARNING_EVENT_ACTIVITY_TYPES.layoutSection,
        );

    await waitFor(() => expect(layoutSectionEvents()).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "After class" }));
    await waitFor(() => expect(layoutSectionEvents()).toHaveLength(2));
    await user.click(screen.getByRole("button", { name: "Before class" }));
    expect(layoutSectionEvents()).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Before class" }));
    await waitFor(() => expect(layoutSectionEvents()).toHaveLength(3));

    expect(
      layoutSectionEvents().map((event) => ({
        id: event.object.id,
        extensions: event.object.definition?.extensions,
      })),
    ).toStrictEqual([
      {
        id: createLearningEventLayoutSectionActivityId(
          port.rootActivityId,
          runtimeFixtureId("layout-accordion"),
          runtimeFixtureId("accordion-one"),
        ),
        extensions: {
          [LEARNING_EVENT_EXTENSIONS.layoutKind]: "accordion",
          [LEARNING_EVENT_EXTENSIONS.layoutSectionPosition]: 1,
          [LEARNING_EVENT_EXTENSIONS.layoutSectionCount]: 2,
        },
      },
      {
        id: createLearningEventLayoutSectionActivityId(
          port.rootActivityId,
          runtimeFixtureId("layout-accordion"),
          runtimeFixtureId("accordion-two"),
        ),
        extensions: {
          [LEARNING_EVENT_EXTENSIONS.layoutKind]: "accordion",
          [LEARNING_EVENT_EXTENSIONS.layoutSectionPosition]: 2,
          [LEARNING_EVENT_EXTENSIONS.layoutSectionCount]: 2,
        },
      },
      {
        id: createLearningEventLayoutSectionActivityId(
          port.rootActivityId,
          runtimeFixtureId("layout-accordion"),
          runtimeFixtureId("accordion-one"),
        ),
        extensions: {
          [LEARNING_EVENT_EXTENSIONS.layoutKind]: "accordion",
          [LEARNING_EVENT_EXTENSIONS.layoutSectionPosition]: 1,
          [LEARNING_EVENT_EXTENSIONS.layoutSectionCount]: 2,
        },
      },
    ]);
  });

  it("records open accordion sections only on the presented slideshow surface", async () => {
    const user = userEvent.setup();
    const port = createLearningEventPort();

    render(
      <ScaffoldServicesProvider ports={{ learningEvents: port }}>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-slide-accordions"
          initialContent={slideshowDocumentWithAccordions()}
        />
      </ScaffoldServicesProvider>,
    );

    const layoutSectionIds = () =>
      port.accept.mock.calls
        .map(([event]) => event)
        .filter(
          (event) => event.object.definition?.type === LEARNING_EVENT_ACTIVITY_TYPES.layoutSection,
        )
        .map((event) => event.object.id);

    await waitFor(() =>
      expect(layoutSectionIds()).toStrictEqual([
        createLearningEventLayoutSectionActivityId(
          port.rootActivityId,
          runtimeFixtureId("layout-accordion-one"),
          runtimeFixtureId("accordion-slide-one-one"),
        ),
      ]),
    );

    await user.click(screen.getByRole("button", { name: "Next slide" }));

    await waitFor(() =>
      expect(layoutSectionIds()).toStrictEqual([
        createLearningEventLayoutSectionActivityId(
          port.rootActivityId,
          runtimeFixtureId("layout-accordion-one"),
          runtimeFixtureId("accordion-slide-one-one"),
        ),
        createLearningEventLayoutSectionActivityId(
          port.rootActivityId,
          runtimeFixtureId("layout-accordion-two"),
          runtimeFixtureId("accordion-slide-two-one"),
        ),
      ]),
    );
  });

  it("launches a private resource link through the Learning Event reporter", async () => {
    const user = userEvent.setup();
    const port = createLearningEventPort();

    render(
      <ScaffoldServicesProvider ports={{ learningEvents: port }}>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-resource-link"
          initialContent={runtimeDocumentWithBlock(runtimeResourceLinkBlock())}
        />
      </ScaffoldServicesProvider>,
    );

    const link = await screen.findByRole("link", {
      name: /Private resource.*Opens in new tab/i,
    });
    link.addEventListener("click", (event) => event.preventDefault());
    await user.click(link);

    const resourceEvents = port.accept.mock.calls
      .map(([event]) => event)
      .filter((event) => event.object.definition?.type === LEARNING_EVENT_ACTIVITY_TYPES.resource);
    expect(resourceEvents).toHaveLength(1);
    expect(resourceEvents[0]).toMatchObject({
      verb: { display: { en: "launched" } },
      object: {
        definition: {
          extensions: { [LEARNING_EVENT_EXTENSIONS.resourceKind]: "article" },
        },
      },
    });
    expect(JSON.stringify(resourceEvents[0])).not.toContain("private-resource");
    expect(link.getAttribute("href")).toBe("https://example.com/private-resource?token=SECRET");
  });

  it("keeps learning available when the Learning Event root Activity IRI is invalid", async () => {
    const port = createLearningEventPort("not an absolute IRI");
    const onEditorReady = vi.fn();

    expect(() =>
      render(
        <ScaffoldServicesProvider ports={{ learningEvents: port }}>
          <ContentRuntimeHost
            composition={runtimeComposition}
            artifactId="artifact-1"
            initialContent={runtimeDocumentContent()}
            onEditorReady={onEditorReady}
          />
        </ScaffoldServicesProvider>,
      ),
    ).not.toThrow();

    await waitFor(() => expect(onEditorReady).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("page-player")).toBeInTheDocument();
    expect(port.accept).not.toHaveBeenCalled();
  });

  it("terminates a started Learning Event session when the learner runtime unmounts", async () => {
    const port = createLearningEventPort();
    const root = render(
      <ScaffoldServicesProvider ports={{ learningEvents: port }}>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-1"
          courseTitle="Course One"
          initialContent={runtimeDocumentContent()}
        />
      </ScaffoldServicesProvider>,
    );

    await waitFor(() => expect(learningEventVerbs(port)).toEqual(["initialized", "experienced"]));
    root.unmount();
    await waitFor(() =>
      expect(learningEventVerbs(port)).toEqual(["initialized", "experienced", "terminated"]),
    );
  });

  it("starts a fresh Learning Event session when the learner runtime remounts", async () => {
    const port = createLearningEventPort();
    const runtime = (
      <ScaffoldServicesProvider ports={{ learningEvents: port }}>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-1"
          courseTitle="Course One"
          initialContent={runtimeDocumentContent()}
        />
      </ScaffoldServicesProvider>
    );
    const firstRoot = render(runtime);

    await waitFor(() => expect(learningEventVerbs(port)).toEqual(["initialized", "experienced"]));
    firstRoot.unmount();
    await waitFor(() =>
      expect(learningEventVerbs(port)).toEqual(["initialized", "experienced", "terminated"]),
    );

    render(runtime);

    await waitFor(() =>
      expect(learningEventVerbs(port)).toEqual([
        "initialized",
        "experienced",
        "terminated",
        "initialized",
        "experienced",
      ]),
    );
  });

  it("starts a replacement Learning Event session without reconstructing authoritative stores", async () => {
    const firstPort = createLearningEventPort("https://learning.example.test/courses/placement-1");
    const secondPort = createLearningEventPort("https://learning.example.test/courses/placement-2");
    const content = runtimeDocumentContent();
    const { rerender } = render(
      <ScaffoldServicesProvider ports={{ learningEvents: firstPort }}>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-1"
          courseTitle="Course One"
          initialContent={content}
        />
      </ScaffoldServicesProvider>,
    );

    await waitFor(() =>
      expect(learningEventVerbs(firstPort)).toEqual(["initialized", "experienced"]),
    );
    const assessmentOptions = requirePresent(runtimeStoreFactories.assessment.mock.calls[0]?.[0]);
    const learnerActivityOptions = requirePresent(
      runtimeStoreFactories.learnerActivity.mock.calls[0]?.[0],
    );
    const getSession = assessmentOptions.getLearningEventSession;
    const firstSession = getSession?.();
    expect(firstSession).not.toBeNull();

    rerender(
      <ScaffoldServicesProvider ports={{ learningEvents: secondPort }}>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-1"
          courseTitle="Course One"
          initialContent={content}
        />
      </ScaffoldServicesProvider>,
    );

    await waitFor(() =>
      expect(learningEventVerbs(firstPort)).toEqual(["initialized", "experienced", "terminated"]),
    );
    await waitFor(() =>
      expect(learningEventVerbs(secondPort)).toEqual(["initialized", "experienced"]),
    );

    expect(runtimeStoreFactories.assessment).toHaveBeenCalledTimes(1);
    expect(runtimeStoreFactories.learnerActivity).toHaveBeenCalledTimes(1);
    const replacementSession = getSession?.();
    expect(replacementSession).not.toBe(firstSession);
    expect(learnerActivityOptions.getLearningEventSession?.()).toBe(replacementSession);
  });

  it("keeps MCQ selection interactive through StrictMode replay", async () => {
    const user = userEvent.setup();
    render(
      <StrictMode>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-strict-mcq"
          initialContent={runtimeDocumentWithBlock(runtimeMcqBlock())}
        />
      </StrictMode>,
    );

    const choice = await screen.findByRole("radio", { name: "B" });
    await user.click(choice);

    await waitFor(() => expect(choice).toBeChecked());
  });

  it("keeps Matching keyboard selection interactive through StrictMode replay", async () => {
    const user = userEvent.setup();
    render(
      <StrictMode>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-strict-matching"
          initialContent={runtimeDocumentWithBlock(runtimeMatchingBlock())}
        />
      </StrictMode>,
    );

    const item = await screen.findByRole("button", {
      name: "Select ‘Term A’ (item 1 of 2)",
    });
    item.focus();
    await user.keyboard("{Enter}");
    const target = screen.getByRole("button", {
      name: /^Match ‘Target A’ \(target \d of 2\)$/,
    });
    target.focus();
    await user.keyboard("{Enter}");

    await waitFor(() =>
      expect(document.body.querySelector("[data-matching-connectors]")).not.toBeNull(),
    );
  });

  it("keeps Image Hotspot markers interactive through StrictMode replay", async () => {
    render(
      <StrictMode>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-strict-hotspot"
          initialContent={runtimeDocumentWithBlock(runtimeImageHotspotBlock())}
        />
      </StrictMode>,
    );

    const canvas = await screen.findByRole("group", { name: "Image hotspot response area" });
    canvas.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 100,
      bottom: 100,
      width: 100,
      height: 100,
      toJSON: () => ({}),
    });
    fireEvent.click(canvas, { clientX: 20, clientY: 20 });

    await waitFor(() =>
      expect(document.body.querySelector("[data-hotspot-marker-id]")).not.toBeNull(),
    );
  });

  it("passes an initial assessment snapshot to the strict provider boundary", () => {
    expect(() =>
      render(
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-1"
          initialAssessmentSnapshot={{
            snapshotVersion: 2,
            artifactId: "foreign-artifact",
            problems: {},
            quizzes: {},
          }}
          initialContent={runtimeDocumentContent()}
        />,
      ),
    ).toThrow(/artifactId/);
  });

  it("passes an initial learner activity snapshot to its strict sibling provider", () => {
    render(
      <ContentRuntimeHost
        composition={runtimeComposition}
        artifactId="artifact-1"
        initialLearnerActivitySnapshot={{
          snapshotVersion: 1,
          artifactId: "foreign-artifact",
          activities: {},
        }}
        initialContent={runtimeDocumentContent()}
      />,
    );

    expect(screen.getByTestId("learner-activity-runtime-error")).toBeInTheDocument();
    expect(screen.queryByTestId("page-player")).toBeNull();
  });

  it("hydrates runtime content from an initial JSON snapshot", async () => {
    const onEditorReady = vi.fn();

    render(
      <ContentRuntimeHost
        composition={runtimeComposition}
        artifactId="artifact-1"
        initialContent={runtimeDocumentWithBlock(calloutBlock(72))}
        onEditorReady={onEditorReady}
      />,
    );

    await waitFor(() => expect(onEditorReady).toHaveBeenCalledTimes(1));

    expect(screen.getByText("Runtime callout")).toBeInTheDocument();
    expect(screen.getByText("Projected in runtime.")).toBeInTheDocument();
    expect(screen.getByTestId("course-document-runtime-renderer")).toBeInTheDocument();
    expect(screen.queryByTestId("course-document-editor")).toBeNull();
  });

  it("establishes a supported learner publication once before mounting its player", async () => {
    const onEditorReady = vi.fn();
    const learnerContent = runtimeDocumentContent();
    normalizeRuntimeFixtureIds(learnerContent);

    render(
      <PublicContentRuntimeHost
        artifactId="artifact-single-establishment"
        composition={runtimeComposition}
        publication={{ status: "supported", learnerContent }}
        onEditorReady={onEditorReady}
      />,
    );

    expect(await screen.findByTestId("page-player")).toBeInTheDocument();
    expect(screen.getByTestId("course-document-runtime-renderer")).toBeInTheDocument();
    expect(onEditorReady).toHaveBeenCalledTimes(1);
    expect(documentEstablishmentCalls).toHaveBeenCalledTimes(1);
  });

  it("installs StudentGuard so runtime document changes are rejected", async () => {
    const onEditorReady = vi.fn();

    render(
      <ContentRuntimeHost
        composition={runtimeComposition}
        artifactId="artifact-1"
        initialContent={runtimeDocumentContent()}
        onEditorReady={onEditorReady}
      />,
    );

    await waitFor(() => expect(onEditorReady).toHaveBeenCalledTimes(1));
    const editor = onEditorReady.mock.calls[0]?.[0];
    const before = editor.getJSON();

    expect(
      editor.extensionManager.extensions.some(
        (extension: { name: string }) => extension.name === "studentGuard",
      ),
    ).toBe(true);
    editor.commands.insertContent("runtime mutation");
    expect(editor.getJSON()).toEqual(before);
  });

  it("does not expose authoring chrome or proposal review surfaces", async () => {
    const onEditorReady = vi.fn();

    render(
      <ContentRuntimeHost
        composition={runtimeComposition}
        artifactId="artifact-1"
        initialContent={runtimeDocumentContent()}
        onEditorReady={onEditorReady}
      />,
    );

    await waitFor(() => expect(onEditorReady).toHaveBeenCalledTimes(1));

    expect(screen.queryByTestId("authoring-agent-dock")).toBeNull();
    expect(document.body.querySelector("[data-scaffold-interaction-bubble]")).toBeNull();
    expect(document.body.querySelector('[data-authoring-chrome="bubble"]')).toBeNull();
    expect(document.body.querySelector('[data-authoring-chrome="menu"]')).toBeNull();
    expect(document.body.querySelector("[data-authoring-move-handle]")).toBeNull();
    expect(document.body.querySelector("[data-authoring-resize-handle]")).toBeNull();
  });

  it("renders unavailable when initial content is missing", () => {
    const onEditorReady = vi.fn();

    render(
      <ContentRuntimeHost
        composition={runtimeComposition}
        artifactId="artifact-1"
        initialContent={null}
        onEditorReady={onEditorReady}
      />,
    );

    expect(
      screen
        .getByTestId("scaffold-runtime-unavailable")
        .getAttribute("data-runtime-unavailable-reason"),
    ).toBe("invalid-learner-content");
    expect(screen.queryByTestId("course-document-runtime-renderer")).toBeNull();
    expect(onEditorReady).not.toHaveBeenCalled();
  });

  it.each([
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
        issues: [{ code: "invalid", message: "Invalid publication.", path: [] }],
      },
      reason: "invalid-learner-content",
    },
    {
      publication: {
        status: "unsupported-core-format" as const,
        documentVersion: SCAFFOLD_DOCUMENT_FORMAT_VERSION + 1,
        supportedVersion: SCAFFOLD_DOCUMENT_FORMAT_VERSION,
        message: "Future format.",
      },
      reason: "unsupported-core-format",
    },
  ])(
    "preserves typed $publication.status refusal before runtime construction",
    ({ publication, reason }) => {
      const onEditorReady = vi.fn();

      render(
        <PublicContentRuntimeHost
          artifactId="artifact-refused-publication"
          composition={runtimeComposition}
          publication={publication}
          onEditorReady={onEditorReady}
        />,
      );

      expect(screen.getByTestId("scaffold-runtime-unavailable")).toHaveAttribute(
        "data-runtime-unavailable-reason",
        reason,
      );
      expect(runtimePlayerSelectionCalls).not.toHaveBeenCalled();
      expect(onEditorReady).not.toHaveBeenCalled();
    },
  );

  it("refuses historical v5 and legacy-flagged learner documents before player selection or Tiptap", () => {
    for (const legacyFlag of [false, true]) {
      const legacyV5 = runtimeDocumentContent();
      requirePresent(legacyV5.content?.[0]?.attrs)["schemaVersion"] = 5;
      requirePresent(legacyV5.content?.[0]?.attrs)["requiresScaffoldPlus"] = legacyFlag;
      const onEditorReady = vi.fn();

      const v5View = render(
        <PublicContentRuntimeHost
          artifactId="artifact-historical-v5"
          composition={runtimeComposition}
          publication={{ status: "supported", learnerContent: legacyV5 }}
          onEditorReady={onEditorReady}
        />,
      );

      expect(screen.getByTestId("scaffold-runtime-unavailable")).toHaveAttribute(
        "data-runtime-unavailable-reason",
        "unsupported-core-format",
      );
      expect(runtimePlayerSelectionCalls).not.toHaveBeenCalled();
      expect(onEditorReady).not.toHaveBeenCalled();
      v5View.unmount();

      const legacyV6 = runtimeDocumentContent();
      requirePresent(legacyV6.content?.[0]?.attrs)["requiresScaffoldPlus"] = legacyFlag;
      const v6View = render(
        <PublicContentRuntimeHost
          artifactId="artifact-legacy-flag"
          composition={runtimeComposition}
          publication={{ status: "supported", learnerContent: legacyV6 }}
          onEditorReady={onEditorReady}
        />,
      );

      expect(screen.getByTestId("scaffold-runtime-unavailable")).toHaveAttribute(
        "data-runtime-unavailable-reason",
        "invalid-learner-content",
      );
      expect(runtimePlayerSelectionCalls).not.toHaveBeenCalled();
      expect(onEditorReady).not.toHaveBeenCalled();
      v6View.unmount();
    }
  });

  it("refuses future Core format before runtime player selection or Tiptap", () => {
    const content = runtimeDocumentContent();
    requirePresent(content.content?.[0]?.attrs).schemaVersion =
      SCAFFOLD_DOCUMENT_FORMAT_VERSION + 1;
    const onEditorReady = vi.fn();

    render(
      <PublicContentRuntimeHost
        artifactId="artifact-future-format"
        composition={runtimeComposition}
        publication={{ status: "supported", learnerContent: content }}
        onEditorReady={onEditorReady}
      />,
    );

    expect(screen.getByTestId("scaffold-runtime-unavailable")).toHaveAttribute(
      "data-runtime-unavailable-reason",
      "unsupported-core-format",
    );
    expect(runtimePlayerSelectionCalls).not.toHaveBeenCalled();
    expect(onEditorReady).not.toHaveBeenCalled();
  });

  it("refuses current-format invalid Course attrs before player selection or Tiptap", () => {
    const content = runtimeDocumentContent();
    delete requirePresent(content.content?.[0]?.attrs).theme;
    const onEditorReady = vi.fn();

    render(
      <PublicContentRuntimeHost
        artifactId="artifact-invalid-course-attrs"
        composition={runtimeComposition}
        publication={{ status: "supported", learnerContent: content }}
        onEditorReady={onEditorReady}
      />,
    );

    expect(screen.getByTestId("scaffold-runtime-unavailable")).toHaveAttribute(
      "data-runtime-unavailable-reason",
      "invalid-learner-content",
    );
    expect(runtimePlayerSelectionCalls).not.toHaveBeenCalled();
    expect(onEditorReady).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "missing",
      mutate: (content: JSONContent) => {
        delete requirePresent(content.content?.[0]?.content?.[0]?.attrs).id;
      },
    },
    {
      name: "duplicate",
      mutate: (content: JSONContent) => {
        requirePresent(content.content?.[0]?.content?.[0]?.attrs).id = requirePresent(
          content.content?.[0]?.attrs,
        ).id;
      },
    },
  ])("refuses $name mounted IDs before player selection or Tiptap", ({ mutate }) => {
    const content = runtimeDocumentContent();
    mutate(content);
    const onEditorReady = vi.fn();

    render(
      <PublicContentRuntimeHost
        artifactId="artifact-invalid-identity"
        composition={runtimeComposition}
        publication={{ status: "supported", learnerContent: content }}
        onEditorReady={onEditorReady}
      />,
    );

    expect(screen.getByTestId("scaffold-runtime-unavailable")).toHaveAttribute(
      "data-runtime-unavailable-reason",
      "invalid-learner-content",
    );
    expect(runtimePlayerSelectionCalls).not.toHaveBeenCalled();
    expect(onEditorReady).not.toHaveBeenCalled();
  });

  it("refuses compatibility working JSON before runtime player selection", () => {
    const content = runtimeDocumentContent();
    requirePresent(content.content?.[0]?.content?.[0]).content = [
      {
        type: "unavailable_block",
        attrs: {
          id: "plusblock001",
          capabilityId: "plus_private_block",
          original: {
            type: "plus_private_block",
            attrs: { id: "plusblock001", private: "must-not-render" },
          },
        },
      },
    ];
    const onEditorReady = vi.fn();

    render(
      <ContentRuntimeHost
        artifactId="artifact-unavailable-working"
        composition={runtimeComposition}
        initialContent={content}
        onEditorReady={onEditorReady}
      />,
    );

    expect(screen.getByTestId("scaffold-runtime-unavailable")).toHaveAttribute(
      "data-runtime-unavailable-reason",
      "invalid-learner-content",
    );
    expect(runtimePlayerSelectionCalls).not.toHaveBeenCalled();
    expect(onEditorReady).not.toHaveBeenCalled();
    expect(document.body).not.toHaveTextContent("must-not-render");
  });

  it("refuses unknown learner nodes before runtime player selection", () => {
    const content = runtimeDocumentContent();
    requirePresent(content.content?.[0]?.content?.[0]).content = [
      { type: "plus_private_block", attrs: { id: "plusblock001" } },
    ];

    render(
      <ContentRuntimeHost
        artifactId="artifact-invalid-learner"
        composition={runtimeComposition}
        initialContent={content}
      />,
    );

    expect(screen.getByTestId("scaffold-runtime-unavailable")).toHaveAttribute(
      "data-runtime-unavailable-reason",
      "invalid-learner-content",
    );
    expect(runtimePlayerSelectionCalls).not.toHaveBeenCalled();
  });

  it("reuses runtime player selection while the same initial content remains loaded", async () => {
    const initialContent = runtimeDocumentContent();
    const replacementContent = runtimeDocumentContent();
    const { rerender } = render(
      <StrictMode>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-1"
          courseTitle="Initial title"
          initialContent={initialContent}
        />
      </StrictMode>,
    );

    expect(await screen.findByTestId("page-player")).toBeInTheDocument();
    const initialSelectionCount = runtimePlayerSelectionCalls.mock.calls.length;
    expect(initialSelectionCount).toBeGreaterThan(0);

    rerender(
      <StrictMode>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-1"
          courseTitle="Updated title"
          initialContent={initialContent}
        />
      </StrictMode>,
    );

    expect(runtimePlayerSelectionCalls).toHaveBeenCalledTimes(initialSelectionCount);

    rerender(
      <StrictMode>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-1"
          courseTitle="Updated title"
          initialContent={replacementContent}
        />
      </StrictMode>,
    );

    await waitFor(() =>
      expect(runtimePlayerSelectionCalls.mock.calls.length).toBeGreaterThan(initialSelectionCount),
    );
  });

  it("renders unavailable when canonical Course Structure cannot be projected", () => {
    const content = runtimeDocumentContent({
      mode: "slideshow",
      surfaceIds: [FIRST_SLIDESHOW_SURFACE_ID, SECOND_SLIDESHOW_SURFACE_ID],
    });
    const courseDocument = content.content?.[0];
    const [firstSurface, secondSurface] =
      courseDocument?.content?.filter((node) => node.type === "surface") ?? [];
    if (!courseDocument || !firstSurface || !secondSurface) {
      throw new Error("runtime slideshow fixture is incomplete");
    }
    courseDocument.content = [
      firstSurface,
      { type: "courseSection", attrs: { id: COURSE_SECTION_ID, title: "Practice" } },
      secondSurface,
    ];

    render(
      <ContentRuntimeHost
        composition={runtimeComposition}
        artifactId="artifact-invalid-course-structure"
        initialContent={content}
      />,
    );

    expect(
      screen
        .getByTestId("scaffold-runtime-unavailable")
        .getAttribute("data-runtime-unavailable-reason"),
    ).toBe("invalid-learner-content");
    expect(screen.queryByTestId("course-document-runtime-renderer")).toBeNull();
  });

  it("renders unavailable when a Course Section contains child content", () => {
    const content = runtimeDocumentContent({
      mode: "slideshow",
      surfaceIds: [FIRST_SLIDESHOW_SURFACE_ID],
    });
    const courseDocument = content.content?.[0];
    const firstSurface = courseDocument?.content?.find((node) => node.type === "surface");
    if (!courseDocument || !firstSurface) {
      throw new Error("runtime slideshow fixture is incomplete");
    }
    courseDocument.content = [
      {
        type: "courseSection",
        attrs: { id: COURSE_SECTION_ID, title: "Practice" },
        content: [{ type: "paragraph" }],
      },
      firstSurface,
    ];

    render(
      <ContentRuntimeHost
        composition={runtimeComposition}
        artifactId="artifact-content-bearing-course-section"
        initialContent={content}
      />,
    );

    expect(
      screen
        .getByTestId("scaffold-runtime-unavailable")
        .getAttribute("data-runtime-unavailable-reason"),
    ).toBe("invalid-learner-content");
    expect(screen.queryByTestId("course-document-runtime-renderer")).toBeNull();
  });

  it.each([false, true])(
    "shows slideshow startup until compilation settles (blocked: %s)",
    async (blocked) => {
      const measurements: Array<() => void> = [];
      vi.stubGlobal(
        "ResizeObserver",
        class extends ResizeObserverStub {
          constructor(callback: ResizeObserverCallback) {
            super((entries, observer) => measurements.push(() => callback(entries, observer)));
          }
        },
      );
      const onEditorReady = vi.fn();
      const content = runtimeDocumentContent({
        mode: "slideshow",
        surfaceIds: [FIRST_SLIDESHOW_SURFACE_ID],
      });
      if (blocked) {
        requirePresent(content.content?.[0]?.attrs)["presentation"] = {
          schemaVersion: 1,
          autoAdvance: false,
          allowPrevious: true,
          surfaces: [
            {
              surfaceId: FIRST_SLIDESHOW_SURFACE_ID,
              durationMs: 1_000,
              layerTracks: [],
              actions: [
                {
                  kind: "trigger",
                  id: "action000001",
                  isEnabled: true,
                  atMs: 500,
                  command: {
                    kind: "target-command",
                    targetId: createEmbeddedNodeId(),
                    type: "select-tab",
                  },
                },
              ],
            },
          ],
        };
      }
      render(
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-startup"
          initialContent={content}
          onEditorReady={onEditorReady}
        />,
      );

      const player = screen.getByTestId("slideshow-player");
      expect(player).toHaveAttribute("inert");
      expect(player).toHaveAttribute("aria-busy", "true");
      expect(player).not.toBeVisible();
      const loading = screen.getByText("Preparing slideshow…");
      expect(loading).toHaveAttribute("role", "status");
      expect(loading).toBeVisible();
      expect(player).not.toContainElement(loading);

      act(() => requirePresent(measurements[0])());
      if (blocked) {
        expect(await screen.findByTestId("scaffold-runtime-unavailable")).toHaveAttribute(
          "data-runtime-unavailable-reason",
          "presentation-compilation-failed",
        );
        expect(player).not.toBeInTheDocument();
        expect(onEditorReady).not.toHaveBeenCalled();
      } else {
        await waitFor(() => expect(onEditorReady).toHaveBeenCalledOnce());
        expect(screen.getByTestId("slideshow-player")).toBe(player);
        expect(player).not.toHaveAttribute("inert");
        expect(player).toBeVisible();
      }
      expect(loading).not.toBeInTheDocument();
    },
  );

  it("renders one-surface slideshow mode through the slideshow player", async () => {
    const onEditorReady = vi.fn();

    render(
      <ContentRuntimeHost
        composition={runtimeComposition}
        artifactId="artifact-1"
        initialContent={runtimeDocumentContent({
          mode: "slideshow",
          surfaceIds: [FIRST_SLIDESHOW_SURFACE_ID],
        })}
        onEditorReady={onEditorReady}
      />,
    );

    await waitFor(() => expect(onEditorReady).toHaveBeenCalledTimes(1));

    expect(screen.getByTestId("slideshow-player").getAttribute("data-slideshow-sizing")).toBe(
      "contained",
    );
    expect(screen.getByTestId("course-document-runtime-renderer")).toBeInTheDocument();
    expect(screen.getByText("1 of 1")).toBeInTheDocument();
    expect(screen.queryByTestId("scaffold-runtime-unavailable")).toBeNull();
  });

  it("forwards explicit embedded sizing only to slideshow playback", async () => {
    const onEditorReady = vi.fn();

    render(
      <ContentRuntimeHost
        composition={runtimeComposition}
        artifactId="artifact-1"
        initialContent={runtimeDocumentContent({
          mode: "slideshow",
          surfaceIds: [FIRST_SLIDESHOW_SURFACE_ID],
        })}
        slideshowSizing="embedded"
        onEditorReady={onEditorReady}
      />,
    );

    await waitFor(() => expect(onEditorReady).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("slideshow-player").getAttribute("data-slideshow-sizing")).toBe(
      "embedded",
    );
  });

  it("keeps Page selection isolated from slideshow sizing", async () => {
    const onEditorReady = vi.fn();

    render(
      <ContentRuntimeHost
        composition={runtimeComposition}
        artifactId="artifact-1"
        initialContent={runtimeDocumentContent()}
        slideshowSizing="embedded"
        onEditorReady={onEditorReady}
      />,
    );

    await waitFor(() => expect(onEditorReady).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("page-player")).toBeInTheDocument();
    expect(screen.queryByTestId("slideshow-player")).toBeNull();
  });

  it("renders multi-surface slideshow mode with local navigation state", async () => {
    const user = userEvent.setup();
    const onEditorReady = vi.fn();

    render(
      <ContentRuntimeHost
        composition={runtimeComposition}
        artifactId="artifact-1"
        initialContent={runtimeDocumentContent({
          mode: "slideshow",
          surfaceIds: [FIRST_SLIDESHOW_SURFACE_ID, SECOND_SLIDESHOW_SURFACE_ID],
        })}
        onEditorReady={onEditorReady}
      />,
    );

    await waitFor(() => expect(onEditorReady).toHaveBeenCalledTimes(1));

    expect(screen.getByText("1 of 2")).toBeInTheDocument();
    expect(
      surfaceById(FIRST_SLIDESHOW_SURFACE_ID).getAttribute("data-runtime-surface-visible"),
    ).toBe("true");
    expect(
      surfaceById(SECOND_SLIDESHOW_SURFACE_ID).getAttribute("data-runtime-surface-hidden"),
    ).toBe("true");

    await user.click(screen.getByRole("button", { name: "Next slide" }));

    await waitFor(() =>
      expect(
        surfaceById(SECOND_SLIDESHOW_SURFACE_ID).getAttribute("data-runtime-surface-visible"),
      ).toBe("true"),
    );
    expect(screen.getByText("2 of 2")).toBeInTheDocument();
  });

  it("isolates OS appearance updates while retaining learner progress in two hosts", async () => {
    let matches = false;
    const mediaQuery = new EventTarget();
    const attach = vi.spyOn(mediaQuery, "addEventListener");
    const detach = vi.spyOn(mediaQuery, "removeEventListener");
    const originalMatchMedia = window.matchMedia.bind(window);
    const matchMedia = vi.fn((query: string) =>
      query === "(prefers-color-scheme: dark)"
        ? Object.assign(mediaQuery, { matches })
        : originalMatchMedia(query),
    );
    vi.stubGlobal("matchMedia", matchMedia);
    const setDark = (dark: boolean) => {
      matches = dark;
      Object.assign(mediaQuery, { matches });
      act(() => {
        mediaQuery.dispatchEvent(new Event("change"));
      });
    };

    const content = runtimeDocumentWithBlock(runtimeMcqBlock());
    const load = vi.fn(async () => null);
    const learnerActivity = {
      load,
      save: vi.fn<LearnerActivityPort["save"]>(async ({ record }) => ({
        ...record,
        updatedAt: "2026-12-28T12:00:00Z",
      })),
    };
    const initialAssessmentSnapshot = {
      snapshotVersion: 2,
      artifactId: "artifact-appearance",
      problems: {},
      quizzes: {
        quiz__000001: {
          attemptId: "attempt-appearance",
          status: "in_progress",
          currentTargetId: "target_00001",
          submittedTargetIds: [],
          startedAt: "2026-12-28T12:00:00Z",
          finishedAt: null,
          expiresAt: null,
          score: null,
          successStatus: null,
          resultsByTargetId: {},
          answerReviewAuthorized: false,
        },
      },
    };
    const onFirstEditor = vi.fn();
    const onSecondEditor = vi.fn();
    const onCommit = vi.fn();
    const root = (hostColorMode?: ScaffoldColorMode, courseTitle?: string) => (
      <ScaffoldServicesProvider ports={{ learnerActivity }}>
        <Profiler id="overridden" onRender={onCommit}>
          <ContentRuntimeHost
            artifactId="artifact-appearance"
            composition={runtimeComposition}
            initialContent={content}
            onEditorReady={onFirstEditor}
            initialAssessmentSnapshot={initialAssessmentSnapshot}
            {...(hostColorMode ? { hostColorMode } : {})}
            {...(courseTitle ? { courseTitle } : {})}
          />
        </Profiler>
        <Profiler id="browser" onRender={onCommit}>
          <ContentRuntimeHost
            artifactId="artifact-browser"
            composition={runtimeComposition}
            initialContent={content}
            onEditorReady={onSecondEditor}
          />
        </Profiler>
      </ScaffoldServicesProvider>
    );

    const mounted = render(root("light"));
    await waitFor(() => expect(onSecondEditor).toHaveBeenCalledOnce());
    expect(onFirstEditor).toHaveBeenCalledOnce();
    const [firstHost, secondHost] = screen.getAllByTestId("scaffold-runtime-host");
    const firstActivity = requirePresent(
      runtimeStoreFactories.learnerActivity.mock.results[0],
    ).value;
    const secondActivity = requirePresent(
      runtimeStoreFactories.learnerActivity.mock.results[1],
    ).value;
    const firstAssessment = requirePresent(runtimeStoreFactories.assessment.mock.results[0]).value;

    const [choice] = screen.getAllByRole("radio", { name: "B" });
    await userEvent.setup().click(requirePresent(choice));
    const assessmentProgress = firstAssessment.getState().durable;
    expect(Object.values(assessmentProgress.quizzes)).toEqual([
      expect.objectContaining({ attemptId: "attempt-appearance" }),
    ]);
    const blockId = "block0000001";
    expect(
      firstActivity.getState().ensureActivity({
        blockId,
        activityKind: "checklist",
        initial: { data: { checked: { item: false } }, completed: false },
      }),
    ).toBe(true);
    expect(firstActivity.getState().setData(blockId, { checked: { item: true } })).toBe(true);
    await waitFor(() => expect(firstActivity.getState().saves[blockId]?.status).toBe("idle"));
    expect(learnerActivity.save).toHaveBeenCalledTimes(2);
    const activityProgress = firstActivity.getState().activities[blockId];

    const listenerCount = () => attach.mock.calls.length - detach.mock.calls.length;
    onCommit.mockClear();
    const fixedListeners = listenerCount();
    setDark(true);
    const fixedCommits = onCommit.mock.calls.map(([id]) => id);
    expect(firstHost).toHaveAttribute("data-scaffold-color-mode", "light");
    expect(secondHost).toHaveAttribute("data-scaffold-color-mode", "dark");

    mounted.rerender(root(undefined, "Renamed course"));
    const releasedListeners = listenerCount();
    expect(firstHost).toHaveAttribute("data-scaffold-color-mode", "dark");
    onCommit.mockClear();
    setDark(false);
    const releasedCommits = onCommit.mock.calls.map(([id]) => id);
    expect(firstHost).toHaveAttribute("data-scaffold-color-mode", "light");
    expect(secondHost).toHaveAttribute("data-scaffold-color-mode", "light");

    mounted.rerender(root("dark", "Renamed course"));
    const reattachedListeners = listenerCount();
    expect(firstHost).toHaveAttribute("data-scaffold-color-mode", "dark");

    expect(load.mock.calls).toHaveLength(2);
    expect(runtimeStoreFactories.learnerActivity).toHaveBeenCalledTimes(2);
    expect(runtimeStoreFactories.assessment).toHaveBeenCalledTimes(2);
    expect(onFirstEditor).toHaveBeenCalledOnce();
    expect(onSecondEditor).toHaveBeenCalledOnce();
    expect(firstActivity.getState().activities[blockId]).toBe(activityProgress);
    expect(secondActivity.getState().activities).toEqual({});
    expect(firstAssessment.getState().durable).toBe(assessmentProgress);
    expect(choice).toBeChecked();
    mounted.unmount();
    expect(listenerCount()).toBe(0);
    expect(fixedListeners).toBe(1);
    expect(releasedListeners).toBe(2);
    expect(reattachedListeners).toBe(1);
    expect(new Set(fixedCommits)).toEqual(new Set(["browser"]));
    expect(new Set(releasedCommits)).toEqual(new Set(["overridden", "browser"]));
  });

  it("gates replacement ports and artifacts while ignoring obsolete hydration", async () => {
    const first = deferred<LearnerActivitySnapshot | null>();
    const second = deferred<LearnerActivitySnapshot | null>();
    const third = deferred<LearnerActivitySnapshot | null>();
    const firstPort = { load: vi.fn(() => first.promise), save: vi.fn() };
    const nextPort = {
      load: vi.fn(({ artifactId }: { artifactId: string }) =>
        artifactId === "artifact-one" ? second.promise : third.promise,
      ),
      save: vi.fn(),
    };
    const content = runtimeDocumentContent();
    const onEditorReady = vi.fn();
    const root = (artifactId: string, learnerActivity: typeof nextPort) => (
      <ScaffoldServicesProvider ports={{ learnerActivity }}>
        <ContentRuntimeHost
          artifactId={artifactId}
          composition={runtimeComposition}
          initialContent={content}
          onEditorReady={onEditorReady}
        />
      </ScaffoldServicesProvider>
    );

    const mounted = render(root("artifact-one", firstPort));
    expect(firstPort.load).toHaveBeenCalledExactlyOnceWith({ artifactId: "artifact-one" });
    mounted.rerender(root("artifact-one", nextPort));
    expect(nextPort.load).toHaveBeenNthCalledWith(1, { artifactId: "artifact-one" });
    mounted.rerender(root("artifact-two", nextPort));
    expect(nextPort.load).toHaveBeenNthCalledWith(2, { artifactId: "artifact-two" });
    expect(screen.getByTestId("learner-activity-runtime-loading")).toBeInTheDocument();
    expect(onEditorReady).not.toHaveBeenCalled();
    const [oldStore, oldArtifactStore, currentStore] =
      runtimeStoreFactories.learnerActivity.mock.results.map(({ value }) => value);
    expect(new Set([oldStore, oldArtifactStore, currentStore]).size).toBe(3);

    const activities = {
      block0000001: {
        activityKind: "checklist",
        data: { checked: { restored: true } },
        completed: true,
        updatedAt: "2026-12-28T12:00:00Z",
      },
    } as const;
    await act(async () => {
      third.resolve({ snapshotVersion: 1, artifactId: "artifact-two", activities });
    });
    await waitFor(() => expect(onEditorReady).toHaveBeenCalledOnce());
    expect(screen.queryByTestId("learner-activity-runtime-loading")).toBeNull();
    expect(currentStore?.getState().activities).toEqual(activities);

    await act(async () => {
      second.reject(new Error("obsolete load failed"));
      first.resolve({ snapshotVersion: 1, artifactId: "artifact-one", activities });
    });
    for (const store of [oldStore, oldArtifactStore]) {
      expect(store?.getState()).toMatchObject({ activities: {}, hydration: { status: "loading" } });
    }
    expect(currentStore?.getState()).toMatchObject({ activities, hydration: { status: "ready" } });
    expect(screen.queryByTestId("learner-activity-runtime-error")).toBeNull();
    expect(onEditorReady).toHaveBeenCalledOnce();
    expect(nextPort.load).toHaveBeenCalledTimes(2);
  });

  it("gates runtime players while learner activity loads", async () => {
    const onEditorReady = vi.fn();
    const learningEvents = createLearningEventPort();
    let resolveLoad!: (value: null) => void;
    const load = vi.fn(
      () =>
        new Promise<null>((resolve) => {
          resolveLoad = resolve;
        }),
    );

    render(
      <ScaffoldServicesProvider
        ports={{
          learnerActivity: {
            load,
            save: vi.fn(),
          },
          learningEvents,
        }}
      >
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-runtime"
          courseTitle="Runtime Course"
          initialContent={runtimeDocumentContent()}
          onEditorReady={onEditorReady}
        />
      </ScaffoldServicesProvider>,
    );

    expect(screen.getByTestId("learner-activity-runtime-loading")).toBeInTheDocument();
    expect(screen.queryByTestId("page-player")).toBeNull();
    expect(onEditorReady).not.toHaveBeenCalled();
    expect(learningEvents.accept).not.toHaveBeenCalled();

    resolveLoad(null);

    await waitFor(() => expect(onEditorReady).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(learningEventVerbs(learningEvents)).toEqual(["initialized", "experienced"]),
    );
    expect(screen.getByTestId("page-player")).toBeInTheDocument();
  });

  it("does not start Learning Events when learner activity hydration fails", async () => {
    const learningEvents = createLearningEventPort();
    const load = vi.fn(async () => {
      throw new Error("progress unavailable");
    });

    render(
      <ScaffoldServicesProvider
        ports={{
          learnerActivity: {
            load,
            save: vi.fn(),
          },
          learningEvents,
        }}
      >
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-runtime"
          courseTitle="Runtime Course"
          initialContent={runtimeDocumentContent()}
        />
      </ScaffoldServicesProvider>,
    );

    expect(await screen.findByTestId("learner-activity-runtime-error")).toBeInTheDocument();
    expect(screen.queryByTestId("page-player")).toBeNull();
    expect(learningEvents.accept).not.toHaveBeenCalled();
  });

  it("waits for replacement-artifact hydration before starting its Learning Event session", async () => {
    const learningEvents = createLearningEventPort();
    const replacementLoad = deferred<null>();
    const learnerActivity = {
      load: vi.fn(({ artifactId }: { artifactId: string }) =>
        artifactId === "artifact-two" ? replacementLoad.promise : Promise.resolve(null),
      ),
      save: vi.fn(),
    };
    const content = runtimeDocumentContent();
    const { rerender } = render(
      <ScaffoldServicesProvider ports={{ learnerActivity, learningEvents }}>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-one"
          courseTitle="Runtime Course"
          initialContent={content}
        />
      </ScaffoldServicesProvider>,
    );

    await waitFor(() =>
      expect(learningEventVerbs(learningEvents)).toEqual(["initialized", "experienced"]),
    );

    rerender(
      <ScaffoldServicesProvider ports={{ learnerActivity, learningEvents }}>
        <ContentRuntimeHost
          composition={runtimeComposition}
          artifactId="artifact-two"
          courseTitle="Runtime Course"
          initialContent={content}
        />
      </ScaffoldServicesProvider>,
    );

    await waitFor(() =>
      expect(learningEventVerbs(learningEvents)).toEqual([
        "initialized",
        "experienced",
        "terminated",
      ]),
    );
    expect(screen.getByTestId("learner-activity-runtime-loading")).toBeInTheDocument();

    replacementLoad.resolve(null);

    await waitFor(() =>
      expect(learningEventVerbs(learningEvents)).toEqual([
        "initialized",
        "experienced",
        "terminated",
        "initialized",
        "experienced",
      ]),
    );
    expect(screen.getByTestId("page-player")).toBeInTheDocument();
  });

  it("projects persisted frame attrs for Callout without runtime resize handles", async () => {
    const onEditorReady = vi.fn();
    const widthPercent = 50;

    render(
      <ContentRuntimeHost
        composition={runtimeComposition}
        artifactId="artifact-frame"
        initialContent={runtimeDocumentWithBlock(calloutBlock(widthPercent))}
        onEditorReady={onEditorReady}
      />,
    );

    await waitFor(() => expect(onEditorReady).toHaveBeenCalledTimes(1));

    const frameElement = await waitFor(() => {
      const element = document.body.querySelector<HTMLElement>(
        '[data-runtime-frame="block"][data-id="callout00001"]',
      );
      if (!element) {
        throw new Error("Expected runtime frame projection to render");
      }
      return element;
    });

    expect(frameElement.style.width).toBe(`${widthPercent}%`);
    expect(frameElement.getAttribute("data-frame")).toContain(`"widthPercent":${widthPercent}`);
    expect(frameElement.querySelector(".sc-course-callout")).not.toBeNull();
    expect(document.body.querySelector("[data-authoring-frame-wrapper]")).toBeNull();
    expect(document.body.querySelector("[data-authoring-resize-handle]")).toBeNull();
  });
});

function presentationAuthorPreviewRuntimeMount(
  activeSurfaceId: EmbeddedNodeId,
  surfaceIds: readonly EmbeddedNodeId[],
): AuthorPreviewRuntimeMount {
  const surfaces = surfaceIds.map((surfaceId) => ({
    surfaceId,
    durationMs: 1_000,
    transition: null,
    layerTracks: [],
    layerTrackByOwnerId: new Map(),
    cues: [],
    waits: [],
    visualProgram: {
      surfaceId,
      durationMs: 1_000,
      targetById: new Map(),
      segments: [],
    },
  }));
  return {
    initialSurfaceId: activeSurfaceId,
    executionEnabled: true,
    onSurfaceChangeRequest: vi.fn(),
    programSource: (surfaceId) => {
      const timeline = surfaces.find((surface) => surface.surfaceId === surfaceId);
      return timeline ? { presentation: { timeline, autoAdvance: false } } : undefined;
    },
  };
}

function learnerInteractionPreviewProgramSource(): SlideshowSurfaceRuntimeProgramSource {
  return (surfaceId) => {
    if (surfaceId !== FIRST_SLIDESHOW_SURFACE_ID) return undefined;
    return {
      learnerInteractions: {
        surfaceId,
        rulesByEvent: new Map([
          [
            JSON.stringify([LEARNER_TABS_ID, LEARNER_PRACTICE_ID, "selected"]),
            [
              {
                id: EmbeddedDataIdSchema.parse("rule00000001"),
                when: {
                  ownerId: LEARNER_TABS_ID,
                  targetId: LEARNER_PRACTICE_ID,
                  type: "selected",
                },
                conditions: [],
                commands: [
                  {
                    kind: "target-command",
                    ownerId: LEARNER_TABS_ID,
                    targetId: LEARNER_OVERVIEW_ID,
                    type: "select",
                  },
                ],
              },
            ],
          ],
        ]),
      },
    };
  };
}

function presentationPreviewDocument(): JSONContent {
  const content = createScaffoldDocumentContent({
    mode: "slideshow",
    initialCourseSectionTitle: "Preview",
  });
  const courseDocument = content.content?.[0];
  const definition = builtInSurfaceVariantRegistry.get("slide-cover");
  if (!courseDocument?.content?.[0] || !definition) {
    throw new Error("Presentation Preview test document is incomplete.");
  }
  courseDocument.content = [
    courseDocument.content[0],
    definition.createSurface({ surfaceId: FIRST_SLIDESHOW_SURFACE_ID }),
    definition.createSurface({ surfaceId: SECOND_SLIDESHOW_SURFACE_ID }),
  ];
  return content;
}
