import { ArrowLeftIcon as ArrowLeft, XIcon as X } from "@phosphor-icons/react";
import type { Editor } from "@tiptap/core";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import {
  DocumentTreeViewController,
  getDocumentTreeForEditor,
  useDocumentTreeSnapshot,
} from "@/document/authoring/document-tree";
import { getEditorNavigationForEditor } from "@/document/authoring/editor-navigation";
import {
  captureLayerAuthoringDestination,
  renameLayer,
} from "@/document/authoring/layers/layer-authoring-commands";
import { setSemanticLabelChecked } from "@/document/model/commands/semantic-label";
import { LAYER_NODE_TYPE } from "@/document/model/nodes/structural-node-types";
import type { SurfaceId } from "@/document/model/course-structure";
import {
  normalizeAuthoredSemanticLabel,
  readAuthoredSemanticLabel,
} from "@/document/model/document-tree/semantic-labels";
import {
  registerAuthoringInteractionHost,
  resolveAuthoringInteractionRoot,
} from "@/editor/interactions/dom/authoring-root";
import { createViewportCoordinateSpace } from "@/editor/interactions/drag/dom/dom-coordinate-space";
import { InteractionTargetKind } from "@/editor/interactions/targets/model/interaction-owner-state";
import { getInteractionFacadeStoreForEditor } from "@/editor/interactions/targets/prosemirror/facade/interaction-facade-storage";
import { InteractionDragEnvironmentProvider } from "@/editor/interactions/drag/react/interaction-drag-environment";
import { createAuthoringNodeTarget } from "@/editor/prosemirror/authoring-target";
import {
  deleteSurface,
  duplicateSurface,
} from "@/editor/surfaces/authoring/commands/surface-document-commands";
import { IconButton } from "@/ui/components/IconButton/IconButton";
import { Button } from "@/ui/components/Button/Button";
import { OverlayBoundary } from "@/ui/overlays/OverlayBoundary";
import { useOverlayBoundary } from "@/ui/overlays/portal-host-context";
import { iconSm } from "@/ui/tokens/icon-sizes";

import {
  DocumentOutline,
  DocumentOutlineRowViewport,
  type DocumentOutlineAuthoringPort,
} from "./DocumentOutline";
import { createCourseOutlineStructureAuthoringPort } from "./course-outline-structure-authoring";
import type {
  DocumentNavigatorNavigation,
  DocumentNavigatorSurfaceActionPort,
} from "./document-navigator/DocumentNavigator";

export interface DocumentOutlineHostProps {
  readonly editor: Editor;
  readonly onClose: () => void;
}

export function DocumentOutlineHost({ editor, onClose }: DocumentOutlineHostProps) {
  const applicationOverlayBoundary = useOverlayBoundary();
  const tree = getDocumentTreeForEditor(editor);
  const navigation = getEditorNavigationForEditor(editor);
  const treeSnapshot = useDocumentTreeSnapshot(editor);
  const authoring = useMemo(() => createDocumentOutlineAuthoringPort(editor), [editor]);
  const structureAuthoring = useMemo(
    () => createCourseOutlineStructureAuthoringPort(editor),
    [editor],
  );
  const surfaceActions = useMemo(() => createDocumentNavigatorSurfaceActionPort(editor), [editor]);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [dragRoot, setDragRoot] = useState<HTMLDivElement | null>(null);
  const coordinateSpace = useMemo(
    () =>
      dragRoot
        ? createViewportCoordinateSpace({
            getRoot: () => dragRoot,
            ownerDocument: dragRoot.ownerDocument,
          })
        : null,
    [dragRoot],
  );
  const [outlineView, setOutlineView] = useState<{
    readonly controller: DocumentTreeViewController;
    readonly viewport: DocumentOutlineRowViewport;
  } | null>(null);
  const [documentNavigatorNavigation, setDocumentNavigatorNavigation] =
    useState<DocumentNavigatorNavigation>({ kind: "overview" });
  const isSlideshow = treeSnapshot.mode === "slideshow";
  const overviewLabel = isSlideshow ? "Course overview" : "Page overview";

  const attachHost = useCallback(
    (element: HTMLElement | null) => {
      setHost(element);
      if (!element) return;
      const viewport = new DocumentOutlineRowViewport();
      const controller = new DocumentTreeViewController({
        tree,
        navigation,
        origin: "document-outline",
        viewport,
      });
      setOutlineView({ controller, viewport });
      return () => {
        controller.destroy();
        viewport.destroy();
        setOutlineView(null);
        setHost(null);
      };
    },
    [navigation, tree],
  );

  useEffect(() => {
    if (!host) return;
    return registerAuthoringInteractionHost(resolveAuthoringInteractionRoot(editor.view.dom), host);
  }, [editor, host]);

  return (
    <aside
      ref={attachHost}
      aria-label="Document Outline"
      className="sc-authoring-outline-dock"
      data-testid="authoring-outline-dock"
    >
      <header className="sc-authoring-outline-dock-header">
        {documentNavigatorNavigation.kind === "surface-structure" ? (
          <Button
            aria-label={`Back to ${overviewLabel}`}
            className="sc-authoring-outline-dock-back"
            size="sm"
            type="button"
            variant="ghost"
            onClick={documentNavigatorNavigation.returnToOverview}
          >
            <ArrowLeft aria-hidden size={iconSm} />
            {overviewLabel}
          </Button>
        ) : (
          <h2 className="sc-authoring-outline-dock-title">{overviewLabel}</h2>
        )}
        <IconButton
          aria-label="Close Document Outline"
          size="md"
          type="button"
          variant="ghost"
          onClick={onClose}
        >
          <X aria-hidden size={iconSm} />
        </IconButton>
      </header>
      <div ref={setDragRoot} className="sc-authoring-outline-dock-scroll">
        <OverlayBoundary container={host} collisionBoundary={host} kind="viewport">
          <OutlineDragEnvironment coordinateRoot={dragRoot} coordinateSpace={coordinateSpace}>
            {outlineView ? (
              <DocumentOutline
                {...(applicationOverlayBoundary.status === "unscoped"
                  ? {}
                  : { sectionDialogOverlayBoundary: applicationOverlayBoundary })}
                sectionDialogInteractionOwnerRoot={resolveAuthoringInteractionRoot(editor.view.dom)}
                authoring={authoring}
                navigation={navigation}
                tree={tree}
                onDocumentNavigatorNavigationChange={setDocumentNavigatorNavigation}
                structureAuthoring={structureAuthoring}
                surfaceActions={surfaceActions}
                viewController={outlineView.controller}
                viewport={outlineView.viewport}
              />
            ) : null}
          </OutlineDragEnvironment>
        </OverlayBoundary>
      </div>
    </aside>
  );
}

export function createDocumentNavigatorSurfaceActionPort(
  editor: Editor,
): DocumentNavigatorSurfaceActionPort {
  return Object.freeze({
    openSettings(surfaceId: SurfaceId) {
      if (editor.isDestroyed) return false;
      return getInteractionFacadeStoreForEditor(editor)
        .getState()
        .commands.openSettings({ kind: InteractionTargetKind.Surface, id: surfaceId });
    },
    duplicateSurface(surfaceId: SurfaceId) {
      return !editor.isDestroyed && duplicateSurface(editor, surfaceId);
    },
    deleteSurface(surfaceId: SurfaceId) {
      return !editor.isDestroyed && deleteSurface(editor, surfaceId);
    },
  });
}

function OutlineDragEnvironment({
  children,
  coordinateRoot,
  coordinateSpace,
}: {
  readonly children: ReactNode;
  readonly coordinateRoot: HTMLDivElement | null;
  readonly coordinateSpace: ReturnType<typeof createViewportCoordinateSpace> | null;
}) {
  const overlayBoundary = useOverlayBoundary();
  const [settledEnvironment, setSettledEnvironment] = useState<{
    readonly boundary: typeof overlayBoundary;
    readonly root: HTMLDivElement;
    readonly space: NonNullable<typeof coordinateSpace>;
  } | null>(null);

  useEffect(() => {
    if (overlayBoundary.status !== "ready" || !coordinateRoot || !coordinateSpace) return;
    const frame = requestAnimationFrame(() =>
      setSettledEnvironment({
        boundary: overlayBoundary,
        root: coordinateRoot,
        space: coordinateSpace,
      }),
    );
    return () => cancelAnimationFrame(frame);
  }, [coordinateRoot, coordinateSpace, overlayBoundary]);

  if (
    !settledEnvironment ||
    settledEnvironment.boundary !== overlayBoundary ||
    settledEnvironment.root !== coordinateRoot ||
    settledEnvironment.space !== coordinateSpace
  )
    return null;
  return (
    <InteractionDragEnvironmentProvider
      coordinateRoot={coordinateRoot}
      coordinateSpace={coordinateSpace}
    >
      {children}
    </InteractionDragEnvironmentProvider>
  );
}

export function createDocumentOutlineAuthoringPort(editor: Editor): DocumentOutlineAuthoringPort {
  const port: DocumentOutlineAuthoringPort = {
    read(item) {
      if (editor.isDestroyed) {
        return { ok: false, message: "The authoring editor is no longer available." };
      }
      const target = createAuthoringNodeTarget(editor, item);
      const resolved = target.read();
      if (!resolved) {
        return {
          ok: false,
          message:
            target.status === "missing"
              ? "The authoring target no longer exists."
              : "The authoring target identity is invalid.",
        };
      }
      return {
        ok: true,
        value: readAuthoredSemanticLabel(resolved.node.attrs["semanticLabel"]),
      };
    },
    write(item, value) {
      if (item.nodeType === LAYER_NODE_TYPE) {
        const destination = captureLayerAuthoringDestination(editor, { targetId: item.id });
        if (destination.isErr() || destination.value.layerId !== item.id) {
          return { ok: false, message: "The Layer is no longer available." };
        }
        const result = renameLayer({ editor, destination: destination.value, label: value });
        if (result.isOk()) return { ok: true };
        switch (result.error.reason) {
          case "rename-transaction-rejected":
            return {
              ok: false,
              message: "The Layer label could not be saved. Try renaming it again.",
            };
          case "label-too-long":
            return {
              ok: false,
              message: `Outline labels must be ${result.error.maxLength} characters or fewer.`,
            };
          case "editor-read-only":
            return { ok: false, message: "The authoring editor is read-only." };
          case "captured-slot-changed":
          case "editor-destroyed":
          case "layer-missing":
          case "layer-owner-mismatch":
          case "owner-missing":
          case "owner-type-changed":
          case "unsupported-owner":
            return { ok: false, message: "The Layer is no longer available." };
        }
      }
      const target = createAuthoringNodeTarget(editor, item);
      const result = target.transact((tr, resolved) =>
        setSemanticLabelChecked({ tr, target: resolved, value }),
      );
      if (!result.ok) return { ok: false, message: result.issue.message };
      const stored = target.read();
      if (!stored || stored.node.attrs["semanticLabel"] !== normalizeAuthoredSemanticLabel(value)) {
        return { ok: false, message: "The outline label could not be updated." };
      }
      return { ok: true };
    },
  };
  return Object.freeze(port);
}
