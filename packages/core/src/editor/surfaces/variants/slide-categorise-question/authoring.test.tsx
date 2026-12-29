import { SurfaceNode } from "../../model/nodes/surface-node";
// @vitest-environment happy-dom

import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { EmbeddedNodeIdSchema } from "@scaffold/contracts";
import { Editor } from "@tiptap/core";
import { DecorationSet } from "@tiptap/pm/view";
import { createCourseDocumentAuthoringExtensions } from "@/composition/authoring/create-authoring-composition";
import { createCoreScaffoldAuthoringComposition } from "@/composition/authoring/scaffold-authoring-composition";
import { builtInSurfaceVariantRegistry } from "../../model/built-in-surface-variant-definitions";
import { slideCategoriseQuestionSurfaceDefinition } from "../../model/templates/assessment/slide-categorise-question";
import { requireSurfaceFixtureValue } from "../../testing/surface-fixture-values";
import { SlideCategoriseQuestionSurfaceAuthoringView } from "./authoring";

vi.mock("../../authoring/views/SurfaceAuthoringFrame", () => ({
  SurfaceAuthoringFrame: ({
    children,
    className,
  }: {
    children?: ReactNode;
    className?: string;
  }) => (
    <div className={className} data-testid="surface-authoring-frame">
      {children}
    </div>
  ),
}));

afterEach(cleanup);

describe("SlideCategoriseQuestionSurfaceAuthoringView", () => {
  it("does not add a persistent answer-key explanation above the category editor", () => {
    const variant = slideCategoriseQuestionSurfaceDefinition.id;
    const definition = requireSurfaceFixtureValue(builtInSurfaceVariantRegistry.get(variant));
    const editor = new Editor({
      extensions: createCourseDocumentAuthoringExtensions({
        editable: true,
        composition: createCoreScaffoldAuthoringComposition(),
      }),
      element: null,
    });
    try {
      const node = editor.schema.nodeFromJSON(
        definition.createSurface({
          surfaceId: EmbeddedNodeIdSchema.parse("surface00001"),
        }),
      );
      render(
        <SlideCategoriseQuestionSurfaceAuthoringView
          authoringView={{
            variantId: variant,
            component: SlideCategoriseQuestionSurfaceAuthoringView,
            nodeType: "surface",
          }}
          definition={definition}
          editor={editor}
          node={node}
          view={editor.view}
          getPos={() => undefined}
          decorations={[]}
          innerDecorations={DecorationSet.empty}
          extension={SurfaceNode}
          HTMLAttributes={{}}
          selected={false}
          updateAttributes={vi.fn()}
          deleteNode={vi.fn()}
          isEmpty={false}
          variant={variant}
        />,
      );

      expect(screen.getByTestId("surface-authoring-frame")).toHaveClass(
        "sc-assessment-slide-surface-authoring-view",
      );
      expect(screen.getByTestId("surface-authoring-frame")).toBeEmptyDOMElement();
      expect(screen.queryByText("Answer key")).not.toBeInTheDocument();
      expect(screen.queryByText("Items are shuffled for learners")).not.toBeInTheDocument();
    } finally {
      editor.destroy();
    }
  });
});
