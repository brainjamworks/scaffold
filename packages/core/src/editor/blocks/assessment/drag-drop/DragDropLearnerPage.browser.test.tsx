import type { JSONContent } from "@tiptap/core";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser/context";

import { projectLearnerPublication } from "@/authoring/publication/document-projection";
import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { builtInBlockRegistry } from "@/editor/blocks/built-in-block-definitions";
import { builtInSurfaceVariantRegistry } from "@/editor/surfaces/model/built-in-surface-variant-definitions";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { ScaffoldLearnerApp } from "@/runtime/app/ScaffoldLearnerApp";
import "@/styles/globals.css";
import "@/theme/app/AppThemeProvider.css";

import { dragDropBlockDefinition } from "./drag-drop-definition";
import { requirePresent } from "./require-present.test-helper";

const composition = createCoreScaffoldRuntimeComposition();
const imageSrc =
  "data:image/gif;base64,R0lGODlhAgABAPAAAP///wAAACH5BAAAAAAALAAAAAACAAEAAAICBAoAOw==";

afterEach(cleanup);

function mountLearner(markerCount: number) {
  const document = createScaffoldDocumentContent({ mode: "page", surfaceId: "wideTraySurf" });
  const surface = requirePresent(document.content?.[0]?.content?.[0]);
  const block = requirePresent(dragDropBlockDefinition.insert).content() as JSONContent;
  const canvas = requirePresent(block.content?.find(({ type }) => type === "drag_drop_canvas"));
  const markers = Array.from({ length: markerCount }, (_, index) => ({
    id: `marker${String(index + 1).padStart(6, "0")}`,
    label: `Marker ${index + 1}`,
    visualOverride: null,
  }));
  canvas.attrs = {
    ...canvas.attrs,
    data: {
      image: { mode: "managed", mediaId: "wide-tray-map", alt: "Map" },
      imageAspectRatio: 2,
      defaultMarkerVisual: { kind: "preset", preset: "dot" },
      markers,
    },
  };
  block.attrs = {
    ...block.attrs,
    assessment: {
      correctPlacements: markers.map(({ id }) => ({
        markerId: id,
        geometry: { kind: "circle", centerX: 50, centerY: 50, radius: 7 },
      })),
    },
  };
  const nodes = [block];
  for (let node = nodes.pop(); node; node = nodes.pop()) {
    if (node.type !== "text") {
      node.attrs = { ...node.attrs, id: node.attrs?.["id"] ?? createEmbeddedNodeId() };
    }
    nodes.push(...(node.content ?? []));
  }
  surface.content = [block];
  const publication = projectLearnerPublication(
    { status: "supported", canonicalDocument: document },
    builtInBlockRegistry,
    builtInSurfaceVariantRegistry,
  );
  if (publication.status !== "supported") throw new Error("Expected learner publication.");

  render(
    <ScaffoldLearnerApp
      composition={composition}
      bootstrap={{
        artifactId: "wide-tray",
        title: "Wide tray learner page",
        mode: "page",
        publication: { status: "supported", learnerContent: publication.learnerContent },
      }}
      services={{
        assessment: {
          type: "runtime",
          submit: async () => {
            throw new Error("Unexpected learner submission.");
          },
        },
        media: {
          context: "runtime",
          resolve: async () => imageSrc,
          upload: async () => {
            throw new Error("Unexpected learner upload.");
          },
        },
      }}
    />,
  );
}

async function readyInteraction(presentation: "inline" | "expanded") {
  return waitFor(() => {
    const interaction = requirePresent(
      document.querySelector<HTMLElement>(`[data-drag-drop-presentation="${presentation}"]`),
    );
    expect(interaction.querySelector("[data-spatial-image-surface]")).toHaveAttribute(
      "data-spatial-image-surface-state",
      "ready",
    );
    return interaction;
  });
}

function expectHitTarget(element: HTMLElement) {
  const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
  expect(width).toBeGreaterThan(0);
  expect(height).toBeGreaterThan(0);
  expect(left).toBeGreaterThanOrEqual(0);
  expect(right).toBeLessThanOrEqual(window.innerWidth);
  expect(top).toBeGreaterThanOrEqual(0);
  expect(bottom).toBeLessThanOrEqual(window.innerHeight);
  expect(element.contains(document.elementFromPoint(left + width / 2, top + height / 2))).toBe(
    true,
  );
}

it("keeps wide inline learner tray actions and canvas usable while its marker list scrolls", async ({
  onTestFinished,
}) => {
  const { innerWidth, innerHeight } = window;
  onTestFinished(() => page.viewport(innerWidth, innerHeight));
  await page.viewport(800, 480);
  mountLearner(12);

  const inline = await readyInteraction("inline");
  const tray = within(inline).getByLabelText("Markers");
  const list = requirePresent(
    tray.querySelector<HTMLElement>(".sc-course-drag-drop-tray__unplaced"),
  );
  const reset = within(tray).getByRole("button", { name: "Reset" });
  const expand = within(inline).getByRole("button", { name: "Answer in expanded workspace" });
  const canvas = within(inline).getByRole("group", { name: "Drag and Drop image" });

  // The assessment can sit below course content. Scroll the course to the exercise first.
  expand.scrollIntoView({ block: "nearest" });
  expectHitTarget(expand);
  reset.scrollIntoView({ block: "end" });
  expectHitTarget(reset);
  const details = JSON.stringify({
    tray: tray.getBoundingClientRect().toJSON(),
    canvas: canvas.getBoundingClientRect().toJSON(),
    reset: reset.getBoundingClientRect().toJSON(),
    expand: expand.getBoundingClientRect().toJSON(),
    clientHeight: list.clientHeight,
    scrollHeight: list.scrollHeight,
  });
  expect(list.clientHeight, details).toBeGreaterThan(0);
  expect(list.scrollHeight, details).toBeGreaterThan(list.clientHeight);

  expectHitTarget(expand);
  expectHitTarget(canvas);
  const canvasRect = canvas.getBoundingClientRect();
  expect(canvasRect.width).toBeGreaterThan(100);
  expect(canvasRect.height).toBeGreaterThan(50);
  expect(tray.getBoundingClientRect().right).toBeLessThanOrEqual(canvasRect.left);

  const initialScroll = list.scrollTop;
  const initialTrayTop = tray.getBoundingClientRect().top;
  list.scrollTop = list.scrollHeight;
  const last = within(tray).getByRole("button", { name: "Select Marker 12 for placement" });
  await waitFor(() => expect(list.scrollTop).toBeGreaterThan(initialScroll));
  expectHitTarget(last);
  expect(tray.getBoundingClientRect().top).toBe(initialTrayTop);
  expect(last.getBoundingClientRect().top).toBeGreaterThanOrEqual(list.getBoundingClientRect().top);
  expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    list.getBoundingClientRect().bottom,
  );
  expectHitTarget(reset);
  expectHitTarget(expand);
  expect(reset.getBoundingClientRect().top).toBeGreaterThanOrEqual(
    list.getBoundingClientRect().bottom,
  );
  expect(reset.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    tray.getBoundingClientRect().bottom,
  );

  await page.getByRole("button", { name: "Select Marker 12 for placement" }).click();
  await page.getByRole("group", { name: "Place Marker 12 on the image" }).click();
  await waitFor(() => expect(within(tray).getByText("1 / 12")).toBeVisible());
  await page.getByRole("button", { name: "Reset" }).click();
  await waitFor(() => {
    expect(within(tray).getByText("0 / 12")).toBeVisible();
    expect(
      within(tray).getByRole("button", { name: "Select Marker 12 for placement" }),
    ).toBeEnabled();
  });

  await page.getByRole("button", { name: "Answer in expanded workspace" }).click();
  const expanded = await readyInteraction("expanded");
  await waitFor(() => {
    expect(screen.getByRole("dialog")).toContainElement(expanded);
    expect(within(expanded).getByText("0 / 12")).toBeVisible();
    expectHitTarget(within(expanded).getByRole("button", { name: "Reset" }));
  });
});

it("lets a short marker list fit without scrolling in the wide inline learner page", async ({
  onTestFinished,
}) => {
  const { innerWidth, innerHeight } = window;
  onTestFinished(() => page.viewport(innerWidth, innerHeight));
  await page.viewport(800, 480);
  mountLearner(2);

  const inline = await readyInteraction("inline");
  const tray = within(inline).getByLabelText("Markers");
  const list = requirePresent(
    tray.querySelector<HTMLElement>(".sc-course-drag-drop-tray__unplaced"),
  );
  const reset = within(tray).getByRole("button", { name: "Reset" });
  reset.scrollIntoView({ block: "end" });
  expect(list.clientHeight).toBeGreaterThan(0);
  expect(list.scrollHeight).toBe(list.clientHeight);
  expectHitTarget(within(tray).getByRole("button", { name: "Select Marker 1 for placement" }));
  expectHitTarget(within(tray).getByRole("button", { name: "Select Marker 2 for placement" }));
  expectHitTarget(reset);
  expectHitTarget(within(inline).getByRole("button", { name: "Answer in expanded workspace" }));
});

it("keeps the narrow learner Page tray independently scrollable before expanding", async ({
  onTestFinished,
}) => {
  const { innerWidth, innerHeight } = window;
  onTestFinished(() => page.viewport(innerWidth, innerHeight));
  await page.viewport(560, 480);
  mountLearner(12);

  const inline = await readyInteraction("inline");
  const tray = within(inline).getByLabelText("Markers");
  const list = requirePresent(
    tray.querySelector<HTMLElement>(".sc-course-drag-drop-tray__unplaced"),
  );
  const reset = within(tray).getByRole("button", { name: "Reset" });
  reset.scrollIntoView({ block: "end" });
  expectHitTarget(reset);
  expect(list.clientHeight).toBeGreaterThan(0);
  expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
  const resetTop = reset.getBoundingClientRect().top;
  list.scrollTop = list.scrollHeight;
  await waitFor(() => expect(list.scrollTop).toBeGreaterThan(0));
  expectHitTarget(within(tray).getByRole("button", { name: "Select Marker 12 for placement" }));
  expect(reset.getBoundingClientRect().top).toBe(resetTop);
  expectHitTarget(reset);

  const expand = within(inline).getByRole("button", { name: "Answer in expanded workspace" });
  expand.scrollIntoView({ block: "nearest" });
  expectHitTarget(expand);
  await page.getByRole("button", { name: "Answer in expanded workspace" }).click();
  const expanded = await readyInteraction("expanded");
  await waitFor(() => {
    expect(screen.getByRole("dialog")).toContainElement(expanded);
    expectHitTarget(within(expanded).getByRole("button", { name: "Reset" }));
  });
});
