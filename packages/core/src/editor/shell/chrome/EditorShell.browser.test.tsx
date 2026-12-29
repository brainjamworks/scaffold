import { requirePresent } from "@/document/authoring/testing/require-present";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { inertOthers } from "@/ui/overlays/inert-others";
import { EditorBottomPanel } from "./EditorBottomPanel";
import { EditorShell } from "./EditorShell";

function timelinePanel() {
  return (
    <EditorBottomPanel
      tabsLabel="Surface workspace"
      tabs={[{ id: "timeline", label: "Timeline", content: <section>Timeline workspace</section> }]}
      activeTabId="timeline"
      onTabChange={() => undefined}
      onClose={() => undefined}
    />
  );
}

describe("EditorShell rail geometry", () => {
  it.each([
    ["narrow", 760],
    ["standard", 1200],
    ["enlarged", 1600],
  ] as const)("keeps the bottom workspace between independent docks at %s width", (_, width) => {
    const host = document.createElement("div");
    host.style.width = `${width}px`;
    // Fill the viewport minus the app header, like the production shell, so the
    // viewport-sized rail boxes line up exactly with the row above the bar.
    host.style.height = "calc(100dvh - 53px)";
    document.body.append(host);
    const root = createRoot(host);

    try {
      flushSync(() => {
        root.render(
          <EditorShell
            leftNavigatorDock={<aside style={{ width: 180 }}>Document Outline</aside>}
            leftRail={<div>Left tools</div>}
            rightRail={<div>Right tools</div>}
            dock={<aside style={{ width: 220 }}>Agent</aside>}
            stage={<main>Stage</main>}
          />,
        );
      });
      const scrollHeightWithoutWorkspace = host.scrollHeight;

      flushSync(() => {
        root.render(
          <EditorShell
            leftNavigatorDock={<aside style={{ width: 180 }}>Document Outline</aside>}
            leftRail={<div>Left tools</div>}
            rightRail={<div>Right tools</div>}
            dock={<aside style={{ width: 220 }}>Agent</aside>}
            stage={<main>Stage</main>}
            bottomWorkspace={timelinePanel()}
          />,
        );
      });

      const centre = host.querySelector<HTMLElement>(".sc-editor-centre");
      const stageColumn = host.querySelector<HTMLElement>(".sc-editor-stage-column");
      const stage = host.querySelector<HTMLElement>(".sc-editor-stage");
      const workspace = host.querySelector<HTMLElement>(".sc-editor-bottom-panel");
      const workspaceScroll = host.querySelector<HTMLElement>(".sc-editor-bottom-panel-scroll");
      const leftDock = host.querySelector<HTMLElement>('.sc-editor-dock-slot[data-side="left"]');
      const rightDock = host.querySelector<HTMLElement>('.sc-editor-dock-slot[data-side="right"]');
      if (
        !centre ||
        !stageColumn ||
        !stage ||
        !workspace ||
        !workspaceScroll ||
        !leftDock ||
        !rightDock
      ) {
        throw new Error("Expected the shell, Stage, workspace, and both docks.");
      }

      const centreRect = centre.getBoundingClientRect();
      const stageColumnRect = stageColumn.getBoundingClientRect();
      const stageRect = stage.getBoundingClientRect();
      const workspaceRect = workspace.getBoundingClientRect();
      const leftDockRect = leftDock.getBoundingClientRect();
      const rightDockRect = rightDock.getBoundingClientRect();

      expect(workspaceRect.left).toBeCloseTo(centreRect.left, 5);
      expect(workspaceRect.right).toBeCloseTo(centreRect.right, 5);
      expect(stageRect.left).toBeCloseTo(stageColumnRect.left, 5);
      expect(stageRect.right).toBeCloseTo(stageColumnRect.right, 5);
      expect(leftDockRect.right).toBeLessThanOrEqual(workspaceRect.left);
      expect(workspaceRect.right).toBeLessThanOrEqual(rightDockRect.left);
      expect(workspaceRect.top).toBeGreaterThanOrEqual(stageRect.bottom);
      expect(getComputedStyle(workspace).overflowY).toBe("hidden");
      expect(getComputedStyle(workspaceScroll).overflowY).toBe("auto");
      expect(host.scrollWidth).toBeLessThanOrEqual(host.clientWidth);
      expect(host.scrollHeight).toBe(scrollHeightWithoutWorkspace);

      const shell = host.querySelector<HTMLElement>(".sc-editor-shell");
      const leftRailSlot = host.querySelector<HTMLElement>(
        '.sc-editor-rail-slot[data-side="left"]',
      );
      const rightRailSlot = host.querySelector<HTMLElement>(
        '.sc-editor-rail-slot[data-side="right"]',
      );
      const leftRail = host.querySelector<HTMLElement>('.sc-editor-rail[data-side="left"]');
      const rightRail = host.querySelector<HTMLElement>('.sc-editor-rail[data-side="right"]');
      const leftPill = host.querySelector<HTMLElement>(
        '.sc-editor-rail[data-side="left"] .sc-editor-rail-frame',
      );
      const rightPill = host.querySelector<HTMLElement>(
        '.sc-editor-rail[data-side="right"] .sc-editor-rail-frame',
      );
      if (
        !shell ||
        !leftRailSlot ||
        !rightRailSlot ||
        !leftRail ||
        !rightRail ||
        !leftPill ||
        !rightPill
      ) {
        throw new Error("Expected the shell, both rail slots, both rails, and both pills.");
      }

      const shellRect = shell.getBoundingClientRect();
      const leftRailSlotRect = leftRailSlot.getBoundingClientRect();
      const rightRailSlotRect = rightRailSlot.getBoundingClientRect();

      // The bar spans rails + stage: its edges reach past both rail slots.
      expect(workspaceRect.left).toBeLessThanOrEqual(leftRailSlotRect.left);
      expect(workspaceRect.right).toBeGreaterThanOrEqual(rightRailSlotRect.right);

      // Both docks stay full height, from shell top to shell bottom.
      for (const dockRect of [leftDockRect, rightDockRect]) {
        expect(Math.abs(dockRect.top - shellRect.top)).toBeLessThanOrEqual(1);
        expect(Math.abs(dockRect.bottom - shellRect.bottom)).toBeLessThanOrEqual(1);
      }

      // Each rail pill sits centred in the space above the bar …
      const midpointY = (stageRect.top + workspaceRect.top) / 2;
      for (const pill of [leftPill, rightPill]) {
        const pillRect = pill.getBoundingClientRect();
        expect(Math.abs((pillRect.top + pillRect.bottom) / 2 - midpointY)).toBeLessThanOrEqual(2);
      }

      // … and no rail box overlaps the bar.
      for (const rail of [leftRail, rightRail]) {
        expect(rail.getBoundingClientRect().bottom).toBeLessThanOrEqual(workspaceRect.top + 1);
      }
    } finally {
      flushSync(() => root.unmount());
      host.remove();
    }
  });

  it("keeps a usable Stage when keyboard resizing reaches the maximum in a short shell", () => {
    const host = document.createElement("div");
    host.style.width = "900px";
    host.style.height = "360px";
    document.body.append(host);
    const root = createRoot(host);

    try {
      flushSync(() => {
        root.render(
          <EditorShell
            scrollModel="contained"
            stage={<main>Stage</main>}
            bottomWorkspace={timelinePanel()}
          />,
        );
      });
      const handle = host.querySelector<HTMLButtonElement>(".sc-editor-bottom-panel-resize-handle");
      const stage = host.querySelector<HTMLElement>(".sc-editor-stage");
      const workspace = host.querySelector<HTMLElement>(".sc-editor-bottom-panel");
      if (!handle || !stage || !workspace) throw new Error("Expected short shell workspace.");
      flushSync(() => {
        handle.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
      });

      expect(workspace.getBoundingClientRect().height).toBeLessThanOrEqual(200);
      expect(stage.getBoundingClientRect().height).toBeGreaterThanOrEqual(160);
      expect(handle).toHaveAttribute("aria-valuemax", "200");
      expect(handle).toHaveAttribute("aria-valuenow", "200");
      expect(host.scrollHeight).toBeLessThanOrEqual(host.clientHeight);

      flushSync(() => {
        handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      });
      expect(handle).toHaveAttribute("aria-valuenow", "184");
      expect(stage.getBoundingClientRect().height).toBeGreaterThanOrEqual(176);
    } finally {
      flushSync(() => root.unmount());
      host.remove();
    }
  });

  it("keeps a usable Stage when pointer resizing reaches the maximum in a short shell", () => {
    const host = document.createElement("div");
    host.style.width = "900px";
    host.style.height = "360px";
    document.body.append(host);
    const root = createRoot(host);

    try {
      flushSync(() => {
        root.render(
          <EditorShell
            scrollModel="contained"
            stage={<main>Stage</main>}
            bottomWorkspace={timelinePanel()}
          />,
        );
      });
      const handle = host.querySelector<HTMLButtonElement>(".sc-editor-bottom-panel-resize-handle");
      const stage = host.querySelector<HTMLElement>(".sc-editor-stage");
      const workspace = host.querySelector<HTMLElement>(".sc-editor-bottom-panel");
      if (!handle || !stage || !workspace) throw new Error("Expected short shell workspace.");
      handle.setPointerCapture = () => undefined;

      flushSync(() => {
        handle.dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            button: 0,
            clientY: 300,
            pointerId: 7,
          }),
        );
        handle.dispatchEvent(
          new PointerEvent("pointermove", { bubbles: true, clientY: -1_000, pointerId: 7 }),
        );
      });

      expect(workspace.getBoundingClientRect().height).toBeLessThanOrEqual(200);
      expect(stage.getBoundingClientRect().height).toBeGreaterThanOrEqual(160);
      expect(handle).toHaveAttribute("aria-valuemax", "200");
      expect(handle).toHaveAttribute("aria-valuenow", "200");
      expect(host.scrollHeight).toBeLessThanOrEqual(host.clientHeight);
    } finally {
      flushSync(() => root.unmount());
      host.remove();
    }
  });

  it("keeps the stage fixed while reserved rail content becomes ready", () => {
    const host = document.createElement("div");
    host.style.width = "800px";
    document.body.append(host);
    const root = createRoot(host);

    try {
      flushSync(() => {
        root.render(
          <EditorShell
            reserveLeftRail
            reserveRightRail
            stage={<main data-testid="stage">Stage</main>}
          />,
        );
      });

      const stage = host.querySelector<HTMLElement>(".sc-editor-stage");
      if (!stage) throw new Error("Expected the editor stage.");
      const before = stage.getBoundingClientRect();

      expect(host.querySelectorAll(".sc-editor-rail-slot")).toHaveLength(2);
      expect(host.querySelectorAll(".sc-editor-rail-viewport")).toHaveLength(0);

      flushSync(() => {
        root.render(
          <EditorShell
            reserveLeftRail
            reserveRightRail
            leftRail={<div>Left tools</div>}
            rightRail={<div>Right tools</div>}
            stage={<main data-testid="stage">Stage</main>}
          />,
        );
      });

      const after = stage.getBoundingClientRect();

      expect(host.querySelectorAll(".sc-editor-rail-viewport")).toHaveLength(2);
      expect(after.left).toBeCloseTo(before.left, 5);
      expect(after.width).toBeCloseTo(before.width, 5);
    } finally {
      flushSync(() => root.unmount());
      host.remove();
    }
  });

  it.each(["fully", "partially"])(
    "reveals a stage control reached by Tab when %s behind the sticky workspace",
    async (coverage) => {
      const previousViewport = { width: window.innerWidth, height: window.innerHeight };
      await page.viewport(920, 480);
      const host = document.createElement("div");
      host.style.height = "640px";
      const unrelated = document.createElement("button");
      unrelated.textContent = "Unrelated editor root";
      unrelated.style.cssText = "position: absolute; top: 315px; left: 500px";
      document.body.append(host, unrelated);
      const root = createRoot(host);
      const previousScrollY = window.scrollY;

      try {
        flushSync(() => {
          root.render(
            <EditorShell
              style={{ height: "100%" }}
              scrollModel="page"
              stage={
                <main style={{ height: 640, position: "relative" }}>
                  <button style={{ position: "absolute", top: 140, left: 48 }}>
                    First stage control
                  </button>
                  <button style={{ position: "absolute", top: 315, left: 48 }}>
                    Occluded stage control
                  </button>
                </main>
              }
              bottomWorkspace={timelinePanel()}
            />,
          );
        });
        const first = page.getByRole("button", { name: "First stage control" }).element();
        const target = page.getByRole("button", { name: "Occluded stage control" }).element();
        const panel = requirePresent(host.querySelector(".sc-editor-bottom-panel"));
        window.scrollTo(0, 0);
        if (!(target instanceof HTMLButtonElement)) throw new Error("Expected a stage button.");
        const workspaceTop = panel.getBoundingClientRect().top;
        const initialTarget = target.getBoundingClientRect();
        if (coverage === "partially") {
          target.style.top = `${315 + workspaceTop - initialTarget.top - initialTarget.height / 2}px`;
          expect(target.getBoundingClientRect().top).toBeLessThan(workspaceTop);
          expect(target.getBoundingClientRect().bottom).toBeGreaterThan(workspaceTop);
        } else {
          expect(initialTarget.top).toBeGreaterThan(workspaceTop);
        }
        unrelated.focus({ preventScroll: true });
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        expect(window.scrollY).toBe(0);
        expect(unrelated).toHaveFocus();
        if (!(first instanceof HTMLElement)) throw new Error("Expected a stage button");
        first.focus();
        await userEvent.keyboard("{Tab}");

        await expect
          .poll(() => {
            const { x, y, width, height } = target.getBoundingClientRect();
            return target.contains(document.elementFromPoint(x + width / 2, y + height / 2));
          })
          .toBe(true);
        await expect
          .poll(() => target.getBoundingClientRect().bottom)
          .toBeLessThanOrEqual(panel.getBoundingClientRect().top);
        expect(target).toHaveFocus();
        expect(getComputedStyle(panel).position).toBe("sticky");
      } finally {
        flushSync(() => root.unmount());
        host.remove();
        unrelated.remove();
        await page.viewport(previousViewport.width, previousViewport.height);
        window.scrollTo(0, previousScrollY);
      }
    },
  );

  it.each(["nested shell", "embedded scrollport", "large editable"])(
    "preserves page scroll when focusing a stage target in a %s",
    async (scenario) => {
      const previousViewport = { width: window.innerWidth, height: window.innerHeight };
      const previousScrollY = window.scrollY;
      await page.viewport(920, 480);
      const host = document.createElement("div");
      host.style.marginTop = "64px";
      const footer = document.createElement("div");
      footer.style.height = "960px";
      if (scenario === "embedded scrollport") {
        host.style.height = "400px";
        host.style.overflowY = "auto";
      }
      document.body.append(host, footer);
      const root = createRoot(host);
      let nestedRoot: ReturnType<typeof createRoot> | undefined;

      try {
        flushSync(() => {
          root.render(
            <EditorShell
              scrollModel="page"
              stage={
                <main style={{ height: 1600, position: "relative" }}>
                  {scenario === "nested shell" ? (
                    <div data-testid="nested-root" />
                  ) : scenario === "large editable" ? (
                    <div
                      data-testid="focus-target"
                      contentEditable
                      suppressContentEditableWarning
                      style={{ position: "absolute", top: 120, left: 48, height: 1100 }}
                    >
                      Native selection
                    </div>
                  ) : (
                    <button data-testid="focus-target" style={{ position: "absolute", left: 48 }}>
                      Embedded stage control
                    </button>
                  )}
                </main>
              }
              bottomWorkspace={timelinePanel()}
            />,
          );
        });
        if (scenario === "nested shell") {
          const nestedHost = requirePresent(host.querySelector('[data-testid="nested-root"]'));
          const inner = createRoot(nestedHost);
          nestedRoot = inner;
          flushSync(() => {
            inner.render(
              <EditorShell
                scrollModel="page"
                stage={
                  <button data-testid="focus-target" style={{ position: "absolute", left: 48 }}>
                    Nested stage control
                  </button>
                }
              />,
            );
          });
        }

        window.scrollTo(0, 32);
        if (scenario === "embedded scrollport") host.scrollTop = 64;
        const localScrollTop = host.scrollTop;
        const pageScrollY = window.scrollY;
        expect(pageScrollY).toBe(32);
        if (scenario === "embedded scrollport") expect(localScrollTop).toBe(64);

        const panel = requirePresent(host.querySelector(".sc-editor-bottom-panel"));
        const target = requirePresent(
          host.querySelector<HTMLElement>('[data-testid="focus-target"]'),
        );
        const workspace = panel.getBoundingClientRect();
        const selection = requirePresent(window.getSelection());
        if (scenario === "large editable") {
          const focus = target.getBoundingClientRect();
          expect(focus.top).toBeLessThan(workspace.top);
          expect(focus.bottom).toBeGreaterThan(workspace.bottom);
          expect(focus.height).toBeGreaterThan(window.innerHeight);
        } else {
          target.style.top = "0px";
          target.style.top = `${workspace.top - target.getBoundingClientRect().top + 12}px`;
          const focus = target.getBoundingClientRect();
          expect(focus.top).toBeGreaterThan(workspace.top);
          expect(focus.bottom).toBeLessThan(workspace.bottom);
          expect(focus.top).toBeLessThan(window.innerHeight);
        }

        target.focus({ preventScroll: true });
        if (scenario === "large editable") {
          const textNode = requirePresent(target.firstChild);
          selection.setBaseAndExtent(textNode, 12, textNode, 0);
        }
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

        expect(target).toHaveFocus();
        expect(window.scrollY).toBe(pageScrollY);
        expect(host.scrollTop).toBe(localScrollTop);
        if (scenario === "large editable") {
          expect(selection.anchorNode).toBe(target.firstChild);
          expect(selection.anchorOffset).toBe(12);
          expect(selection.focusNode).toBe(target.firstChild);
          expect(selection.focusOffset).toBe(0);
          expect(selection.toString()).toBe("Native selec");
        }
      } finally {
        flushSync(() => {
          nestedRoot?.unmount();
          root.unmount();
        });
        host.remove();
        footer.remove();
        await page.viewport(previousViewport.width, previousViewport.height);
        window.scrollTo(0, previousScrollY);
      }
    },
  );

  it("keeps an oversized workspace header and body reachable at 320px with enlarged text", async () => {
    const host = document.createElement("div");
    host.style.width = "320px";
    host.style.height = "640px";
    const rootStyle = document.documentElement.style;
    const previousFontSize = rootStyle.fontSize;
    rootStyle.fontSize = "200%";
    document.body.append(host);
    const root = createRoot(host);

    try {
      flushSync(() => {
        root.render(
          <EditorShell
            scrollModel="contained"
            stage={<main>Stage</main>}
            bottomWorkspace={
              <EditorBottomPanel
                tabsLabel="Surface workspace"
                activeTabId="timeline"
                onTabChange={() => undefined}
                onClose={() => undefined}
                headerActions={
                  <button style={{ minHeight: "10rem", maxWidth: "100%" }}>Workspace action</button>
                }
                tabs={[
                  {
                    id: "timeline",
                    label: "Timeline",
                    content: (
                      <div>
                        <div style={{ height: "8rem" }} />
                        <button>Last workspace action</button>
                      </div>
                    ),
                  },
                  { id: "interactions", label: "Interactions", content: null },
                ]}
              />
            }
          />,
        );
      });
      const size = page.getByRole("combobox", { name: "Bottom workspace size" });
      const content = requirePresent(
        host.querySelector<HTMLElement>(".sc-editor-bottom-panel-content"),
      );
      const body = requirePresent(
        host.querySelector<HTMLElement>(".sc-editor-bottom-panel-scroll"),
      );
      const lastAction = page.getByRole("button", { name: "Last workspace action" });
      for (const value of ["default", "large"]) {
        await size.selectOptions(value);
        expect(body.clientHeight).toBeGreaterThan(0);
        expect(body.scrollHeight).toBeGreaterThan(body.clientHeight);
        expect(host.scrollWidth).toBe(host.clientWidth);
        content.scrollTop = content.scrollHeight;
        body.scrollTop = body.scrollHeight;
        const { x, y, width, height } = lastAction.element().getBoundingClientRect();
        expect(
          lastAction.element().contains(document.elementFromPoint(x + width / 2, y + height / 2)),
        ).toBe(true);
      }
      await size.selectOptions("collapsed");
      expect(content).toHaveAttribute("hidden");
      await size.selectOptions("restore");
      await expect.element(lastAction).toBeVisible();
    } finally {
      flushSync(() => root.unmount());
      host.remove();
      rootStyle.fontSize = previousFontSize;
    }
  });

  it("pins the bottom workspace to the viewport bottom while the page scrolls", () => {
    const host = document.createElement("div");
    host.style.width = "1200px";
    document.body.append(host);
    const root = createRoot(host);
    const previousScrollY = window.scrollY;

    try {
      flushSync(() => {
        root.render(
          <EditorShell
            scrollModel="page"
            stage={<main style={{ height: 3000 }}>Stage</main>}
            bottomWorkspace={timelinePanel()}
          />,
        );
      });
      const workspace = host.querySelector<HTMLElement>(".sc-editor-bottom-panel");
      if (!workspace) throw new Error("Expected the bottom workspace.");

      window.scrollTo(0, 800);
      const workspaceRect = workspace.getBoundingClientRect();

      expect(Math.abs(workspaceRect.bottom - window.innerHeight)).toBeLessThanOrEqual(1);

      const stage = host.querySelector<HTMLElement>(".sc-editor-stage");
      if (!stage) throw new Error("Expected the Stage.");
      expect(getComputedStyle(stage).paddingBottom).toBe(`${Math.round(workspaceRect.height)}px`);
    } finally {
      window.scrollTo(0, previousScrollY);
      flushSync(() => root.unmount());
      host.remove();
    }
  });

  it("keeps 100%-height preview children at the full stage height under the pinned bar", () => {
    const host = document.createElement("div");
    host.style.width = "885px";
    host.style.height = "783px";
    document.body.append(host);
    const root = createRoot(host);

    try {
      flushSync(() => {
        root.render(
          <div
            className="sc-scaffold-authoring-workspace"
            data-preview-mode="slideshow"
            style={{ height: "100%" }}
          >
            <EditorShell
              scrollModel="page"
              stage={
                <div data-testid="preview-chain" style={{ height: "100%" }}>
                  <div data-testid="preview-child" style={{ height: "100%" }} />
                </div>
              }
              bottomWorkspace={
                <EditorBottomPanel
                  tabsLabel="Surface workspace"
                  tabs={[
                    {
                      id: "timeline",
                      label: "Timeline",
                      content: <section>Timeline workspace</section>,
                    },
                  ]}
                  activeTabId="timeline"
                  onTabChange={() => undefined}
                  onClose={() => undefined}
                  initialHeightPx={316}
                />
              }
            />
          </div>,
        );
      });

      const stage = host.querySelector<HTMLElement>(".sc-editor-stage");
      const child = host.querySelector<HTMLElement>("[data-testid='preview-child']");
      const workspace = host.querySelector<HTMLElement>(".sc-editor-bottom-panel");
      if (!stage || !child || !workspace) {
        throw new Error("Expected the Stage, the preview child, and the bar.");
      }

      expect(Math.round(workspace.getBoundingClientRect().height)).toBe(316);
      expect(getComputedStyle(stage).paddingBottom).toBe("0px");
      expect(child.getBoundingClientRect().height).toBeCloseTo(stage.clientHeight, 0);
    } finally {
      flushSync(() => root.unmount());
      host.remove();
    }
  });

  it("adapts wide docks into dismissible overlays with inert background and preserves dock state across resize", async () => {
    const host = document.createElement("div");
    host.style.width = "1280px";
    host.style.height = "600px";
    document.body.append(host);
    const root = createRoot(host);
    let leftDismissCount = 0;
    let rightDismissCount = 0;

    try {
      const renderShell = (showLeft: boolean, showRight: boolean) => {
        flushSync(() => {
          root.render(
            <EditorShell
              leftNavigatorDock={
                showLeft ? (
                  <aside style={{ width: 300 }}>
                    <input aria-label="Outline draft" defaultValue="" />
                    <button type="button" onClick={() => (leftDismissCount += 1)}>
                      Close outline
                    </button>
                  </aside>
                ) : null
              }
              leftRail={<div>Left tools</div>}
              rightRail={<div>Right tools</div>}
              dock={
                showRight ? (
                  <aside style={{ width: 380 }}>
                    <input aria-label="Agent draft" defaultValue="" />
                    <button type="button" onClick={() => (rightDismissCount += 1)}>
                      Close agent
                    </button>
                  </aside>
                ) : null
              }
              onLeftNavigatorDockDismiss={() => {
                leftDismissCount += 1;
              }}
              onDockDismiss={() => {
                rightDismissCount += 1;
              }}
              stage={
                <main>
                  <button type="button">Stage control</button>
                </main>
              }
            />,
          );
        });
      };

      renderShell(true, true);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

      const leftSlot = requirePresent(
        host.querySelector<HTMLElement>('.sc-editor-dock-slot[data-side="left"]'),
      );
      const rightSlot = requirePresent(
        host.querySelector<HTMLElement>('.sc-editor-dock-slot[data-side="right"]'),
      );
      const centre = requirePresent(host.querySelector<HTMLElement>(".sc-editor-centre"));
      const stage = requirePresent(host.querySelector<HTMLElement>(".sc-editor-stage"));

      expect(leftSlot.dataset["presentation"]).toBe("inline");
      expect(rightSlot.dataset["presentation"]).toBe("inline");
      expect(centre.inert).toBe(false);

      // Type into both dock inputs to verify resize never unmounts or loses data.
      const outlineDraft = requirePresent(
        host.querySelector<HTMLInputElement>('input[aria-label="Outline draft"]'),
      );
      const agentDraft = requirePresent(
        host.querySelector<HTMLInputElement>('input[aria-label="Agent draft"]'),
      );
      outlineDraft.value = "Keep outline state";
      agentDraft.value = "Keep agent state";

      // Shrink shell to 390px: docks adapt to overlay without horizontal overflow or stage collapse.
      host.style.width = "390px";
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

      expect(host.scrollWidth).toBeLessThanOrEqual(host.clientWidth + 1);
      expect(stage.getBoundingClientRect().width).toBeGreaterThanOrEqual(200);
      expect(stage.closest("[inert]")).not.toBeNull();
      expect(centre.getAttribute("aria-hidden")).toBeNull();
      expect(host.querySelector('[data-testid="editor-dock-backdrop"]')).not.toBeNull();

      // Backdrop click dismisses active overlay dock.
      requirePresent(
        host.querySelector<HTMLElement>('[data-testid="editor-dock-backdrop"]'),
      ).click();
      expect(leftDismissCount + rightDismissCount).toBe(1);

      // Escape key dismisses active overlay dock.
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(leftDismissCount + rightDismissCount).toBe(2);

      // Resize back to 1280px: both docks return inline with exact DOM instances and values intact.
      host.style.width = "1280px";
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

      expect(leftSlot.dataset["presentation"]).toBe("inline");
      expect(rightSlot.dataset["presentation"]).toBe("inline");
      expect(centre.inert).toBe(false);
      expect(host.querySelector<HTMLInputElement>('input[aria-label="Outline draft"]')).toBe(
        outlineDraft,
      );
      expect(host.querySelector<HTMLInputElement>('input[aria-label="Agent draft"]')).toBe(
        agentDraft,
      );
      expect(outlineDraft.value).toBe("Keep outline state");
      expect(agentDraft.value).toBe("Keep agent state");
    } finally {
      flushSync(() => root.unmount());
      host.remove();
    }
  });

  it("isolates background workspace without leaking aria-hidden and preserves original and nested modal inert ownership", async () => {
    const host = document.createElement("div");
    host.style.width = "390px";
    host.style.height = "600px";
    document.body.append(host);
    const root = createRoot(host);

    try {
      const renderShell = (showOutline: boolean) => {
        flushSync(() => {
          root.render(
            <EditorShell
              leftNavigatorDock={
                showOutline ? (
                  <aside style={{ width: 300 }}>
                    <button type="button">Outline action</button>
                  </aside>
                ) : null
              }
              leftRail={<button type="button">Left tool</button>}
              rightRail={<button type="button">Right tool</button>}
              bottomWorkspace={<section>Bottom workspace</section>}
              stage={
                <div data-testid="editor-root">
                  <div data-testid="editor-chrome">
                    <button type="button">Stage button</button>
                  </div>
                  <div data-testid="preexisting-inert" inert>
                    Already inert
                  </div>
                  <div data-testid="preexisting-aria-hidden" aria-hidden="true">
                    Decorative
                  </div>
                  <div data-scaffold-overlay-host="" data-testid="overlay-host">
                    <div data-testid="nested-modal">Modal content</div>
                  </div>
                </div>
              }
            />,
          );
        });
      };

      renderShell(true);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

      const leftRailSlot = requirePresent(
        host.querySelector<HTMLElement>('.sc-editor-rail-slot[data-side="left"]'),
      );
      const rightRailSlot = requirePresent(
        host.querySelector<HTMLElement>('.sc-editor-rail-slot[data-side="right"]'),
      );
      const bottomSlot = requirePresent(
        host.querySelector<HTMLElement>(".sc-editor-bottom-panel-slot"),
      );
      const editorRoot = requirePresent(
        host.querySelector<HTMLElement>('[data-testid="editor-root"]'),
      );
      const editorChrome = requirePresent(
        host.querySelector<HTMLElement>('[data-testid="editor-chrome"]'),
      );
      const preexistingInert = requirePresent(
        host.querySelector<HTMLElement>('[data-testid="preexisting-inert"]'),
      );
      const preexistingAriaHidden = requirePresent(
        host.querySelector<HTMLElement>('[data-testid="preexisting-aria-hidden"]'),
      );
      const overlayHost = requirePresent(
        host.querySelector<HTMLElement>('[data-testid="overlay-host"]'),
      );
      const nestedModal = requirePresent(
        host.querySelector<HTMLElement>('[data-testid="nested-modal"]'),
      );

      // Background workspace is inert while overlay host remains reachable.
      expect(leftRailSlot.closest("[inert]")).not.toBeNull();
      expect(rightRailSlot.closest("[inert]")).not.toBeNull();
      expect(bottomSlot.closest("[inert]")).not.toBeNull();
      expect(editorChrome.closest("[inert]")).not.toBeNull();
      expect(overlayHost.closest("[inert]")).toBeNull();
      expect(nestedModal.closest("[inert]")).toBeNull();

      // Simulate a nested modal taking inert ownership inside editorRoot while overlay is active.
      const releaseNestedModal = inertOthers([nestedModal], editorRoot, "data-test-nested-modal");

      // Resize to desktop (overlay closes) while nested modal is STILL open.
      host.style.width = "1280px";
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

      // Shell chrome/rails are restored with zero leaked aria-hidden or inert attributes.
      expect(leftRailSlot.closest("[inert]")).toBeNull();
      expect(rightRailSlot.closest("[inert]")).toBeNull();
      expect(bottomSlot.closest("[inert]")).toBeNull();
      expect(leftRailSlot.getAttribute("aria-hidden")).toBeNull();
      expect(rightRailSlot.getAttribute("aria-hidden")).toBeNull();
      expect(bottomSlot.getAttribute("aria-hidden")).toBeNull();
      expect(editorChrome.getAttribute("aria-hidden")).toBeNull();

      // Nested modal still owns inert on editorChrome until released.
      expect(editorChrome.hasAttribute("inert")).toBe(true);

      // Release nested modal: editorChrome becomes active again, while preexisting states stay intact.
      releaseNestedModal();
      expect(editorChrome.hasAttribute("inert")).toBe(false);
      expect(editorChrome.getAttribute("aria-hidden")).toBeNull();
      expect(preexistingInert.hasAttribute("inert")).toBe(true);
      expect(preexistingAriaHidden.getAttribute("aria-hidden")).toBe("true");

      // Re-enter overlay at 390px and close via unmounting dock: no aria-hidden leak on close either.
      host.style.width = "390px";
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      expect(leftRailSlot.closest("[inert]")).not.toBeNull();

      renderShell(false);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      expect(leftRailSlot.closest("[inert]")).toBeNull();
      expect(leftRailSlot.getAttribute("aria-hidden")).toBeNull();
      expect(rightRailSlot.getAttribute("aria-hidden")).toBeNull();
      expect(editorChrome.getAttribute("aria-hidden")).toBeNull();
      expect(bottomSlot.getAttribute("aria-hidden")).toBeNull();
      expect(preexistingInert.hasAttribute("inert")).toBe(true);
      expect(preexistingAriaHidden.getAttribute("aria-hidden")).toBe("true");
    } finally {
      flushSync(() => root.unmount());
      host.remove();
    }
  });

  it("tracks late mount, replacement, and removal of overlay hosts while an overlay dock is active", async () => {
    const host = document.createElement("div");
    host.style.width = "390px";
    host.style.height = "600px";
    document.body.append(host);
    const root = createRoot(host);

    try {
      const renderShell = (overlayHostKey: "none" | "first" | "second") => {
        flushSync(() => {
          root.render(
            <EditorShell
              leftNavigatorDock={
                <aside style={{ width: 300 }}>
                  <button type="button">Outline action</button>
                </aside>
              }
              leftRail={<button type="button">Left tool</button>}
              stage={
                <div data-testid="stage-root">
                  <div data-testid="stage-content">
                    <button type="button">Stage control</button>
                  </div>
                  {overlayHostKey !== "none" ? (
                    <div
                      key={overlayHostKey}
                      data-scaffold-overlay-host=""
                      data-testid={`overlay-host-${overlayHostKey}`}
                    >
                      <button type="button">Sheet button ({overlayHostKey})</button>
                    </div>
                  ) : null}
                </div>
              }
            />,
          );
        });
      };

      // 1. Mount overlay BEFORE any overlay host exists in stage.
      renderShell("none");
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

      const stageContent = requirePresent(
        host.querySelector<HTMLElement>('[data-testid="stage-content"]'),
      );
      const leftRailSlot = requirePresent(
        host.querySelector<HTMLElement>('.sc-editor-rail-slot[data-side="left"]'),
      );
      expect(stageContent.closest("[inert]")).not.toBeNull();
      expect(leftRailSlot.closest("[inert]")).not.toBeNull();

      // 2. Overlay host mounts late while overlay dock stays open.
      renderShell("first");
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

      const firstHost = requirePresent(
        host.querySelector<HTMLElement>('[data-testid="overlay-host-first"]'),
      );
      expect(firstHost.closest("[inert]")).toBeNull();
      expect(stageContent.closest("[inert]")).not.toBeNull();
      expect(leftRailSlot.closest("[inert]")).not.toBeNull();

      // 3. Overlay host is replaced with a fresh DOM node while overlay stays open.
      renderShell("second");
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

      const secondHost = requirePresent(
        host.querySelector<HTMLElement>('[data-testid="overlay-host-second"]'),
      );
      expect(secondHost.closest("[inert]")).toBeNull();
      expect(stageContent.closest("[inert]")).not.toBeNull();
      expect(leftRailSlot.closest("[inert]")).not.toBeNull();

      // 4. Overlay host is removed while overlay stays open: centre remains isolated.
      renderShell("none");
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

      expect(stageContent.closest("[inert]")).not.toBeNull();
      expect(leftRailSlot.closest("[inert]")).not.toBeNull();
    } finally {
      flushSync(() => root.unmount());
      host.remove();
    }
  });
});
