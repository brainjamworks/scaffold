import { requirePresent } from "../require-present.test-helper";
import type { JSONContent } from "@tiptap/core";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import { createCoreScaffoldRuntimeComposition } from "@/composition/runtime/scaffold-runtime-composition";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { createScaffoldDocumentContent } from "@/format/artifact";
import type { LearnerActivityPort } from "@/host/ports";
import { ScaffoldArtifactIdentityProvider } from "@/host/providers/ScaffoldArtifactIdentityProvider";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import {
  LearnerActivityReadinessGate,
  LearnerActivityRuntimeProvider,
} from "@/runtime/learner-activity/LearnerActivityRuntimeProvider";
import { CourseDocumentRuntimeRenderer } from "@/runtime/renderer/CourseDocumentRuntimeRenderer";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";
import "@/styles/globals.css";

import {
  FLASHCARD_CARD_BACK_NODE,
  FLASHCARD_CARD_FRONT_NODE,
  FLASHCARD_CARD_NODE,
  FLASHCARD_NODE,
} from "./content";
import "./flashcard.css";

const coreRuntimeComposition = createCoreScaffoldRuntimeComposition();
const disposers: Array<() => void> = [];

afterEach(() => {
  while (disposers.length > 0) disposers.pop()?.();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function findFirstNode(node: JSONContent | undefined, type: string): JSONContent | null {
  if (!node) return null;
  if (node.type === type) return node;
  for (const child of node.content ?? []) {
    const found = findFirstNode(child, type);
    if (found) return found;
  }
  return null;
}

function createFlashcardPageDocument(blockId = "flash0000001"): JSONContent {
  const surfaceId = createEmbeddedNodeId();
  const content = createScaffoldDocumentContent({
    mode: "page",
    surfaceId,
  });
  const surface = findFirstNode(content, "surface");
  if (!surface) throw new Error("Page fixture is missing its surface.");
  surface.content = [
    {
      type: FLASHCARD_NODE,
      attrs: { id: blockId, data: { type: "flashcard", shuffle: false } },
      content: [
        {
          type: FLASHCARD_CARD_NODE,
          attrs: { id: "flashcard001" },
          content: [
            {
              type: FLASHCARD_CARD_FRONT_NODE,
              attrs: { id: createEmbeddedNodeId() },
              content: [
                {
                  type: "paragraph",
                  attrs: { id: createEmbeddedNodeId() },
                  content: [{ type: "text", text: "Front 1" }],
                },
              ],
            },
            {
              type: FLASHCARD_CARD_BACK_NODE,
              attrs: { id: createEmbeddedNodeId() },
              content: [
                {
                  type: "paragraph",
                  attrs: { id: createEmbeddedNodeId() },
                  content: [{ type: "text", text: "Back 1" }],
                },
              ],
            },
          ],
        },
        {
          type: FLASHCARD_CARD_NODE,
          attrs: { id: "flashcard002" },
          content: [
            {
              type: FLASHCARD_CARD_FRONT_NODE,
              attrs: { id: createEmbeddedNodeId() },
              content: [
                {
                  type: "paragraph",
                  attrs: { id: createEmbeddedNodeId() },
                  content: [{ type: "text", text: "Front 2" }],
                },
              ],
            },
            {
              type: FLASHCARD_CARD_BACK_NODE,
              attrs: { id: createEmbeddedNodeId() },
              content: [
                {
                  type: "paragraph",
                  attrs: { id: createEmbeddedNodeId() },
                  content: [{ type: "text", text: "Back 2" }],
                },
              ],
            },
          ],
        },
      ],
    },
  ];
  return content;
}

async function mountFlashcardPage({
  artifactId,
  learnerActivityPort,
  widthPx = 320,
}: {
  artifactId: string;
  learnerActivityPort: LearnerActivityPort | null;
  widthPx?: number;
}) {
  const host = document.createElement("div");
  host.style.width = `${widthPx}px`;
  host.style.maxWidth = "100%";
  host.style.boxSizing = "border-box";
  host.style.padding = "8px";
  document.body.append(host);

  const root: Root = createRoot(host);
  const initialContent = createFlashcardPageDocument();
  root.render(
    <CourseThemeProvider appearance="light" theme={createDefaultPersistedCourseTheme()}>
      <ScaffoldServicesProvider ports={{ learnerActivity: learnerActivityPort }}>
        <ScaffoldArtifactIdentityProvider artifactId={artifactId}>
          <LearnerActivityRuntimeProvider>
            <LearnerActivityReadinessGate>
              <CourseDocumentRuntimeRenderer
                composition={coreRuntimeComposition}
                artifactId={artifactId}
                initialContent={initialContent}
              />
            </LearnerActivityReadinessGate>
          </LearnerActivityRuntimeProvider>
        </ScaffoldArtifactIdentityProvider>
      </ScaffoldServicesProvider>
    </CourseThemeProvider>,
  );

  disposers.push(() => {
    root.unmount();
    host.remove();
  });

  await waitForCondition(() => host.querySelector(".sc-course-flashcard-deck") !== null);
  return host;
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = performance.now();
  while (!predicate()) {
    if (performance.now() - start > timeoutMs) {
      throw new Error("Timed out waiting for browser condition.");
    }
    await new Promise((resolve) => window.setTimeout(resolve, 16));
  }
}

describe("Flashcard persistence failure feedback (Chromium)", () => {
  it("renders accessible failure alert, fits narrow 320px viewport without overflow, and recovers via keyboard", async () => {
    await page.viewport(320, 680);
    let shouldFail = false;
    const save = vi.fn<LearnerActivityPort["save"]>(async ({ record }) => {
      if (shouldFail) throw new Error("SQLSTATE[HY000] internal secret");
      return { ...record, updatedAt: "2026-12-27T12:00:00Z" };
    });

    const host = await mountFlashcardPage({
      artifactId: "browser-flash-narrow",
      learnerActivityPort: { load: vi.fn(async () => null), save },
      widthPx: 320,
    });

    await waitForCondition(() => save.mock.calls.length === 1);
    shouldFail = true;

    const gotIt = host.querySelector<HTMLButtonElement>('button[aria-label="Mark as got it (G)"]');
    expect(gotIt).not.toBeNull();
    requirePresent(gotIt, "gotIt").focus();
    await userEvent.click(requirePresent(gotIt, "gotIt"));

    await waitForCondition(() => host.querySelector('[role="alert"]') !== null);
    const alert = requirePresent(
      host.querySelector<HTMLElement>('[role="alert"]'),
      "host.querySelector<HTMLElement>('[role=\"alert\"]')",
    );
    const banner = requirePresent(
      host.querySelector<HTMLElement>(".sc-course-flashcard-persistence-feedback"),
      'host.querySelector<HTMLElement>(".sc-course-flashcard-persistence-feedback")',
    );
    const retry = requirePresent(
      host.querySelector<HTMLButtonElement>(".sc-course-flashcard-persistence-feedback__retry"),
      'host.querySelector<HTMLButtonElement>( ".sc-course-flashcard-persistence-feedback__retry", )',
    );
    const deck = requirePresent(
      host.querySelector<HTMLElement>(".sc-course-flashcard-deck"),
      'host.querySelector<HTMLElement>(".sc-course-flashcard-deck")',
    );

    expect(alert.textContent).toMatch(/couldn’t save your progress/i);
    expect(alert.textContent).not.toMatch(/SQLSTATE|secret/i);
    // Focus must not be stolen onto the alert.
    expect(document.activeElement).not.toBe(alert);
    // Narrow viewport geometry: zero horizontal overflow and >=44px touch target.
    expect(deck.scrollWidth).toBeLessThanOrEqual(deck.clientWidth + 1);
    expect(banner.getBoundingClientRect().right).toBeLessThanOrEqual(
      deck.getBoundingClientRect().right + 1,
    );
    expect(retry.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);

    // Master second card too -> Deck complete still keeps alert and retry visible.
    const gotIt2 = host.querySelector<HTMLButtonElement>('button[aria-label="Mark as got it (G)"]');
    await userEvent.click(requirePresent(gotIt2, "gotIt2"));
    await waitForCondition(() => host.textContent?.includes("Deck complete.") === true);
    expect(host.querySelector('[role="alert"]')).not.toBeNull();

    // Recover via keyboard on Retry save.
    shouldFail = false;
    const retryOnMastered = requirePresent(
      host.querySelector<HTMLButtonElement>(".sc-course-flashcard-persistence-feedback__retry"),
      'host.querySelector<HTMLButtonElement>( ".sc-course-flashcard-persistence-feedback__retry", )',
    );
    retryOnMastered.focus();
    await userEvent.keyboard("{Enter}");

    await waitForCondition(() => host.querySelector('[role="alert"]') === null);
    expect(host.textContent).toContain("Deck complete.");
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        record: expect.objectContaining({
          completed: true,
        }),
      }),
    );
  });

  it("isolates failure feedback between two mounted flashcard copies in Chromium", async () => {
    await page.viewport(760, 720);
    let failA = false;
    const saveA = vi.fn<LearnerActivityPort["save"]>(async ({ record }) => {
      if (failA) throw new Error("Copy A network drop");
      return { ...record, updatedAt: "2026-12-27T12:00:00Z" };
    });
    const saveB = vi.fn<LearnerActivityPort["save"]>(async ({ record }) => ({
      ...record,
      updatedAt: "2026-12-27T12:00:00Z",
    }));

    const hostA = await mountFlashcardPage({
      artifactId: "browser-flash-copy-a",
      learnerActivityPort: { load: vi.fn(async () => null), save: saveA },
      widthPx: 340,
    });
    const hostB = await mountFlashcardPage({
      artifactId: "browser-flash-copy-b",
      learnerActivityPort: { load: vi.fn(async () => null), save: saveB },
      widthPx: 340,
    });

    await waitForCondition(() => saveA.mock.calls.length === 1 && saveB.mock.calls.length === 1);
    failA = true;

    await userEvent.click(
      requirePresent(
        hostA.querySelector<HTMLButtonElement>('button[aria-label="Mark as got it (G)"]'),
        "hostA.querySelector<HTMLButtonElement>('button[aria-label=\"Mark as got it (G)\"]')",
      ),
    );
    await waitForCondition(() => hostA.querySelector('[role="alert"]') !== null);

    expect(hostA.querySelector('[role="alert"]')).not.toBeNull();
    expect(hostB.querySelector('[role="alert"]')).toBeNull();
  });
});
