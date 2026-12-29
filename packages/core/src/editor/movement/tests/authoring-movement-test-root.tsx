import type { Editor } from "@tiptap/core";
import { type ReactElement, type ReactNode } from "react";

import { createViewportCoordinateSpace } from "@/editor/interactions/drag/dom/dom-coordinate-space";
import { InteractionDragEnvironmentProvider } from "@/editor/interactions/drag/react/interaction-drag-environment";
import { AuthoringOverlayBoundary } from "@/editor/interactions/floating/AuthoringOverlayBoundary";
import { InteractionProvider } from "@/editor/interactions/targets/facade/interaction-provider";
import { getInteractionFacadeStoreForEditor } from "@/editor/interactions/targets/prosemirror/facade/interaction-facade-storage";
import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { builtInSurfaceVariantRegistry } from "@/editor/surfaces/model/built-in-surface-variant-definitions";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import { EditorMovementLayer } from "../view/EditorMovementLayer";

export function createAuthoringMovementTestRoot(
  editor: Editor,
  children: ReactNode,
  coordinateRoot: HTMLElement = document.body,
): ReactElement {
  if (!editor.isEditable) return <>{children}</>;

  const coordinateSpace = createViewportCoordinateSpace({
    getRoot: () => coordinateRoot,
    ownerDocument: coordinateRoot.ownerDocument,
  });
  return (
    <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
      <InteractionProvider store={getInteractionFacadeStoreForEditor(editor)}>
        <AuthoringOverlayBoundary ownerRoot={coordinateRoot}>
          <InteractionDragEnvironmentProvider
            coordinateRoot={coordinateRoot}
            coordinateSpace={coordinateSpace}
          >
            <EditorMovementLayer
              blockDefinitions={builtInBlockRegistry}
              editor={editor}
              surfaceVariants={builtInSurfaceVariantRegistry}
            >
              {children}
            </EditorMovementLayer>
          </InteractionDragEnvironmentProvider>
        </AuthoringOverlayBoundary>
      </InteractionProvider>
    </CourseThemeProvider>
  );
}
