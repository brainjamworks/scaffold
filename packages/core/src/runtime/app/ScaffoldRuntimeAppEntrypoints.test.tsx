// @vitest-environment happy-dom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vite-plus/test";

import { EmbeddedNodeIdSchema } from "@scaffold/contracts";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { UiLocaleProvider } from "@/host/providers/UiLocaleProvider";
import { createScaffoldDocumentContent } from "@/format/artifact";

import type { ScaffoldLearnerAppProps } from "./ScaffoldLearnerApp";
import type { AuthorPreviewRuntimeMount } from "./ContentRuntimeHost";

const runtimeAppProps = vi.hoisted(() => [] as Array<Record<string, unknown>>);

vi.mock("./ScaffoldRuntimeApp", async () => {
  const { createElement } = await import("react");
  const { useUiLocale } = await import("@/host/providers/UiLocaleProvider");
  return {
    ScaffoldRuntimeApp(props: Record<string, unknown>) {
      runtimeAppProps.push(props);
      return createElement("div", { "data-testid": "scaffold-runtime-app" }, useUiLocale());
    },
  };
});

import { ScaffoldAuthorPreviewApp } from "./ScaffoldAuthorPreviewApp";
import { ScaffoldLearnerApp } from "./ScaffoldLearnerApp";

const surfaceId = EmbeddedNodeIdSchema.parse("surface00001");
const props: ScaffoldLearnerAppProps = {
  bootstrap: {
    artifactId: "artifact-entry-point",
    title: "Runtime entry point",
    mode: "page",
    publication: {
      status: "supported",
      learnerContent: createScaffoldDocumentContent({ mode: "page", surfaceId }),
    },
  },
  composition: createCoreScaffoldRuntimeComposition(),
  services: {},
};
const authorPreviewRuntimeMount: AuthorPreviewRuntimeMount = {
  initialSurfaceId: surfaceId,
  executionEnabled: true,
  onSurfaceChangeRequest: vi.fn(),
  programSource: vi.fn(),
  onPresentationPlaybackPortChange: vi.fn(),
  onLearnerInteractionReportsPortChange: vi.fn(),
};

afterEach(() => {
  cleanup();
  runtimeAppProps.length = 0;
});

describe("runtime app entry points", () => {
  it("fixes learner playback to enforcing Surface-exit blockers", () => {
    render(<ScaffoldLearnerApp {...props} />);

    expect(screen.getByTestId("scaffold-runtime-app")).toBeInTheDocument();
    expect(runtimeAppProps).toHaveLength(1);
    expect(runtimeAppProps[0]?.["surfaceExitPolicy"]).toBe("enforce");
  });

  it("fixes author Preview to observing Surface-exit blockers", () => {
    render(
      <ScaffoldAuthorPreviewApp {...props} authorPreviewRuntimeMount={authorPreviewRuntimeMount} />,
    );

    expect(screen.getByTestId("scaffold-runtime-app")).toBeInTheDocument();
    expect(runtimeAppProps).toHaveLength(1);
    expect(runtimeAppProps[0]?.["surfaceExitPolicy"]).toBe("observe-only");
    expect(runtimeAppProps[0]?.["authorPreviewRuntimeMount"]).toBe(authorPreviewRuntimeMount);
  });

  it("inherits the authoring locale in Preview and isolates sibling learner roots", () => {
    function Roots({ locale }: { locale: string }) {
      return (
        <>
          <UiLocaleProvider uiLocale={locale}>
            <ScaffoldAuthorPreviewApp
              {...props}
              authorPreviewRuntimeMount={authorPreviewRuntimeMount}
            />
          </UiLocaleProvider>
          <ScaffoldLearnerApp {...props} uiLocale="iT-it" />
          <ScaffoldLearnerApp {...props} />
        </>
      );
    }

    const { rerender } = render(<Roots locale="fR-ca" />);
    const roots = screen.getAllByTestId("scaffold-runtime-app");
    expect(roots.map((root) => root.textContent)).toEqual(["fr-CA", "it-IT", "en"]);

    rerender(<Roots locale="ar-EG" />);
    const updatedRoots = screen.getAllByTestId("scaffold-runtime-app");
    expect(updatedRoots.map((root) => root.textContent)).toEqual(["ar-EG", "it-IT", "en"]);
    updatedRoots.forEach((root, index) => expect(root).toBe(roots[index]));
  });

  it("exposes an optional string formatting preference on the public learner entry", () => {
    expectTypeOf<ScaffoldLearnerAppProps["uiLocale"]>().toEqualTypeOf<string | undefined>();
  });

  it("does not expose the Surface-exit policy on learner app props", () => {
    expectTypeOf<
      "surfaceExitPolicy" extends keyof ScaffoldLearnerAppProps ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "presentationPreview" extends keyof ScaffoldLearnerAppProps ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "authorPreviewRuntimeMount" extends keyof ScaffoldLearnerAppProps ? true : false
    >().toEqualTypeOf<false>();
  });
});
