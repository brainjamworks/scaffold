import type { Editor as TiptapEditor, JSONContent } from "@tiptap/core";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { EmbeddedNodeId } from "@scaffold/contracts";
import {
  getCourseDocumentAuthoringEnvironmentState,
  type CourseDocumentAuthoringEnvironment,
} from "@/composition/authoring/create-authoring-composition";
import { type CourseDocumentAuthoringMount } from "@/document/authoring/prepared-authoring-mount";
import { type PreparedScaffoldArtifactValue } from "@/document/authoring/prepare-scaffold-artifact-for-authoring";
import type { UnavailableContentRef } from "@/document/model/establishment";
import { projectCourseStructure } from "@/document/model/course-structure";
import { resolveDocumentItemSurfaceId } from "@/document/model/document-tree";
import { getDocumentTreeForEditor } from "@/document/authoring/document-tree";
import { getEditorNavigationForEditor } from "@/document/authoring/editor-navigation";
import { presentCopyActivityDiagnostic } from "@/document/authoring/activity-copy-commands";
import {
  bindClipboardMedia,
  subscribeStructuralClipboardDiagnostics,
} from "@/document/authoring/structural-clipboard-policy";
import { cn } from "@/lib/cn";
import { OverlayBoundary } from "@/ui/overlays/OverlayBoundary";
import {
  useAppNotifications,
  type AppNotificationId,
} from "@/ui/components/app/AppNotifications/AppNotifications";
import { buildCompilationSnapshot } from "@/authoring/publication/build-compilation-snapshot";
import {
  prepareLearnerContent,
  resolveLearnerPublicationDestination,
} from "@/authoring/publication/prepare-learner-content";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import { ScaffoldUnavailableAgentIntegration } from "@/editor/shell/agent/ScaffoldUnavailableAgentIntegration";
import type {
  EditorShellDockLayoutResult,
  EditorShellDockSide,
} from "@/editor/shell/chrome/EditorShell";
import { Header } from "@/editor/shell/chrome/Header";
import { useShellLayout, useShellLayoutStore } from "@/editor/shell/layout/ShellLayoutProvider";
import { SurfaceWorkspacesPanel } from "@/editor/shell/workspaces/SurfaceWorkspacesPanel";
import { useMeasuredHeaderHeight } from "@/editor/shell/chrome/use-measured-header-height";
import { Toolbar } from "@/editor/shell/chrome/Toolbar";
import { DocumentOutlineHost } from "@/editor/shell/outline/DocumentOutlineHost";

import { ContentAuthorHost } from "./ContentAuthorHost";
import { AuthoringDocumentBlockStrip } from "./AuthoringDocumentChrome";
import { AuthoringHeaderActions } from "./AuthoringHeaderActions";
import type { AuthoringSaveResult } from "./authoring-save-controller";
import { useAuthoringDocument } from "./use-authoring-document";
import { type AuthorPreviewPreparationInput } from "./author-preview-session-controller";
import { prepareAuthorPreview, type AuthorPreviewHostServices } from "./author-preview-preparation";
import { AuthorPreviewStage, loadAuthorPreviewRuntimeModule } from "./AuthorPreviewStage";
import type {
  ScaffoldAuthoringAppSessionContentProps,
  ScaffoldLearnerPreviewContent,
} from "./scaffold-authoring-app-props";
import { useAuthorPreview } from "./use-author-preview";
import { useAuthoringPublication } from "./use-authoring-publication";
import { useAuthoringSave } from "./use-authoring-save";
import { authoringSaveFailureMessage, useAuthoringSaveLabel } from "./use-authoring-save-label";
import "./ScaffoldAuthoringApp.css";

const INITIAL_DOCK_LAYOUT: EditorShellDockLayoutResult = {
  leftPresentation: "inline",
  rightPresentation: "inline",
  activeOverlaySide: null,
  hiddenOverlaySide: null,
  canFitBothInline: true,
  canFitLeftInline: true,
  canFitRightInline: true,
};

function restoreFocusIfUnassigned(target: HTMLButtonElement | null): void {
  if (!target?.isConnected) return;
  const activeElement = target.ownerDocument.activeElement;
  if (
    activeElement &&
    activeElement !== target.ownerDocument.body &&
    activeElement !== target.ownerDocument.documentElement
  ) {
    return;
  }
  target.focus({ preventScroll: true });
}

export interface AuthoringSessionProps extends ScaffoldAuthoringAppSessionContentProps {
  readonly activeAuthoringMount: CourseDocumentAuthoringMount;
  readonly authoringEnvironment: CourseDocumentAuthoringEnvironment;
  readonly readyArtifact: PreparedScaffoldArtifactValue;
}

export function AuthoringSession({
  application,
  applicationColorMode,
  applicationElement,
  initialSavedArtifactRevision,
  services,
  hostHeaderActions,
  titleInputRef,
  onAgentClose,
  enablePreview = true,
  onPreviewChange,
  onPreviewContentChange,
  createPreviewServices,
  scrollModel = "page",
  mainClassName,
  toggleApplicationColorMode,
  workspaceClassName,
  activeAuthoringMount,
  authoringEnvironment,
  readyArtifact,
}: AuthoringSessionProps) {
  const appNotifications = useAppNotifications();
  const contentSessionSource = readyArtifact.id;
  const authoringDocument = useAuthoringDocument({
    source: contentSessionSource,
    artifact: readyArtifact,
  });
  const save = useAuthoringSave({
    document: authoringDocument,
    persistence: services.artifactPersistence,
  });
  const saveController = save.status === "ready" ? save.controller : null;
  const saveState = useAuthoringSaveLabel(save);
  const courseTheme = authoringDocument.theme;
  const editor = authoringDocument.editor;
  const title = authoringDocument.title;
  const outlineOpen = useShellLayout((state) => state.leftDock) === "outline";
  const resolvedAgentOpen = useShellLayout((state) => state.rightDock) === "agent";
  const surfaceWorkspaceRequest = useShellLayout((state) => state.bottomPanel);
  const [workspaceSelection, setWorkspaceSelection] = useState({
    source: contentSessionSource,
    open: Boolean(surfaceWorkspaceRequest),
    surfaceId: surfaceWorkspaceRequest?.surfaceId ?? null,
  });
  if (
    workspaceSelection.source !== contentSessionSource ||
    workspaceSelection.open !== Boolean(surfaceWorkspaceRequest)
  ) {
    setWorkspaceSelection({
      source: contentSessionSource,
      open: Boolean(surfaceWorkspaceRequest),
      surfaceId: surfaceWorkspaceRequest?.surfaceId ?? null,
    });
  }
  const layoutStore = useShellLayoutStore();
  const toggleLeftDock = useCallback(
    (...args: Parameters<ReturnType<typeof layoutStore.getState>["toggleLeftDock"]>) =>
      layoutStore.getState().toggleLeftDock(...args),
    [layoutStore],
  );
  const toggleRightDock = useCallback(
    (...args: Parameters<ReturnType<typeof layoutStore.getState>["toggleRightDock"]>) =>
      layoutStore.getState().toggleRightDock(...args),
    [layoutStore],
  );
  const setLeftDock = useCallback(
    (...args: Parameters<ReturnType<typeof layoutStore.getState>["setLeftDock"]>) =>
      layoutStore.getState().setLeftDock(...args),
    [layoutStore],
  );
  const setRightDock = useCallback(
    (...args: Parameters<ReturnType<typeof layoutStore.getState>["setRightDock"]>) =>
      layoutStore.getState().setRightDock(...args),
    [layoutStore],
  );
  const closeSurfaceWorkspace = useCallback(
    (...args: Parameters<ReturnType<typeof layoutStore.getState>["closeBottomPanel"]>) =>
      layoutStore.getState().closeBottomPanel(...args),
    [layoutStore],
  );
  const enterPreviewLayout = useCallback(
    (...args: Parameters<ReturnType<typeof layoutStore.getState>["enterPreview"]>) =>
      layoutStore.getState().enterPreview(...args),
    [layoutStore],
  );
  const outlineToggleRef = useRef<HTMLButtonElement | null>(null);
  const agentToggleRef = useRef<HTMLButtonElement | null>(null);
  const [dockLayout, setDockLayout] = useState<EditorShellDockLayoutResult>(INITIAL_DOCK_LAYOUT);
  const dockLayoutRef = useRef<EditorShellDockLayoutResult>(INITIAL_DOCK_LAYOUT);
  const [dockActivation, setDockActivation] = useState<{
    readonly side: EditorShellDockSide;
    readonly prevOutlineOpen: boolean;
    readonly prevAgentOpen: boolean;
  }>(() => ({
    side: resolvedAgentOpen && !outlineOpen ? "right" : "left",
    prevOutlineOpen: outlineOpen,
    prevAgentOpen: resolvedAgentOpen,
  }));

  let lastActivatedDockSide = dockActivation.side;
  if (
    dockActivation.prevOutlineOpen !== outlineOpen ||
    dockActivation.prevAgentOpen !== resolvedAgentOpen
  ) {
    if (
      resolvedAgentOpen &&
      !dockActivation.prevAgentOpen &&
      !(outlineOpen && !dockActivation.prevOutlineOpen)
    ) {
      lastActivatedDockSide = "right";
    } else if (outlineOpen && !dockActivation.prevOutlineOpen) {
      lastActivatedDockSide = "left";
    } else if (outlineOpen && !resolvedAgentOpen) {
      lastActivatedDockSide = "left";
    } else if (resolvedAgentOpen && !outlineOpen) {
      lastActivatedDockSide = "right";
    }
    setDockActivation({
      side: lastActivatedDockSide,
      prevOutlineOpen: outlineOpen,
      prevAgentOpen: resolvedAgentOpen,
    });
  }

  const activateDockSide = useCallback((side: EditorShellDockSide) => {
    setDockActivation((current) => (current.side === side ? current : { ...current, side }));
  }, []);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  useMeasuredHeaderHeight(headerRef, mainRef);
  const resolvedArtifactId = readyArtifact.id;
  const providerPorts = useMemo(
    () => ({
      media: services.media ?? null,
    }),
    [services.media],
  );

  const preparePreviewLearnerContent = useCallback(
    (document: Parameters<typeof prepareLearnerContent>[0]) => {
      const environmentState = getCourseDocumentAuthoringEnvironmentState(authoringEnvironment);
      return prepareLearnerContent(document, {
        capabilities: environmentState.capabilities,
        authoringSchema: environmentState.schema,
        destination: resolveLearnerPublicationDestination(undefined, application.runtime),
      });
    },
    [application.runtime, authoringEnvironment],
  );
  const preparePublicationLearnerContent = useCallback(
    (document: Parameters<typeof prepareLearnerContent>[0]) => {
      const environmentState = getCourseDocumentAuthoringEnvironmentState(authoringEnvironment);
      return prepareLearnerContent(document, {
        capabilities: environmentState.capabilities,
        authoringSchema: environmentState.schema,
        destination: resolveLearnerPublicationDestination(
          services.learnerPublication.destination,
          application.runtime,
        ),
      });
    },
    [application.runtime, authoringEnvironment, services.learnerPublication],
  );
  const buildCapturedCompilationSnapshot = useCallback(
    (document: Parameters<typeof buildCompilationSnapshot>[0], revision: number) =>
      buildCompilationSnapshot(
        document,
        revision,
        getCourseDocumentAuthoringEnvironmentState(authoringEnvironment).schema,
        application.authoring.documentTree,
      ),
    [application.authoring.documentTree, authoringEnvironment],
  );

  const publication = useAuthoringPublication({
    document: authoringDocument,
    saving: saveController,
    publication: services.learnerPublication,
    initialSavedArtifactRevision,
    prepareLearnerContent: preparePublicationLearnerContent,
    buildCompilationSnapshot: buildCapturedCompilationSnapshot,
  });
  const publicationController = publication.status === "ready" ? publication.controller : null;
  const publicationSnapshot = publication.status === "ready" ? publication.snapshot : null;
  const publicationNotificationsRef = useRef<{
    controller: NonNullable<typeof publicationController>;
    ids: Set<AppNotificationId>;
    currentId: AppNotificationId | null;
  } | null>(null);
  useLayoutEffect(() => {
    if (!publicationController) return;
    const owner = {
      controller: publicationController,
      ids: new Set<AppNotificationId>(),
      currentId: null,
    };
    publicationNotificationsRef.current = owner;
    return () => {
      publicationNotificationsRef.current = null;
      for (const id of owner.ids) appNotifications.dismiss(id);
    };
  }, [appNotifications, publicationController]);

  useEffect(() => {
    if (editor) {
      return bindClipboardMedia(editor, services.media ?? null, {
        documentKey: resolvedArtifactId,
      });
    }
  }, [editor, resolvedArtifactId, services.media]);

  useEffect(() => {
    if (!editor) return;
    return subscribeStructuralClipboardDiagnostics(editor, (diagnostic) => {
      const feedback = presentCopyActivityDiagnostic(diagnostic);
      appNotifications.notify("error", feedback.title, {
        description: feedback.description,
      });
    });
  }, [appNotifications, editor]);

  const handleEditorReady = useCallback(
    (nextEditor: TiptapEditor) => {
      authoringDocument.setEditor(nextEditor);
    },
    [authoringDocument],
  );

  const handleDocumentError = useCallback(
    (failure: Parameters<typeof authoringDocument.reportDocumentError>[0]) => {
      authoringDocument.reportDocumentError(failure);
      const notifications = publicationNotificationsRef.current;
      if (notifications) notifications.currentId = null;
    },
    [authoringDocument],
  );

  const saveNow = useCallback((): Promise<AuthoringSaveResult> => {
    authoringDocument.capture();
    if (!saveController) {
      return Promise.reject(new Error("Scaffold authoring save controller is not ready."));
    }
    return saveController.saveNow();
  }, [authoringDocument, saveController]);

  const handleCanonicalUpdate = useCallback(
    (
      content: JSONContent,
      _unavailableContent: readonly UnavailableContentRef[],
      sourceDocument: object,
    ) => {
      authoringDocument.acceptCanonicalUpdate(content, sourceDocument);
      const notifications = publicationNotificationsRef.current;
      if (notifications) notifications.currentId = null;
    },
    [authoringDocument],
  );

  const handleEditorChange = useCallback(
    (nextEditor: TiptapEditor) => {
      queueMicrotask(() => {
        authoringDocument.setEditor(nextEditor);
      });
    },
    [authoringDocument],
  );

  const prepareAuthorPreviewSession = useCallback(
    (input: AuthorPreviewPreparationInput, retainedServices: AuthorPreviewHostServices | null) => {
      if (!activeAuthoringMount) {
        throw new Error("Author Preview requires an active authoring mount.");
      }
      return prepareAuthorPreview(
        input,
        {
          prepareLearnerContent: preparePreviewLearnerContent,
          buildCompilationSnapshot: buildCapturedCompilationSnapshot,
          ...(createPreviewServices ? { createServices: createPreviewServices } : {}),
          fallbackServices: services,
          loadRuntimeModule: loadAuthorPreviewRuntimeModule,
        },
        retainedServices,
      );
    },
    [
      activeAuthoringMount,
      buildCapturedCompilationSnapshot,
      createPreviewServices,
      preparePreviewLearnerContent,
      services,
    ],
  );
  const authorPreview = useAuthorPreview({
    document: authoringDocument,
    prepare: prepareAuthorPreviewSession,
  });
  const authorPreviewSession = authorPreview.status === "ready" ? authorPreview.session : null;
  const authorPreviewSnapshot = authorPreview.status === "ready" ? authorPreview.snapshot : null;
  const activeAuthorPreview =
    authorPreviewSnapshot &&
    (authorPreviewSnapshot.status === "preview" ||
      authorPreviewSnapshot.status === "refreshing" ||
      authorPreviewSnapshot.status === "refresh-failed")
      ? authorPreviewSnapshot.active
      : null;
  const preview = activeAuthorPreview !== null;
  const previewEntryPending = authorPreviewSnapshot?.status === "entering";
  const previewFailure =
    authorPreviewSnapshot?.status === "editing"
      ? authorPreviewSnapshot.failure
      : authorPreviewSnapshot?.status === "refresh-failed"
        ? authorPreviewSnapshot.failure
        : null;
  const previousPreviewEntryRef = useRef<number | null>(null);
  useEffect(() => {
    const entryId = activeAuthorPreview?.entryId ?? null;
    if (entryId !== null && previousPreviewEntryRef.current === null) {
      enterPreviewLayout();
      onPreviewChange?.(true);
    } else if (entryId === null && previousPreviewEntryRef.current !== null) {
      onPreviewChange?.(false);
    }
    previousPreviewEntryRef.current = entryId;
  }, [activeAuthorPreview?.entryId, enterPreviewLayout, onPreviewChange]);
  const previousPreviewContentRef = useRef<ScaffoldLearnerPreviewContent | null | undefined>(
    undefined,
  );
  useEffect(() => {
    const content = activeAuthorPreview?.content ?? null;
    if (
      previousPreviewContentRef.current !== undefined &&
      previousPreviewContentRef.current !== content
    ) {
      onPreviewContentChange?.(content);
    } else if (previousPreviewContentRef.current === undefined && content !== null) {
      onPreviewContentChange?.(content);
    }
    previousPreviewContentRef.current = content;
  }, [activeAuthorPreview?.content, onPreviewContentChange]);

  const handlePreviewToggle = useCallback(() => {
    if (preview || previewEntryPending) {
      authorPreviewSession?.exit();
      return;
    }

    if (!editor || !activeAuthoringMount || !authorPreviewSession) return;
    const captured = authoringDocument.capture();
    if (captured.isErr()) return;
    const currentContent = toJsonDocument(captured.value.artifact.content);
    const structure = projectCourseStructure(currentContent);
    if (!structure) {
      throw new Error("Author Preview requires a valid Course Structure.");
    }
    const documentTree = structure.kind === "slideshow" ? getDocumentTreeForEditor(editor) : null;
    const editorSelection =
      structure.kind === "slideshow"
        ? getEditorNavigationForEditor(editor).getSelectionSnapshot()
        : null;
    const selectedSurfaceId =
      editorSelection?.selectedId && documentTree && structure.kind === "slideshow"
        ? resolveDocumentItemSurfaceId(
            editorSelection.selectedId,
            documentTree.getSnapshot(),
            structure,
          )
        : null;
    const workspaceSurfaceId = workspaceSelection.surfaceId;
    const surfaceId =
      (workspaceSurfaceId && structure.surfaceById[workspaceSurfaceId]
        ? workspaceSurfaceId
        : selectedSurfaceId) ?? structure.surfaceIds[0];
    if (!surfaceId) {
      throw new Error("Author Preview requires at least one Surface.");
    }
    void authorPreviewSession.enter(captured.value, surfaceId);
  }, [
    activeAuthoringMount,
    authorPreviewSession,
    editor,
    preview,
    previewEntryPending,
    authoringDocument,
    workspaceSelection.surfaceId,
  ]);

  const handleWorkspaceSurfaceChanged = useCallback(
    (surfaceId: EmbeddedNodeId) => {
      setWorkspaceSelection((selection) => ({ ...selection, surfaceId }));
      if (preview) void authorPreviewSession?.showSurface(surfaceId);
    },
    [authorPreviewSession, preview],
  );

  const publishNow = useCallback(async (): Promise<boolean> => {
    const owner = publicationNotificationsRef.current;
    if (!owner || owner.controller !== publicationController) return false;
    const result = await owner.controller.publish();
    if (publicationNotificationsRef.current !== owner) return false;

    const notifyPublicationOutcome = (
      intent: "success" | "error",
      message: string,
      description: string,
    ) => {
      const options = { description, announce: false };
      if (owner.currentId) {
        appNotifications.update(owner.currentId, intent, message, options);
      } else {
        owner.currentId = appNotifications.notify(intent, message, options);
        owner.ids.add(owner.currentId);
      }
    };

    if (result.isErr()) {
      if (
        result.error.reason === "publication-failed" ||
        result.error.reason === "publication-not-activated"
      ) {
        notifyPublicationOutcome("error", "Publication failed", "Try again.");
      }
      return false;
    }
    notifyPublicationOutcome(
      "success",
      "Publication complete",
      "This version is now live for learners.",
    );
    return true;
  }, [appNotifications, publicationController]);

  const handleDockLayoutChange = useCallback((layout: EditorShellDockLayoutResult) => {
    dockLayoutRef.current = layout;
    setDockLayout((current) =>
      current.leftPresentation === layout.leftPresentation &&
      current.rightPresentation === layout.rightPresentation &&
      current.activeOverlaySide === layout.activeOverlaySide &&
      current.hiddenOverlaySide === layout.hiddenOverlaySide &&
      current.canFitBothInline === layout.canFitBothInline &&
      current.canFitLeftInline === layout.canFitLeftInline &&
      current.canFitRightInline === layout.canFitRightInline
        ? current
        : layout,
    );
  }, []);

  const handleOutlineToggle = useCallback(() => {
    if (outlineOpen && dockLayoutRef.current.hiddenOverlaySide === "left") {
      activateDockSide("left");
      return;
    }
    if (!outlineOpen) {
      activateDockSide("left");
      if (!dockLayoutRef.current.canFitBothInline && resolvedAgentOpen) {
        setRightDock(null);
      }
    }
    toggleLeftDock("outline");
  }, [activateDockSide, outlineOpen, resolvedAgentOpen, setRightDock, toggleLeftDock]);

  const handleAgentToggle = useCallback(() => {
    if (resolvedAgentOpen && dockLayoutRef.current.hiddenOverlaySide === "right") {
      activateDockSide("right");
      return;
    }
    if (!resolvedAgentOpen) {
      activateDockSide("right");
      if (!dockLayoutRef.current.canFitBothInline && outlineOpen) {
        setLeftDock(null);
      }
    }
    toggleRightDock("agent");
  }, [activateDockSide, outlineOpen, resolvedAgentOpen, setLeftDock, toggleRightDock]);

  const handleAgentClose = useCallback(() => {
    const surfacesHiddenOutlineOverlay =
      dockLayoutRef.current.hiddenOverlaySide === "left" && !dockLayoutRef.current.canFitLeftInline;
    setRightDock(null);
    onAgentClose?.();
    if (!surfacesHiddenOutlineOverlay) {
      requestAnimationFrame(() => {
        restoreFocusIfUnassigned(agentToggleRef.current);
      });
    }
  }, [onAgentClose, setRightDock]);

  const handleOutlineClose = useCallback(() => {
    const surfacesHiddenAgentOverlay =
      dockLayoutRef.current.hiddenOverlaySide === "right" &&
      !dockLayoutRef.current.canFitRightInline;
    setLeftDock(null);
    if (!surfacesHiddenAgentOverlay) {
      requestAnimationFrame(() => {
        restoreFocusIfUnassigned(outlineToggleRef.current);
      });
    }
  }, [setLeftDock]);

  const renderAuthoringNavigatorDock = useCallback(
    (editorInstance: TiptapEditor) => (
      <DocumentOutlineHost editor={editorInstance} onClose={handleOutlineClose} />
    ),
    [handleOutlineClose],
  );

  const renderLeftRail = useCallback(
    (editorInstance: TiptapEditor) => <Toolbar editor={editorInstance} />,
    [],
  );
  const renderRightRail = useCallback(
    (editorInstance: TiptapEditor) => <AuthoringDocumentBlockStrip editor={editorInstance} />,
    [],
  );

  const publishState = publicationSnapshot?.publishState ?? "loading";
  const outlineVisible =
    outlineOpen && (!resolvedAgentOpen || dockLayout.hiddenOverlaySide !== "left");
  const agentVisible =
    resolvedAgentOpen && (!outlineOpen || dockLayout.hiddenOverlaySide !== "right");
  const appHeaderActions = (
    <AuthoringHeaderActions
      publication={publicationSnapshot}
      publishOwner={publicationController}
      title={title}
      theme={{
        course: courseTheme,
        editor,
        colorMode: applicationColorMode,
        registries: application.courseThemes,
      }}
      status={{
        save: saveState,
        publish: publishState,
        outlineOpen: outlineVisible,
        agentOpen: agentVisible,
        preview,
        previewEntryPending,
        previewEntryAllowed:
          authorPreviewSession !== null &&
          editor !== null &&
          authoringDocument.getSnapshot().status !== "invalid",
        previewFailure,
        previewEnabled: enablePreview,
      }}
      actions={{
        saveNow,
        changeTheme: () => {
          if (!editor) return;
          authoringDocument.setEditor(editor);
        },
        toggleColorMode: toggleApplicationColorMode,
        toggleOutline: handleOutlineToggle,
        toggleAgent: handleAgentToggle,
        togglePreview: handlePreviewToggle,
        publish: publishNow,
        retryPublicationStatus: () => {
          void publicationController?.retryStatus();
        },
      }}
      outlineToggleRef={outlineToggleRef}
      agentToggleRef={agentToggleRef}
      {...(hostHeaderActions ? { hostHeaderActions } : {})}
    />
  );

  const stagePreview =
    activeAuthorPreview && authorPreviewSession ? (
      <AuthorPreviewStage
        active={activeAuthorPreview}
        executionEnabled={authorPreviewSnapshot?.status === "preview"}
        artifactId={readyArtifact.id}
        title={title}
        mode={readyArtifact.mode}
        composition={application.runtime}
        hostColorMode={applicationColorMode}
        session={authorPreviewSession}
      />
    ) : null;
  return (
    <OverlayBoundary container={applicationElement} kind="viewport">
      <div ref={headerRef}>
        <Header
          title={title}
          titleInputRef={titleInputRef}
          onTitleChange={(nextTitle) => {
            authoringDocument.setTitle(nextTitle);
            const notifications = publicationNotificationsRef.current;
            if (notifications) notifications.currentId = null;
          }}
          brandSurface={applicationColorMode}
          saveOwner={saveController}
          saveState={saveState}
          saveFailureMessage={authoringSaveFailureMessage(save)}
          actions={appHeaderActions}
        />
      </div>

      <main ref={mainRef} className={cn("sc-scaffold-authoring-main", mainClassName)}>
        <div
          className={cn("sc-scaffold-authoring-workspace", workspaceClassName)}
          data-preview-mode={activeAuthorPreview ? readyArtifact.mode : undefined}
        >
          <ScaffoldServicesProvider ports={providerPorts}>
            <ContentAuthorHost
              agentIntegration={ScaffoldUnavailableAgentIntegration}
              {...(outlineOpen && !preview
                ? { authoringNavigatorDock: renderAuthoringNavigatorDock }
                : {})}
              artifactId={resolvedArtifactId}
              mount={activeAuthoringMount}
              courseAppearance={applicationColorMode}
              onChange={handleEditorChange}
              onEditorReady={handleEditorReady}
              onDocumentError={handleDocumentError}
              onUpdate={handleCanonicalUpdate}
              agentOpen={!preview && resolvedAgentOpen}
              onAgentClose={handleAgentClose}
              onNavigatorDockClose={handleOutlineClose}
              activeOverlayDock={lastActivatedDockSide}
              onDockLayoutChange={handleDockLayoutChange}
              scrollModel={scrollModel}
              leftRail={renderLeftRail}
              rightRail={renderRightRail}
              {...(stagePreview ? { stagePreview } : {})}
              {...(editor &&
              readyArtifact.mode === "slideshow" &&
              surfaceWorkspaceRequest &&
              authorPreviewSession
                ? {
                    bottomWorkspace: (
                      <SurfaceWorkspacesPanel
                        key={contentSessionSource}
                        {...(resolvedArtifactId
                          ? {
                              heightStorageKey: `sc-editor-bottom-panel-height:${resolvedArtifactId}`,
                            }
                          : {})}
                        editor={editor}
                        previewTransport={authorPreviewSession.transport}
                        previewReports={authorPreviewSession.reports}
                        previewActive={preview}
                        onPreviewRequired={() =>
                          appNotifications.notify("info", "Switch to Preview to test this.")
                        }
                        onSurfaceChanged={handleWorkspaceSurfaceChanged}
                        request={surfaceWorkspaceRequest}
                        onClose={closeSurfaceWorkspace}
                      />
                    ),
                  }
                : {})}
            />
          </ScaffoldServicesProvider>
        </div>
      </main>
    </OverlayBoundary>
  );
}

function toJsonDocument(content: unknown): JSONContent {
  if (content && typeof content === "object" && !Array.isArray(content)) {
    return content as JSONContent;
  }
  return { type: "doc", content: [] };
}
