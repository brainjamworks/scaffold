// @vitest-environment jsdom

import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import { Editor, Node, type JSONContent } from "@tiptap/core";
import { EditorContent } from "@tiptap/react";
import { cleanup, render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import {
  createCourseDocumentAuthoringEnvironment,
  getCourseDocumentAuthoringEnvironmentState,
} from "@/composition/authoring/create-authoring-composition";
import { createCourseDocumentRuntimeExtensions } from "@/composition/runtime/create-runtime-composition";
import {
  createControlBindingRegistry,
  createControlBindingRegistryStorageExtension,
  getControlBindingRegistryForEditor,
  type ControlBinding,
} from "@/document/control-binding";
import {
  isControlOwnerPublicInEditor,
  usePublicControlBindingRegistry,
} from "@/document/control-binding/use-public-control-binding-registry";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import {
  ANNOTATED_FIGURE_ANNOTATION_NODE,
  ANNOTATED_FIGURE_CANVAS_NODE,
  ANNOTATED_FIGURE_LEGEND_NODE,
  ANNOTATED_FIGURE_NODE,
  emptyAnnotatedFigureData,
} from "@/editor/blocks/figure-composition/annotated-figure/content";
import {
  GALLERY_ITEM_NODE,
  GALLERY_NODE,
  emptyGalleryData,
  emptyGalleryItemData,
} from "@/editor/blocks/figure-composition/gallery/content";
import {
  TEXT_WRAP_IMAGE_BODY_NODE,
  TEXT_WRAP_IMAGE_NODE,
  emptyTextWrapImageData,
} from "@/editor/blocks/figure-composition/text-wrap-image/content";
import {
  FLASHCARD_CARD_BACK_NODE,
  FLASHCARD_CARD_FRONT_NODE,
  FLASHCARD_CARD_NODE,
  FLASHCARD_NODE,
  emptyFlashcardData,
} from "@/editor/blocks/presentation/flashcard/content";
import { emptyMarginaliaData } from "@/editor/blocks/presentation/marginalia/content";
import { createAuthoringMovementTestRoot } from "@/editor/movement/tests/authoring-movement-test-root";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { ScaffoldArtifactIdentityProvider } from "@/host/providers/ScaffoldArtifactIdentityProvider";
import { LearnerActivityRuntimeProvider } from "@/runtime/learner-activity/LearnerActivityRuntimeProvider";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { CourseThemeProvider } from "@/theme/course";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

const application = createScaffoldApplication();
const editors: Editor[] = [];

const SURFACE_ID = EmbeddedNodeIdSchema.parse("surfacePub01");
const PUBLIC_GALLERY_ID = EmbeddedNodeIdSchema.parse("pubGallery01");
const PUBLIC_GALLERY_ITEM_ID = EmbeddedNodeIdSchema.parse("pubGalItm001");
const PUBLIC_FIGURE_ID = EmbeddedNodeIdSchema.parse("pubFigure001");
const PUBLIC_FIGURE_PIN_ID = EmbeddedNodeIdSchema.parse("pubFigPin001");
const PUBLIC_AUDIO_ID = EmbeddedNodeIdSchema.parse("pubAudio0001");
const PUBLIC_FLASHCARD_ID = EmbeddedNodeIdSchema.parse("pubFlash0001");
const PUBLIC_FLASHCARD_CARD_ID = EmbeddedNodeIdSchema.parse("pubFCard0001");
const PUBLIC_MARGINALIA_ID = EmbeddedNodeIdSchema.parse("pubMarg00001");
const PUBLIC_TEXT_WRAP_ID = EmbeddedNodeIdSchema.parse("pubWrap00001");

const PRIVATE_FLASHCARD_GALLERY_ID = EmbeddedNodeIdSchema.parse("prvFcGal0001");
const PRIVATE_MARGINALIA_AUDIO_ID = EmbeddedNodeIdSchema.parse("prvMgAud0001");
const PRIVATE_MARGINALIA_FLASHCARD_ID = EmbeddedNodeIdSchema.parse("prvMgFlsh001");
const PRIVATE_WRAP_FIGURE_ID = EmbeddedNodeIdSchema.parse("prvWpFig0001");
const PRIVATE_WRAP_PDF_ID = EmbeddedNodeIdSchema.parse("prvWpPdf0001");

afterEach(() => {
  cleanup();
  for (const editor of editors.splice(0)) editor.destroy();
});

describe("shared Control Binding public-owner semantic authority", () => {
  it("distinguishes public owners (including semanticChildren-only owners) from private nested owners in runtime and authoring", () => {
    const content = mixedPublicAndPrivateDocument();
    const runtime = trackEditor(
      new Editor({
        editable: false,
        extensions: createCourseDocumentRuntimeExtensions({ composition: application.runtime }),
        content,
      }),
    );
    const authoringEnv = createCourseDocumentAuthoringEnvironment({
      composition: application.authoring,
      editable: true,
    });
    const authoring = trackEditor(
      new Editor({
        editable: true,
        extensions: getCourseDocumentAuthoringEnvironmentState(authoringEnv).extensions,
        content,
      }),
    );

    for (const editor of [runtime, authoring]) {
      // Public owners with control.owner or semanticChildren-only are public.
      expect(isControlOwnerPublicInEditor(editor, PUBLIC_GALLERY_ID)).toBe(true);
      expect(isControlOwnerPublicInEditor(editor, PUBLIC_FIGURE_ID)).toBe(true);
      expect(isControlOwnerPublicInEditor(editor, PUBLIC_AUDIO_ID)).toBe(true);
      expect(isControlOwnerPublicInEditor(editor, PUBLIC_FLASHCARD_ID)).toBe(true);
      // Public blocks without Control Definitions are still public (so registering them throws).
      expect(isControlOwnerPublicInEditor(editor, PUBLIC_MARGINALIA_ID)).toBe(true);
      expect(isControlOwnerPublicInEditor(editor, PUBLIC_TEXT_WRAP_ID)).toBe(true);
      // Public exposed children are public (so registering them as owners throws non-owner defect).
      expect(isControlOwnerPublicInEditor(editor, PUBLIC_GALLERY_ITEM_ID)).toBe(true);

      // Private nested blocks inside flashcard face, marginalia, and text_wrap_image are excluded.
      expect(isControlOwnerPublicInEditor(editor, PRIVATE_FLASHCARD_GALLERY_ID)).toBe(false);
      expect(isControlOwnerPublicInEditor(editor, PRIVATE_MARGINALIA_AUDIO_ID)).toBe(false);
      expect(isControlOwnerPublicInEditor(editor, PRIVATE_MARGINALIA_FLASHCARD_ID)).toBe(false);
      expect(isControlOwnerPublicInEditor(editor, PRIVATE_WRAP_FIGURE_ID)).toBe(false);
      expect(isControlOwnerPublicInEditor(editor, PRIVATE_WRAP_PDF_ID)).toBe(false);
    }

    runtime.destroy();
    expect(isControlOwnerPublicInEditor(runtime, PUBLIC_GALLERY_ID)).toBe(false);
  });

  it("mounts private flashcards inside marginalia in authoring and runtime without throwing while keeping public flashcards bound", async () => {
    const content = mixedPublicAndPrivateDocument();

    const authoringEnv = createCourseDocumentAuthoringEnvironment({
      composition: application.authoring,
      editable: true,
    });
    const authoring = trackEditor(
      new Editor({
        editable: true,
        extensions: getCourseDocumentAuthoringEnvironmentState(authoringEnv).extensions,
        content,
      }),
    );
    const authoringRender = render(
      <AppThemeProvider appearance="light">
        <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
          {createAuthoringMovementTestRoot(authoring, <EditorContent editor={authoring} />)}
        </CourseThemeProvider>
      </AppThemeProvider>,
    );
    const authoringRegistry = getControlBindingRegistryForEditor(authoring);
    await waitFor(() => expect(authoringRegistry.get(PUBLIC_FLASHCARD_ID)).toBeDefined());
    expect(authoringRegistry.get(PRIVATE_MARGINALIA_FLASHCARD_ID)).toBeUndefined();
    authoringRender.unmount();

    const runtime = trackEditor(
      new Editor({
        editable: false,
        extensions: createCourseDocumentRuntimeExtensions({ composition: application.runtime }),
        content,
      }),
    );
    const runtimeRender = render(
      <AppThemeProvider appearance="light">
        <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
          <ScaffoldArtifactIdentityProvider artifactId="public-control-owner-test">
            <LearnerActivityRuntimeProvider>
              <EditorContent editor={runtime} />
            </LearnerActivityRuntimeProvider>
          </ScaffoldArtifactIdentityProvider>
        </CourseThemeProvider>
      </AppThemeProvider>,
    );
    const runtimeRegistry = getControlBindingRegistryForEditor(runtime);
    await waitFor(() => expect(runtimeRegistry.get(PUBLIC_FLASHCARD_ID)).toBeDefined());
    await waitFor(() => expect(runtimeRegistry.get(PUBLIC_GALLERY_ID)).toBeDefined());
    await waitFor(() => expect(runtimeRegistry.get(PUBLIC_FIGURE_ID)).toBeDefined());
    expect(runtimeRegistry.get(PRIVATE_FLASHCARD_GALLERY_ID)).toBeUndefined();
    expect(runtimeRegistry.get(PRIVATE_MARGINALIA_AUDIO_ID)).toBeUndefined();
    expect(runtimeRegistry.get(PRIVATE_MARGINALIA_FLASHCARD_ID)).toBeUndefined();
    expect(runtimeRegistry.get(PRIVATE_WRAP_FIGURE_ID)).toBeUndefined();
    expect(runtimeRegistry.get(PRIVATE_WRAP_PDF_ID)).toBeUndefined();
    runtimeRender.unmount();
  });

  it("re-evaluates registration across transactions when an owner transitions between private and public", async () => {
    const dynamicAudioId = EmbeddedNodeIdSchema.parse("dynAudio0001");
    const editor = trackEditor(
      new Editor({
        editable: false,
        extensions: createCourseDocumentRuntimeExtensions({ composition: application.runtime }),
        content: singleAudioPlacementDocument(dynamicAudioId, "private"),
      }),
    );

    function DynamicProbe() {
      const { ownerId, registry } = usePublicControlBindingRegistry(editor, dynamicAudioId);
      useEffect(() => {
        if (!ownerId || !registry) return;
        return registry.register(validAudioStubBinding(ownerId));
      }, [ownerId, registry]);
      return null;
    }

    const rendered = render(<DynamicProbe />);
    const registry = getControlBindingRegistryForEditor(editor);

    expect(registry.get(dynamicAudioId)).toBeUndefined();

    // Move the audio_block from marginalia (private) to top-level surface (public).
    const publicDoc = editor.schema.nodeFromJSON(
      singleAudioPlacementDocument(dynamicAudioId, "public"),
    );
    editor.view.dispatch(
      editor.state.tr
        .replaceWith(0, editor.state.doc.content.size, publicDoc.content)
        .setMeta("studentGuard", "allow"),
    );
    await waitFor(() => expect(registry.get(dynamicAudioId)).toBeDefined());
    const mountedBinding = registry.get(dynamicAudioId);

    // A non-structural/in-place transaction keeps the same binding instance mounted.
    const stillPublicDoc = editor.schema.nodeFromJSON(
      singleAudioPlacementDocument(dynamicAudioId, "public"),
    );
    editor.view.dispatch(
      editor.state.tr
        .replaceWith(0, editor.state.doc.content.size, stillPublicDoc.content)
        .setMeta("studentGuard", "allow"),
    );
    expect(registry.get(dynamicAudioId)).toBe(mountedBinding);

    // Move back into marginalia (private): binding unregisters cleanly.
    const privateDoc = editor.schema.nodeFromJSON(
      singleAudioPlacementDocument(dynamicAudioId, "private"),
    );
    editor.view.dispatch(
      editor.state.tr
        .replaceWith(0, editor.state.doc.content.size, privateDoc.content)
        .setMeta("studentGuard", "allow"),
    );
    await waitFor(() => expect(registry.get(dynamicAudioId)).toBeUndefined());

    rendered.unmount();
  });

  it("preserves missing-definition, non-owner, missing/undeclared facet, target-ownership, and duplicate public invariants", () => {
    const editor = trackEditor(
      new Editor({
        editable: false,
        extensions: createCourseDocumentRuntimeExtensions({ composition: application.runtime }),
        content: mixedPublicAndPrivateDocument(),
      }),
    );
    const registry = getControlBindingRegistryForEditor(editor);

    // Public item without a Control Definition still throws.
    expect(isControlOwnerPublicInEditor(editor, PUBLIC_MARGINALIA_ID)).toBe(true);
    expect(() => registry.register({ ownerId: PUBLIC_MARGINALIA_ID })).toThrow(
      `Control owner "${PUBLIC_MARGINALIA_ID}" has no Control Definition.`,
    );

    // Public exposed child is not a semantic owner and still throws.
    expect(isControlOwnerPublicInEditor(editor, PUBLIC_GALLERY_ITEM_ID)).toBe(true);
    expect(() => registry.register({ ownerId: PUBLIC_GALLERY_ITEM_ID })).toThrow(
      `Control owner "${PUBLIC_GALLERY_ITEM_ID}" is not a current semantic owner.`,
    );

    // Public owner missing required facet still throws.
    expect(isControlOwnerPublicInEditor(editor, PUBLIC_AUDIO_ID)).toBe(true);
    expect(() => registry.register({ ownerId: PUBLIC_AUDIO_ID })).toThrow(
      `Control binding for owner "${PUBLIC_AUDIO_ID}" is missing required eventSource facet.`,
    );

    // Duplicate registration of a public owner still throws.
    const unregister = registry.register(validAudioStubBinding(PUBLIC_AUDIO_ID));
    try {
      expect(() => registry.register(validAudioStubBinding(PUBLIC_AUDIO_ID))).toThrow(
        `Duplicate Control Binding for owner "${PUBLIC_AUDIO_ID}".`,
      );
      const mounted = requirePresent(registry.get(PUBLIC_AUDIO_ID));
      expect(() =>
        mounted.stateReader?.read({
          targetId: EmbeddedNodeIdSchema.parse("foreignTgt01"),
          key: "status",
        }),
      ).toThrow(`Control target "foreignTgt01" does not belong to owner "${PUBLIC_AUDIO_ID}".`);
    } finally {
      unregister();
    }

    // Direct registry.register for a private owner still throws.
    expect(() => registry.register(validAudioStubBinding(PRIVATE_MARGINALIA_AUDIO_ID))).toThrow(
      `Control owner "${PRIVATE_MARGINALIA_AUDIO_ID}" is not public.`,
    );
  });

  it("preserves standalone registration when no Control Capability Catalogue extension is installed", async () => {
    const standaloneOwnerId = EmbeddedNodeIdSchema.parse("standalone01");
    const registry = createControlBindingRegistry({
      requireOwnerControlDefinition: () => ({
        owner: { events: [{ type: "launched", label: "Launched" }] },
      }),
      requireOwnedTargetCapabilities: () => ({
        events: [{ type: "launched", label: "Launched" }],
      }),
    });
    const StandaloneDoc = Node.create({ name: "doc", topNode: true, content: "paragraph+" });
    const StandaloneParagraph = Node.create({
      name: "paragraph",
      content: "text*",
      renderHTML: () => ["p", 0],
    });
    const StandaloneText = Node.create({ name: "text" });
    const editor = trackEditor(
      new Editor({
        editable: false,
        extensions: [
          StandaloneDoc,
          StandaloneParagraph,
          StandaloneText,
          createControlBindingRegistryStorageExtension({ getRegistry: () => registry }),
        ],
        content: {
          type: "doc",
          content: [{ type: "paragraph", content: [{ type: "text", text: "Standalone" }] }],
        },
      }),
    );

    expect(isControlOwnerPublicInEditor(editor, standaloneOwnerId)).toBe(true);

    function StandaloneProbe() {
      const { ownerId, registry: resolvedRegistry } = usePublicControlBindingRegistry(
        editor,
        standaloneOwnerId,
      );
      useEffect(() => {
        if (!ownerId || !resolvedRegistry) return;
        return resolvedRegistry.register({
          ownerId,
          eventSource: { subscribe: () => () => undefined },
        });
      }, [ownerId, resolvedRegistry]);
      return null;
    }

    const rendered = render(<StandaloneProbe />);
    await waitFor(() => expect(registry.get(standaloneOwnerId)).toBeDefined());
    rendered.unmount();
    registry.dispose();
  });
});

function trackEditor(editor: Editor): Editor {
  editors.push(editor);
  return editor;
}

function validAudioStubBinding(ownerId: EmbeddedNodeId): ControlBinding {
  return {
    ownerId,
    eventSource: { subscribe: () => () => undefined },
    stateReader: { read: () => "paused" },
    commandExecutor: {
      execute: async () => {
        throw new Error("Unused stub executor.");
      },
    },
  };
}

function singleAudioPlacementDocument(
  audioId: EmbeddedNodeId,
  placement: "public" | "private",
): JSONContent {
  const audioNode: JSONContent = {
    type: "audio_block",
    attrs: {
      id: audioId,
      data: { mode: "managed", mediaId: "dyn-audio", title: "Dynamic audio" },
    },
  };
  const content = createScaffoldDocumentContent({ mode: "page", surfaceId: SURFACE_ID });
  const surface = content.content?.[0]?.content?.find((node) => node.type === "surface");
  if (!surface) throw new Error("Expected page surface.");
  surface.content =
    placement === "public"
      ? [audioNode]
      : [
          {
            type: "marginalia",
            attrs: { id: PUBLIC_MARGINALIA_ID, data: emptyMarginaliaData() },
            content: [
              { type: "marginalia_gutter", content: [audioNode] },
              {
                type: "marginalia_main",
                content: [{ type: "paragraph", content: [{ type: "text", text: "Main" }] }],
              },
            ],
          },
        ];
  assignMissingIds(content);
  return content;
}

function mixedPublicAndPrivateDocument(): JSONContent {
  const content = createScaffoldDocumentContent({ mode: "page", surfaceId: SURFACE_ID });
  const surface = content.content?.[0]?.content?.find((node) => node.type === "surface");
  if (!surface) throw new Error("Expected page surface.");
  surface.content = [
    {
      type: GALLERY_NODE,
      attrs: { id: PUBLIC_GALLERY_ID, data: emptyGalleryData({ layout: "carousel" }) },
      content: [
        {
          type: GALLERY_ITEM_NODE,
          attrs: {
            id: PUBLIC_GALLERY_ITEM_ID,
            data: emptyGalleryItemData({
              image: { mode: "managed", mediaId: "pub-gal-1", alt: "Public 1" },
            }),
          },
        },
      ],
    },
    {
      type: ANNOTATED_FIGURE_NODE,
      attrs: {
        id: PUBLIC_FIGURE_ID,
        data: emptyAnnotatedFigureData({
          source: { mode: "managed", mediaId: "pub-fig-1" },
          alt: "Public figure",
          captionDisplay: "popover",
        }),
      },
      content: [
        { type: ANNOTATED_FIGURE_CANVAS_NODE },
        {
          type: ANNOTATED_FIGURE_LEGEND_NODE,
          content: [
            {
              type: ANNOTATED_FIGURE_ANNOTATION_NODE,
              attrs: { id: PUBLIC_FIGURE_PIN_ID, title: "Pin 1", x: 30, y: 40 },
              content: [{ type: "paragraph", content: [{ type: "text", text: "Pin 1" }] }],
            },
          ],
        },
      ],
    },
    {
      type: "audio_block",
      attrs: {
        id: PUBLIC_AUDIO_ID,
        data: { mode: "managed", mediaId: "pub-aud-1", title: "Public audio" },
      },
    },
    {
      type: FLASHCARD_NODE,
      attrs: { id: PUBLIC_FLASHCARD_ID, data: emptyFlashcardData() },
      content: [
        {
          type: FLASHCARD_CARD_NODE,
          attrs: { id: PUBLIC_FLASHCARD_CARD_ID },
          content: [
            {
              type: FLASHCARD_CARD_FRONT_NODE,
              content: [
                {
                  type: GALLERY_NODE,
                  attrs: {
                    id: PRIVATE_FLASHCARD_GALLERY_ID,
                    data: emptyGalleryData({ layout: "carousel" }),
                  },
                  content: [
                    {
                      type: GALLERY_ITEM_NODE,
                      attrs: {
                        id: createEmbeddedNodeId(),
                        data: emptyGalleryItemData({
                          image: { mode: "managed", mediaId: "prv-gal-1", alt: "Private 1" },
                        }),
                      },
                    },
                  ],
                },
              ],
            },
            {
              type: FLASHCARD_CARD_BACK_NODE,
              content: [{ type: "paragraph", content: [{ type: "text", text: "Back" }] }],
            },
          ],
        },
      ],
    },
    {
      type: "marginalia",
      attrs: { id: PUBLIC_MARGINALIA_ID, data: emptyMarginaliaData() },
      content: [
        {
          type: "marginalia_gutter",
          content: [
            {
              type: "audio_block",
              attrs: {
                id: PRIVATE_MARGINALIA_AUDIO_ID,
                data: { mode: "managed", mediaId: "prv-aud-1", title: "Private audio" },
              },
            },
          ],
        },
        {
          type: "marginalia_main",
          content: [
            {
              type: FLASHCARD_NODE,
              attrs: { id: PRIVATE_MARGINALIA_FLASHCARD_ID, data: emptyFlashcardData() },
              content: [
                {
                  type: FLASHCARD_CARD_NODE,
                  attrs: { id: createEmbeddedNodeId() },
                  content: [
                    {
                      type: FLASHCARD_CARD_FRONT_NODE,
                      content: [{ type: "paragraph", content: [{ type: "text", text: "Q" }] }],
                    },
                    {
                      type: FLASHCARD_CARD_BACK_NODE,
                      content: [{ type: "paragraph", content: [{ type: "text", text: "A" }] }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      type: TEXT_WRAP_IMAGE_NODE,
      attrs: {
        id: PUBLIC_TEXT_WRAP_ID,
        data: emptyTextWrapImageData({
          source: { mode: "managed", mediaId: "pub-wrap-1" },
          alt: "Wrap",
        }),
      },
      content: [
        {
          type: TEXT_WRAP_IMAGE_BODY_NODE,
          content: [
            {
              type: ANNOTATED_FIGURE_NODE,
              attrs: {
                id: PRIVATE_WRAP_FIGURE_ID,
                data: emptyAnnotatedFigureData({
                  source: { mode: "managed", mediaId: "prv-fig-1" },
                  alt: "Private figure",
                  captionDisplay: "popover",
                }),
              },
              content: [
                { type: ANNOTATED_FIGURE_CANVAS_NODE },
                {
                  type: ANNOTATED_FIGURE_LEGEND_NODE,
                  content: [
                    {
                      type: ANNOTATED_FIGURE_ANNOTATION_NODE,
                      attrs: { id: createEmbeddedNodeId(), title: "Private Pin", x: 50, y: 50 },
                      content: [
                        { type: "paragraph", content: [{ type: "text", text: "Private" }] },
                      ],
                    },
                  ],
                },
              ],
            },
            {
              type: "pdf_embed",
              attrs: {
                id: PRIVATE_WRAP_PDF_ID,
                data: { mode: "managed", mediaId: "prv-pdf-1", title: "Private PDF" },
              },
            },
          ],
        },
      ],
    },
  ];
  assignMissingIds(content);
  return content;
}

function assignMissingIds(node: JSONContent): void {
  if (node.type && node.type !== "doc" && node.type !== "text") {
    node.attrs ??= {};
    if (typeof node.attrs["id"] !== "string" || node.attrs["id"].length === 0) {
      node.attrs["id"] = createEmbeddedNodeId();
    }
  }
  for (const child of node.content ?? []) {
    assignMissingIds(child);
  }
}

function requirePresent<T>(value: T): NonNullable<T> {
  if (value === undefined || value === null)
    throw new Error("Expected fixture value to be present");
  return value;
}
