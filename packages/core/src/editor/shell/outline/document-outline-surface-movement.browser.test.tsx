import type { JSONContent } from "@tiptap/core";
import { fireEvent } from "@testing-library/react";
import { Result } from "better-result";
import { render as renderBrowserReact } from "vitest-browser-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import "@/styles/globals.css";
import "./document-navigator/document-navigator.css";

import { createScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { createScaffoldDocumentContent } from "@/format/artifact";
import { ScaffoldAuthoringApp } from "@/editor/shell/authoring/ScaffoldAuthoringApp";
import type { ArtifactSavePayload, LearnerPublicationPort } from "@/host/ports";

describe("Course Outline Surface movement", () => {
  it("moves a Surface into a collapsed empty section from its actions menu", async () => {
    const saveArtifact = vi.fn(async (_payload: ArtifactSavePayload) =>
      Result.ok({ artifactRevision: "outline-picker-revision" as const }),
    );
    const rendered = await renderBrowserReact(
      <ScaffoldAuthoringApp
        application={createScaffoldApplication()}
        artifact={{
          id: "outline-picker",
          title: "Outline move picker",
          mode: "slideshow",
          content: sectionedSlideshow(),
        }}
        services={{
          artifactPersistence: { saveArtifact },
          learnerPublication: learnerPublication(),
          media: null,
        }}
      />,
    );
    try {
      await page.getByRole("button", { name: "Show Document Outline" }).click();
      await page.getByRole("button", { name: "Collapse Section 2" }).click();
      const source = page.elementLocator(
        requireElement<HTMLElement>('[data-course-outline-surface-slot="surface00001"]'),
      );
      const opener = source.getByRole("button", { name: /More actions/ });
      opener.element().focus();
      await userEvent.keyboard("{ArrowDown}");
      const moveItem = page.getByRole("menuitem", { name: "Move Surface", exact: true });
      await expect.element(moveItem).toBeVisible();
      await expect.element(page.getByRole("menuitem", { name: "Rename Surface" })).toHaveFocus();
      await userEvent.keyboard("m");
      await expect.element(moveItem).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      const picker = page.getByRole("dialog", { name: "Move Surface" });
      await expect.element(picker).toBeVisible();
      await expect.element(picker.getByRole("combobox", { name: "Destination" })).toHaveFocus();
      await userEvent.keyboard("{Escape}");
      await expect.element(opener).toHaveFocus();
      expect(saveArtifact).not.toHaveBeenCalled();

      await opener.click();
      await page.getByRole("menuitem", { name: "Move Surface", exact: true }).click();
      await picker.getByRole("combobox", { name: "Destination" }).click();
      await page.getByRole("option", { name: "Into Section 2" }).click();
      await picker.getByRole("button", { name: "Move Surface" }).click();
      await expect.poll(() => sectionMemberSurfaceIds("Section 2")).toEqual(["surface00001"]);
      await expect
        .element(page.getByRole("status").filter({ hasText: /Moved/ }))
        .toBeInTheDocument();
      expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Select Surface /);
      await expect.poll(() => saveArtifact.mock.calls.length).toBe(1);

      const reorderSource = page.elementLocator(
        requireElement<HTMLElement>('[data-course-outline-surface-slot="surface00002"]'),
      );
      await reorderSource.getByRole("button", { name: /More actions/ }).click();
      await page.getByRole("menuitem", { name: "Move Surface", exact: true }).click();
      const destination = picker.getByRole("combobox", { name: "Destination" });
      await expect.element(destination).toHaveFocus();
      await userEvent.keyboard("{Space}");
      const lastDestination = page.getByRole("option", {
        name: `After ${sectionMemberLabels("Section 3")[1]} (Section 3)`,
      });
      await expect.element(lastDestination).toBeVisible();
      await userEvent.keyboard("{End}");
      await expect.element(lastDestination).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      await expect.element(destination).toHaveFocus();
      await userEvent.keyboard("{Tab}{Tab}{Enter}");
      await expect
        .poll(() => sectionMemberSurfaceIds("Section 3"))
        .toEqual(["surface00003", "surface00002"]);
      await expect.poll(() => saveArtifact.mock.calls.length).toBe(2);
    } finally {
      await rendered.unmount();
    }
  });

  it("centers empty Course Section content vertically", async () => {
    const rendered = await renderBrowserReact(
      <ScaffoldAuthoringApp
        application={createScaffoldApplication()}
        artifact={{
          id: "outline-empty-section-alignment",
          title: "Outline empty Section alignment",
          mode: "slideshow",
          content: sectionedSlideshow(),
        }}
        services={{
          artifactPersistence: {
            saveArtifact: vi.fn(async (_payload: ArtifactSavePayload) =>
              Result.ok({ artifactRevision: "outline-empty-section-alignment-revision" as const }),
            ),
          },
          learnerPublication: learnerPublication(),
          media: null,
        }}
      />,
    );

    try {
      requireElement<HTMLButtonElement>('button[aria-label="Show Document Outline"]').click();
      await expect.element(page.getByText("No slides yet")).toBeVisible();
      const emptySection = sectionGroup("Section 2");
      if (!emptySection) throw new Error("Expected the empty Course Section.");
      const target = requireElementFrom<HTMLElement>(
        emptySection,
        ".sc-document-outline-drop-target--visible",
      );
      const content = requireElementFrom<HTMLElement>(target, ".sc-course-outline-empty-section");
      const targetRect = target.getBoundingClientRect();
      const contentRect = content.getBoundingClientRect();
      const topGap = contentRect.top - targetRect.top;
      const bottomGap = targetRect.bottom - contentRect.bottom;
      const targetStyle = getComputedStyle(target);

      expect(Number.parseFloat(targetStyle.paddingTop)).toBeGreaterThan(0);
      expect(targetStyle.paddingBottom).toBe(targetStyle.paddingTop);
      expect(Math.abs(topGap - bottomGap)).toBeLessThan(1);
    } finally {
      await rendered.unmount();
    }
  });

  it("moves only a Surface through the keyboard drag session and preserves its stable ID", async () => {
    const saveArtifact = vi.fn(async (_payload: ArtifactSavePayload) =>
      Result.ok({ artifactRevision: "outline-move-revision" as const }),
    );
    const rendered = await renderBrowserReact(
      <ScaffoldAuthoringApp
        application={createScaffoldApplication()}
        artifact={{
          id: "outline-surface-movement",
          title: "Outline Surface movement",
          mode: "slideshow",
          content: sectionedSlideshow(),
        }}
        services={{
          artifactPersistence: { saveArtifact },
          learnerPublication: learnerPublication(),
          media: null,
        }}
      />,
    );

    try {
      requireElement<HTMLButtonElement>('button[aria-label="Show Document Outline"]').click();
      await expect.element(page.getByRole("heading", { name: "Section 1" })).toBeVisible();
      await expect
        .poll(() => document.querySelectorAll('button[aria-label^="Move Surface "]').length)
        .toBe(3);
      expect(document.querySelector('button[aria-label^="Move Surface Section"]')).toBeNull();

      const handle = requireElement<HTMLButtonElement>('button[aria-label^="Move Surface "]');
      const sourceId = handle.getAttribute("data-course-outline-surface-drag-id");
      const sourceLabel = handle.getAttribute("aria-label")?.replace("Move Surface ", "") ?? "";
      const sourceCard = requireElement<HTMLElement>(
        `[data-course-outline-surface-slot="${sourceId}"] .sc-document-navigator-surface-card`,
      );
      const sourceSlide = requireElement<HTMLElement>(
        `[data-course-outline-surface-slot="${sourceId}"] .sc-document-navigator-surface-card-selection`,
      );
      const sourceSubtitle = requireElement<HTMLElement>(
        `[data-course-outline-surface-slot="${sourceId}"] .sc-document-navigator-surface-meta`,
      );
      const sourceCardRect = sourceCard.getBoundingClientRect();
      const sourceSlideRect = sourceSlide.getBoundingClientRect();
      const sourceSubtitleRect = sourceSubtitle.getBoundingClientRect();
      expect(sourceId).toBe("surface00001");
      handle.focus();
      await userEvent.keyboard("{Space}");
      await expect
        .poll(() => Boolean(document.querySelector("[data-interaction-drag-overlay]")))
        .toBe(true);
      const overlay = requireElement<HTMLElement>("[data-interaction-drag-overlay]");
      const overlayGhost = requireElement<HTMLElement>(
        ".sc-course-outline-slide-ghost--overlay .sc-course-outline-slide-ghost__visual",
      );
      expect(overlay.textContent).toContain(sourceLabel);
      expect(overlay.querySelector(".sc-course-outline-slide-ghost__footer")).toBeNull();
      expect(overlay.querySelector(".sc-document-navigator-surface-actions")).toBeNull();
      expect(sourceCard).toHaveAttribute("data-interaction-drag-placeholder");
      expect(Math.abs(overlay.getBoundingClientRect().width - sourceCardRect.width)).toBeLessThan(
        1,
      );
      expect(
        Math.abs(
          overlay.getBoundingClientRect().height -
            (sourceSlideRect.height + sourceSubtitleRect.height),
        ),
      ).toBeLessThan(1);
      expect(overlay.getBoundingClientRect().height).toBeLessThan(sourceCardRect.height);
      expect(
        Math.abs(
          overlayGhost.getBoundingClientRect().height - overlay.getBoundingClientRect().height,
        ),
      ).toBeLessThan(1);
      for (let step = 0; step < 120 && !activeDestination()?.startsWith("section:"); step += 1) {
        await userEvent.keyboard("{ArrowDown}");
        await animationFrames(1);
      }
      const sectionTarget = activeDropTarget();
      expect(sectionTarget?.getAttribute("data-destination")).toMatch(/^section:/);
      expect(sectionTarget).toHaveClass("sc-document-outline-drop-target--section");
      expect(sectionTarget?.getBoundingClientRect().height).toBeGreaterThanOrEqual(64);
      await expect.poll(() => dragAnnouncement()).toContain("is over Move into Section 2");

      // Record actual motion even if the browser finishes it between keyboard steps.
      const destinationCard = requireElement<HTMLElement>(
        '[data-course-outline-surface-slot="surface00003"] .sc-document-navigator-surface-card',
      );
      const motion = vi.spyOn(destinationCard, "animate");
      for (let step = 0; step < 120 && activeDestination() !== "after:surface00003"; step += 1) {
        await userEvent.keyboard("{ArrowDown}");
        await animationFrames(1);
      }
      await expect
        .poll(() =>
          Boolean(document.querySelector('.sc-document-outline-drop-target[data-active="true"]')),
        )
        .toBe(true);
      await expect.poll(() => activeDestination()).toBe("after:surface00003");
      expect(motion).toHaveBeenCalledWith(
        [
          expect.objectContaining({ transform: expect.stringContaining("translate3d") }),
          { transform: "translate3d(0, 0, 0)" },
        ],
        expect.objectContaining({ duration: expect.any(Number) }),
      );
      motion.mockRestore();
      const insertionTarget = activeDropTarget();
      const insertionItem = insertionTarget?.closest<HTMLElement>('[role="listitem"]');
      if (!insertionTarget) throw new Error("Expected the active insertion target.");
      expect(insertionTarget).toHaveClass("sc-document-outline-drop-target--insertion");
      expect(getComputedStyle(insertionTarget, "::before").content).toBe("none");
      expect(insertionTarget?.getBoundingClientRect().left).toBeGreaterThanOrEqual(
        insertionItem?.getBoundingClientRect().left ?? Number.POSITIVE_INFINITY,
      );
      await expect.poll(() => sectionVisualSurfaceIds("Section 1")).toEqual([]);
      await expect
        .poll(() => sectionVisualSurfaceIds("Section 3"))
        .toEqual(["surface00002", "surface00003", "surface00001"]);
      const projectedSlide = requireElement<HTMLElement>(
        '[data-course-outline-surface-projection="surface00001"]',
      );
      expect(projectedSlide).toHaveClass("sc-course-outline-slide-ghost--projection");
      expect(projectedSlide.textContent).toContain(sourceLabel);
      expect(
        Math.abs(projectedSlide.getBoundingClientRect().height - sourceCardRect.height),
      ).toBeLessThan(1);
      expect(
        Math.abs(projectedSlide.getBoundingClientRect().width - sourceCardRect.width),
      ).toBeLessThan(1);
      const projectedVisual = requireElement<HTMLElement>(
        '[data-course-outline-surface-projection="surface00001"] .sc-course-outline-slide-ghost__visual',
      );
      expect(
        Math.abs(
          projectedVisual.getBoundingClientRect().height -
            (sourceSlideRect.height + sourceSubtitleRect.height),
        ),
      ).toBeLessThan(1);
      expect(projectedVisual.getBoundingClientRect().height).toBeLessThan(
        projectedSlide.getBoundingClientRect().height,
      );
      expect(
        requireElement<HTMLElement>(
          `[data-course-outline-surface-slot="${sourceId}"]`,
        ).getBoundingClientRect().height,
      ).toBeLessThan(1);
      expect(projectedSlide.getBoundingClientRect().height).toBeGreaterThan(100);
      expect(projectedSlide.getBoundingClientRect().width).toBeGreaterThan(100);
      expect(sectionMemberSurfaceIds("Section 1")).toContain(sourceId);
      expect(sectionMemberSurfaceIds("Section 3")).not.toContain(sourceId);
      expect(saveArtifact).not.toHaveBeenCalled();
      handle.focus();
      await userEvent.keyboard("{Space}");
      await expect
        .poll(() => Boolean(document.querySelector("[data-interaction-drag-overlay]")))
        .toBe(false);

      await expect
        .poll(() => document.querySelector(".sc-document-outline-status")?.textContent)
        .toContain("Moved");
      await expect.poll(() => sectionMemberLabels("Section 3").length).toBe(3);
      expect(sectionMemberSurfaceIds("Section 3")).toContain(sourceId);
      await expect
        .poll(() => document.activeElement?.getAttribute("data-course-outline-surface-drag-id"))
        .toBe(sourceId);
      await expect.poll(() => saveArtifact.mock.calls.length).toBe(1);
      expect(sectionMemberLabels("Section 1")).toHaveLength(0);
      expect(sectionMemberLabels("Section 2")).toHaveLength(0);
      expect(sectionMemberLabels("Section 3")).toHaveLength(3);

      const undo = requireElement<HTMLButtonElement>('button[aria-label="Undo"]');
      await expect.poll(() => undo.disabled).toBe(false);
      undo.click();
      await expect.poll(() => sectionMemberSurfaceIds("Section 1")).toContain(sourceId);

      const redo = requireElement<HTMLButtonElement>('button[aria-label="Redo"]');
      await expect.poll(() => redo.disabled).toBe(false);
      redo.click();
      await expect.poll(() => sectionMemberSurfaceIds("Section 3")).toContain(sourceId);
    } finally {
      await rendered.unmount();
    }
  });

  it("projects the slide order while pointer dragging before the document commit", async () => {
    const saveArtifact = vi.fn(async (_payload: ArtifactSavePayload) =>
      Result.ok({ artifactRevision: "outline-pointer-move-revision" as const }),
    );
    const rendered = await renderBrowserReact(
      <ScaffoldAuthoringApp
        application={createScaffoldApplication()}
        artifact={{
          id: "outline-pointer-surface-movement",
          title: "Outline pointer Surface movement",
          mode: "slideshow",
          content: sectionedSlideshow(),
        }}
        services={{
          artifactPersistence: { saveArtifact },
          learnerPublication: learnerPublication(),
          media: null,
        }}
      />,
    );

    try {
      requireElement<HTMLButtonElement>('button[aria-label="Show Document Outline"]').click();
      await expect.element(page.getByRole("heading", { name: "Section 1" })).toBeVisible();
      const handle = requireElement<HTMLButtonElement>(
        'button[data-course-outline-surface-drag-id="surface00001"]',
      );
      const targetSelector =
        '.sc-document-outline-drop-target[data-destination="section:section00002:end"]';
      const start = centerOf(handle.getBoundingClientRect());
      const sourceRect = requireElement<HTMLElement>(
        '[data-course-outline-surface-slot="surface00001"] .sc-document-navigator-surface-card',
      ).getBoundingClientRect();
      const sourceCenter = centerOf(sourceRect);
      fireEvent.pointerDown(handle, {
        button: 0,
        buttons: 1,
        clientX: start.x,
        clientY: start.y,
        isPrimary: true,
        pointerId: 1,
        pointerType: "mouse",
      });
      await movePointer({ x: start.x, y: start.y + 6 }, 1);
      await expect
        .poll(() => Boolean(document.querySelector("[data-interaction-drag-overlay]")))
        .toBe(true);

      let pointer = start;
      for (
        let attempt = 0;
        attempt < 12 && activeDestination() !== "section:section00002:end";
        attempt += 1
      ) {
        const targetRect = requireElement<HTMLElement>(targetSelector).getBoundingClientRect();
        pointer = pointerForSourceCenter(start, sourceCenter, centerOf(targetRect));
        await movePointer(pointer, 1);
      }

      await expect.poll(() => activeDestination()).toBe("section:section00002:end");
      expect(document.querySelector(".sc-course-outline-slide-ghost--overlay")).not.toBeNull();
      await expect.poll(() => sectionVisualSurfaceIds("Section 1")).toEqual([]);
      await expect.poll(() => sectionVisualSurfaceIds("Section 2")).toEqual(["surface00001"]);
      await expect
        .poll(() => sectionVisualSurfaceIds("Section 3"))
        .toEqual(["surface00002", "surface00003"]);
      const projectedSlide = requireElement<HTMLElement>(
        '[data-course-outline-surface-projection="surface00001"]',
      );
      const emptySectionSurfaceList = sectionGroup("Section 2")?.querySelector<HTMLElement>(
        ".sc-course-section-surfaces",
      );
      if (!emptySectionSurfaceList) throw new Error("Expected the empty Section Surface list.");
      expect(
        Math.abs(projectedSlide.getBoundingClientRect().height - sourceRect.height),
      ).toBeLessThan(1);
      expect(
        Math.abs(
          emptySectionSurfaceList.getBoundingClientRect().height -
            projectedSlide.getBoundingClientRect().height,
        ),
      ).toBeLessThan(1);
      expect(
        getComputedStyle(requireElement<HTMLElement>(targetSelector), "::before").content,
      ).toBe("none");
      expect(saveArtifact).not.toHaveBeenCalled();

      pointer = pointerForSourceCenter(
        start,
        sourceCenter,
        centerOf(requireElement<HTMLElement>(targetSelector).getBoundingClientRect()),
      );
      fireEvent.pointerUp(document, {
        buttons: 0,
        clientX: pointer.x,
        clientY: pointer.y,
        isPrimary: true,
        pointerId: 1,
        pointerType: "mouse",
      });
      await animationFrames(2);

      await expect.poll(() => sectionMemberSurfaceIds("Section 2")).toContain("surface00001");
      await expect.poll(() => saveArtifact.mock.calls.length).toBe(1);
      expect(document.querySelector("[data-course-outline-surface-projection]")).toBeNull();
    } finally {
      await rendered.unmount();
    }
  });

  it.each([
    {
      name: "does not present a no-op Surface destination",
      destination: "before:surface00002",
      moves: false,
      path: "center",
    },
    {
      name: "moves a Surface through the neighboring valid gap",
      destination: "after:surface00002",
      moves: true,
      path: "center",
    },
    {
      name: "accepts a direct pointer hit when the dragged center misses the gap",
      destination: "after:surface00002",
      moves: true,
      path: "pointer",
    },
    {
      name: "clears a valid projection when returning to the no-op gap",
      destination: "before:surface00002",
      moves: false,
      path: "return",
    },
  ])("$name", async ({ destination, moves, path }) => {
    const content = sectionedSlideshow();
    const course = content.content?.[0];
    const [firstSection, firstSurface, , , secondSurface, thirdSurface] = course?.content ?? [];
    if (!course || !firstSection || !firstSurface || !secondSurface || !thirdSurface) {
      throw new Error("Expected the adjacent Surface fixtures.");
    }
    course.content = [firstSection, firstSurface, secondSurface, thirdSurface];
    const expectedOrder = ["surface00001", "surface00002", "surface00003"];
    const saveArtifact = vi.fn(async (_payload: ArtifactSavePayload) =>
      Result.ok({ artifactRevision: "outline-no-op-revision" as const }),
    );
    const rendered = await renderBrowserReact(
      <ScaffoldAuthoringApp
        application={createScaffoldApplication()}
        artifact={{
          id: "outline-no-op-surface-movement",
          title: "Outline no-op Surface movement",
          mode: "slideshow",
          content,
        }}
        services={{
          artifactPersistence: { saveArtifact },
          learnerPublication: learnerPublication(),
          media: null,
        }}
      />,
    );
    let cueObserver: MutationObserver | null = null;

    try {
      requireElement<HTMLButtonElement>('button[aria-label="Show Document Outline"]').click();
      await expect.element(page.getByRole("heading", { name: "Section 1" })).toBeVisible();
      expect(sectionMemberSurfaceIds("Section 1")).toEqual(expectedOrder);
      const handle = requireElement<HTMLButtonElement>(
        'button[data-course-outline-surface-drag-id="surface00001"]',
      );
      const sourceCard = requireElement<HTMLElement>(
        '[data-course-outline-surface-slot="surface00001"] .sc-document-navigator-surface-card',
      );
      const target = requireElement<HTMLElement>(
        `.sc-document-outline-drop-target[data-destination="${destination}"]`,
      );
      const visibleGenericCues: string[] = [];
      cueObserver = new MutationObserver(() => {
        for (const target of document.querySelectorAll<HTMLElement>(
          '.sc-course-section-surfaces .sc-document-outline-drop-target[data-active="true"]',
        )) {
          if (getComputedStyle(target, "::before").content !== "none") {
            visibleGenericCues.push(target.dataset.destination ?? "unknown");
          }
        }
      });
      cueObserver.observe(document, {
        attributeFilter: ["data-active"],
        attributes: true,
        subtree: true,
      });

      const start = centerOf(handle.getBoundingClientRect());
      const sourceCenter = centerOf(sourceCard.getBoundingClientRect());
      handle.focus();
      fireEvent.pointerDown(handle, {
        button: 0,
        buttons: 1,
        clientX: start.x,
        clientY: start.y,
        isPrimary: true,
        pointerId: 1,
        pointerType: "mouse",
      });
      await movePointer({ x: start.x, y: start.y + 6 }, 1);
      await expect
        .poll(() => Boolean(document.querySelector("[data-interaction-drag-overlay]")))
        .toBe(true);

      expect(activeDestination()).toBeNull();
      expect(sectionVisualSurfaceIds("Section 1")).toEqual(expectedOrder);

      if (path === "return") {
        const validGap = requireElement<HTMLElement>(
          '.sc-document-outline-drop-target[data-destination="after:surface00002"]',
        );
        await movePointer(
          pointerForSourceCenter(start, sourceCenter, centerOf(validGap.getBoundingClientRect())),
          1,
        );
        await expect
          .poll(() => sectionVisualSurfaceIds("Section 1"))
          .toEqual(["surface00002", "surface00001", "surface00003"]);
        expect(sectionMemberSurfaceIds("Section 1")).toEqual(expectedOrder);
      }
      const bounds = target.getBoundingClientRect();
      const dropPoint =
        path === "pointer"
          ? centerOf(bounds)
          : pointerForSourceCenter(start, sourceCenter, centerOf(bounds));
      if (path === "pointer") {
        const centerY = sourceCenter.y + dropPoint.y - start.y;
        expect(centerY < bounds.top || centerY > bounds.bottom).toBe(true);
      }
      await movePointer(dropPoint, 1);

      const dropOrder = moves ? ["surface00002", "surface00001", "surface00003"] : expectedOrder;
      await expect.poll(() => sectionVisualSurfaceIds("Section 1")).toEqual(dropOrder);
      expect(sectionMemberSurfaceIds("Section 1")).toEqual(expectedOrder);
      expect(saveArtifact).not.toHaveBeenCalled();
      expect(visibleGenericCues).toEqual([]);
      expect(activeDestination()).not.toBe("before:surface00002");
      if (moves) {
        expect(["after:surface00002", "before:surface00003"]).toContain(activeDestination());
      } else {
        expect(activeDestination()).toBeNull();
      }
      // Flush any debounced save scheduled by the drop before checking persistence.
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        fireEvent.pointerUp(document, {
          buttons: 0,
          clientX: dropPoint.x,
          clientY: dropPoint.y,
          isPrimary: true,
          pointerId: 1,
          pointerType: "mouse",
        });
        await vi.runOnlyPendingTimersAsync();
      } finally {
        vi.useRealTimers();
      }
      await expect
        .poll(() => Boolean(document.querySelector("[data-interaction-drag-overlay]")))
        .toBe(false);
      expect(sectionMemberSurfaceIds("Section 1")).toEqual(dropOrder);
      expect(saveArtifact).toHaveBeenCalledTimes(moves ? 1 : 0);
      await expect
        .poll(() => document.activeElement?.getAttribute("data-course-outline-surface-drag-id"))
        .toBe("surface00001");
    } finally {
      cueObserver?.disconnect();
      await rendered.unmount();
    }
  });

  it("steps deterministically across off-screen destinations with ArrowDown and ArrowUp in a scrollable Outline", async () => {
    const saveArtifact = vi.fn(async (_payload: ArtifactSavePayload) =>
      Result.ok({ artifactRevision: "outline-scroll-keyboard-revision" as const }),
    );
    const rendered = await renderBrowserReact(
      <ScaffoldAuthoringApp
        application={createScaffoldApplication()}
        artifact={{
          id: "outline-scrollable-keyboard-movement",
          title: "Outline scrollable keyboard movement",
          mode: "slideshow",
          content: overflowingSectionedSlideshow(),
        }}
        services={{
          artifactPersistence: { saveArtifact },
          learnerPublication: learnerPublication(),
          media: null,
        }}
      />,
    );

    try {
      requireElement<HTMLButtonElement>('button[aria-label="Show Document Outline"]').click();
      await expect.element(page.getByRole("heading", { name: "Section 1" })).toBeVisible();
      await expect
        .poll(() => document.querySelectorAll('button[aria-label^="Move Surface "]').length)
        .toBe(5);

      const scrollContainer = requireElement<HTMLElement>(".sc-authoring-outline-dock-scroll");
      expect(scrollContainer.scrollHeight).toBeGreaterThan(scrollContainer.clientHeight);

      const handle = requireElement<HTMLButtonElement>(
        'button[data-course-outline-surface-drag-id="surface00001"]',
      );
      handle.focus();
      await userEvent.keyboard("{Space}");
      await expect
        .poll(() => Boolean(document.querySelector("[data-interaction-drag-overlay]")))
        .toBe(true);

      const expectedDownSequence = [
        "section:section00002:end",
        "before:surface00002",
        "after:surface00002",
        "after:surface00003",
        "after:surface00004",
        "after:surface00005",
      ];
      for (const expectedDestination of expectedDownSequence) {
        await userEvent.keyboard("{ArrowDown}");
        await expect.poll(() => activeDestination()).toBe(expectedDestination);
      }

      expect(scrollContainer.scrollTop).toBeGreaterThan(0);
      const finalTarget = activeDropTarget();
      if (!finalTarget) throw new Error("Expected the active keyboard drop target.");
      const finalTargetRect = finalTarget.getBoundingClientRect();
      const scrollRect = scrollContainer.getBoundingClientRect();
      expect(finalTargetRect.bottom).toBeLessThanOrEqual(scrollRect.bottom);

      await userEvent.keyboard("{ArrowUp}");
      await expect.poll(() => activeDestination()).toBe("after:surface00004");

      await userEvent.keyboard("{Escape}");
      await expect
        .poll(() => Boolean(document.querySelector("[data-interaction-drag-overlay]")))
        .toBe(false);
      expect(saveArtifact).not.toHaveBeenCalled();
      expect(sectionMemberSurfaceIds("Section 1")).toEqual(["surface00001"]);
    } finally {
      await rendered.unmount();
    }
  });
});

function overflowingSectionedSlideshow(): JSONContent {
  const base = sectionedSlideshow();
  const fourth = createScaffoldDocumentContent({
    mode: "slideshow",
    initialCourseSectionTitle: "Section 3",
    surfaceId: "surface00004",
  });
  const fifth = createScaffoldDocumentContent({
    mode: "slideshow",
    initialCourseSectionTitle: "Section 3",
    surfaceId: "surface00005",
  });
  const course = base.content?.[0];
  const fourthSurface = fourth.content?.[0]?.content?.[1];
  const fifthSurface = fifth.content?.[0]?.content?.[1];
  if (!course?.content || !fourthSurface || !fifthSurface) {
    throw new Error("Expected overflowing slideshow Surface fixtures");
  }
  course.content = [...course.content, fourthSurface, fifthSurface];
  return base;
}

function sectionedSlideshow(): JSONContent {
  const first = createScaffoldDocumentContent({
    mode: "slideshow",
    initialCourseSectionTitle: "Section 1",
    surfaceId: "surface00001",
  });
  const second = createScaffoldDocumentContent({
    mode: "slideshow",
    initialCourseSectionTitle: "Section 3",
    surfaceId: "surface00002",
  });
  const third = createScaffoldDocumentContent({
    mode: "slideshow",
    initialCourseSectionTitle: "Section 3",
    surfaceId: "surface00003",
  });
  const course = first.content?.[0];
  const firstSurface = course?.content?.[1];
  const secondSurface = second.content?.[0]?.content?.[1];
  const thirdSurface = third.content?.[0]?.content?.[1];
  if (!course || !firstSurface || !secondSurface || !thirdSurface) {
    throw new Error("Expected slideshow Surface fixtures");
  }
  course.content = [
    { type: "courseSection", attrs: { id: "section00001", title: "Section 1" } },
    firstSurface,
    { type: "courseSection", attrs: { id: "section00002", title: "Section 2" } },
    { type: "courseSection", attrs: { id: "section00003", title: "Section 3" } },
    secondSurface,
    thirdSurface,
  ];
  return first;
}

function sectionMemberLabels(sectionLabel: string): string[] {
  const section = sectionGroup(sectionLabel);
  return Array.from(
    section?.querySelectorAll<HTMLButtonElement>('button[aria-label^="Select Surface "]') ?? [],
  ).map((button) => button.getAttribute("aria-label")?.replace("Select Surface ", "") ?? "");
}

function sectionMemberSurfaceIds(sectionLabel: string): Array<string | null> {
  const section = sectionGroup(sectionLabel);
  return Array.from(
    section?.querySelectorAll<HTMLElement>("[data-course-outline-surface-drag-id]") ?? [],
  ).map((handle) => handle.getAttribute("data-course-outline-surface-drag-id"));
}

function sectionVisualSurfaceIds(sectionLabel: string): string[] {
  const section = sectionGroup(sectionLabel);
  return Array.from(
    section?.querySelectorAll<HTMLElement>(
      "[data-course-outline-surface-slot], [data-course-outline-surface-projection]",
    ) ?? [],
  ).flatMap((item) => {
    if (item.hasAttribute("data-course-outline-projected-source")) return [];
    return [
      item.getAttribute("data-course-outline-surface-projection") ??
        item.getAttribute("data-course-outline-surface-slot") ??
        "",
    ];
  });
}

function sectionGroup(sectionLabel: string): HTMLElement | null {
  return (
    Array.from(document.querySelectorAll<HTMLElement>(".sc-course-section-group")).find(
      (section) =>
        section.querySelector(".sc-course-section-title")?.textContent?.trim() === sectionLabel,
    ) ?? null
  );
}

function activeDestination(): string | null {
  return activeDropTarget()?.getAttribute("data-destination") ?? null;
}

function activeDropTarget(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    '.sc-document-outline-drop-target[data-active="true"]',
  );
}

function dragAnnouncement(): string {
  return (
    document.querySelector<HTMLElement>('[id^="scaffold-dnd-announcement-"]')?.textContent ?? ""
  );
}

function learnerPublication(): LearnerPublicationPort {
  return {
    getStatus: async () =>
      Result.ok({
        currentArtifactRevision: "outline-move-revision",
        publishedArtifactRevision: null,
        publishedAt: null,
      }),
    publish: async (payload) =>
      Result.ok({
        currentArtifactRevision: payload.sourceArtifactRevision,
        publishedArtifactRevision: payload.sourceArtifactRevision,
        publishedAt: "2026-08-11T08:00:00.000Z",
      }),
  };
}

function requireElement<ElementType extends Element>(selector: string): ElementType {
  const element = document.querySelector<ElementType>(selector);
  if (!element) throw new Error(`Expected element ${selector}`);
  return element;
}

function requireElementFrom<ElementType extends Element>(
  root: ParentNode,
  selector: string,
): ElementType {
  const element = root.querySelector<ElementType>(selector);
  if (!element) throw new Error(`Expected element ${selector}`);
  return element;
}

async function animationFrames(count: number): Promise<void> {
  for (let frame = 0; frame < count; frame += 1) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

async function movePointer(point: Readonly<{ x: number; y: number }>, pointerId: number) {
  fireEvent.pointerMove(document, {
    button: 0,
    buttons: 1,
    clientX: point.x,
    clientY: point.y,
    isPrimary: true,
    pointerId,
    pointerType: "mouse",
  });
  await animationFrames(2);
}

function centerOf(rect: DOMRect): Readonly<{ x: number; y: number }> {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function pointerForSourceCenter(
  activation: Readonly<{ x: number; y: number }>,
  sourceCenter: Readonly<{ x: number; y: number }>,
  targetCenter: Readonly<{ x: number; y: number }>,
): Readonly<{ x: number; y: number }> {
  return {
    x: activation.x + targetCenter.x - sourceCenter.x,
    y: activation.y + targetCenter.y - sourceCenter.y,
  };
}
