import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import "@/styles/globals.css";
import "@/editor/assessment/drag-drop/DragDrop.css";
import "./theme.css";

const mountedRoots: Root[] = [];

afterEach(() => {
  for (const root of mountedRoots.splice(0)) root.unmount();
  document.body.replaceChildren();
});

describe("Scaffold Flow Drag and Drop recipe", () => {
  it.each(["light", "dark"] as const)(
    "themes marker states from Course tokens with non-colour evidence in %s mode",
    async (appearance) => {
      const { host } = mountDragDrop(appearance);
      await waitForCondition(() => host.querySelector(".sc-course-drag-drop-marker") !== null);

      const resting = requireElement<HTMLButtonElement>(
        host,
        '[data-testid="plain-marker"] > button',
      );
      const selected = requireElement<HTMLButtonElement>(
        host,
        '[data-testid="selected-marker"] > button',
      );
      const correct = requireElement<HTMLButtonElement>(
        host,
        '[data-testid="correct-marker"] > button',
      );
      const incorrect = requireElement<HTMLButtonElement>(
        host,
        '[data-testid="incorrect-marker"] > button',
      );
      const restingStyle = getComputedStyle(resting, "::before");
      const selectedStyle = getComputedStyle(selected, "::before");

      expect(restingStyle.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
      expect(restingStyle.borderTopWidth).toBe("2px");
      expect(selectedStyle.backgroundColor).not.toBe(restingStyle.backgroundColor);
      expect(selectedStyle.borderTopColor).not.toBe(restingStyle.borderTopColor);
      expect(getComputedStyle(selected).outlineStyle).toBe("none");

      const correctStyle = getComputedStyle(correct, "::before");
      const incorrectStyle = getComputedStyle(incorrect, "::before");
      expect(correctStyle.borderTopColor).not.toBe(incorrectStyle.borderTopColor);
      expect(correctStyle.backgroundColor).not.toBe(incorrectStyle.backgroundColor);
      // One calm marker border carries the correct state; the incorrect
      // marker retains a dashed non-colour distinction.
      expect(correctStyle.borderTopStyle).toBe("solid");
      expect(incorrectStyle.borderTopStyle).toBe("dashed");

      resting.focus();
      expect(getComputedStyle(resting).outlineStyle).toBe("solid");
      expect(getComputedStyle(resting).outlineWidth).toBe("2px");
    },
  );

  it.each(["light", "dark"] as const)(
    "keeps placed labels legible and the image primary in %s mode",
    async (appearance) => {
      const { host } = mountDragDrop(appearance);
      await waitForCondition(
        () => host.querySelector(".sc-course-drag-drop-marker__label") !== null,
      );

      const label = requireElement<HTMLElement>(
        host,
        '[data-testid="correct-marker"] .sc-course-drag-drop-marker__label',
      );
      const labelStyle = getComputedStyle(label);
      expect(contrastRatio(labelStyle.color, labelStyle.backgroundColor)).toBeGreaterThanOrEqual(
        4.5,
      );

      const layout = requireElement<HTMLElement>(host, ".sc-course-drag-drop-interaction__layout");
      expect(getComputedStyle(layout).borderTopWidth).not.toBe("0px");
      const stage = requireElement<HTMLElement>(host, ".sc-course-drag-drop-stage");
      expect(getComputedStyle(stage).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
      const surface = requireElement<HTMLElement>(stage, "[data-spatial-image-surface]");
      expect(getComputedStyle(surface).borderTopWidth).toBe("0px");
      expect(getComputedStyle(surface).boxShadow).toBe("none");
    },
  );

  it.each(["light", "dark"] as const)(
    "frames the authoring canvas and promotes the bounded fit-stage in %s mode",
    async (appearance) => {
      const { host } = mountAuthoring(appearance);
      await waitForCondition(
        () => host.querySelector(".sc-course-drag-drop-authoring-canvas") !== null,
      );

      const compactCanvas = requireElement<HTMLElement>(
        host,
        '[data-testid="authoring-compact"] .sc-course-drag-drop-authoring-canvas',
      );
      const boundedStage = requireElement<HTMLElement>(host, '[data-testid="authoring-bounded"]');
      const boundedCanvas = requireElement<HTMLElement>(
        boundedStage,
        ".sc-course-drag-drop-authoring-canvas",
      );

      expect(getComputedStyle(compactCanvas).borderTopWidth).not.toBe("0px");
      expect(getComputedStyle(compactCanvas).borderTopLeftRadius).not.toBe("0px");
      expect(getComputedStyle(compactCanvas).boxShadow).not.toBe("none");
      expect(getComputedStyle(boundedStage).borderTopWidth).not.toBe("0px");
      expect(getComputedStyle(boundedStage).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
      expect(getComputedStyle(boundedCanvas).borderTopWidth).toBe("0px");
      expect(getComputedStyle(boundedCanvas).boxShadow).toBe("none");
    },
  );

  it("keeps the keyboard cursor and drag preview visible without structural rules", async () => {
    const { host } = mountDragDrop("light");
    await waitForCondition(
      () => host.querySelector(".sc-course-drag-drop-keyboard-cursor") !== null,
    );

    const cursor = requireElement<HTMLElement>(host, ".sc-course-drag-drop-keyboard-cursor");
    expect(getComputedStyle(cursor).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
    expect(getComputedStyle(cursor).outlineStyle).toBe("solid");

    const preview = requireElement<HTMLElement>(host, ".sc-course-drag-drop-drag-preview > button");
    const previewPaint = getComputedStyle(preview, "::before");
    expect(previewPaint.boxShadow).not.toBe("none");
    expect(previewPaint.borderTopWidth).not.toBe("0px");
    expect(previewPaint.borderTopLeftRadius).toBe("50%");
    expect(
      host.querySelector(".sc-course-drag-drop-drag-preview .sc-course-drag-drop-marker__label"),
    ).toBeNull();
  });

  it("keeps media failure quiet but actionable", async () => {
    const { host } = mountDragDrop("light");
    await waitForCondition(() => host.querySelector('[data-testid="media-alert"]') !== null);

    const retry = requireElement<HTMLButtonElement>(host, '[data-testid="media-alert"] button');
    expect(retry).toBeEnabled();
    expect(retry.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    expect(getComputedStyle(retry).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
  });

  it.each(["light", "dark"] as const)(
    "makes the active marker-bar return target unmistakable in %s mode",
    async (appearance) => {
      const { host } = mountDragDrop(appearance);
      await waitForCondition(
        () => host.querySelector(".sc-course-drag-drop-tray__return-target") !== null,
      );
      const target = requireElement<HTMLElement>(host, ".sc-course-drag-drop-tray__return-target");

      expect(getComputedStyle(target).borderTopStyle).toBe("solid");
      expect(getComputedStyle(target).borderTopLeftRadius).not.toBe("0px");
      expect(getComputedStyle(target).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
    },
  );

  it("adds no structural compensation on top of the family layout", async () => {
    const { host } = mountDragDrop("light");
    await waitForCondition(() => host.querySelector(".sc-course-drag-drop-marker") !== null);

    const themed = host.querySelector('[data-themed="true"]');
    const plain = host.querySelector('[data-themed="false"]');
    if (!(themed instanceof HTMLElement) || !(plain instanceof HTMLElement)) {
      throw new Error("Expected themed and plain Drag Drop fixtures");
    }
    expect(scopedGeometry(themed)).toEqual(scopedGeometry(plain));
  });

  it("fills its region track without overflowing a wide image (RIZ-282)", async () => {
    const { host } = mountInRegion("light", 717);
    await waitForCondition(() => host.querySelector(".sc-course-drag-drop-marker") !== null);

    const region = requireElement<HTMLElement>(host, '[data-testid="region"]');
    const interaction = requireElement<HTMLElement>(host, ".sc-course-drag-drop-interaction");
    const regionWidth = region.getBoundingClientRect().width;
    const interactionWidth = interaction.getBoundingClientRect().width;
    expect(regionWidth).toBeGreaterThan(0);
    // Attempt A/D: the interaction fills its track instead of collapsing to content.
    expect(interactionWidth).toBeGreaterThanOrEqual(regionWidth * 0.9);
    // Attempt C/D: neither the interaction nor the region may overflow (+1 tolerates
    // subpixel rounding between the two measurements).
    expect(interaction.scrollWidth).toBeLessThanOrEqual(interaction.clientWidth + 1);
    expect(region.scrollWidth).toBeLessThanOrEqual(region.clientWidth + 1);
  });
});

function DragDropFixture({ wideImage = false }: { wideImage?: boolean }) {
  return (
    <section className="sc-course-drag-drop-interaction" data-drag-drop-presentation="inline">
      <div className="sc-course-drag-drop-interaction__layout">
        <div className="sc-course-drag-drop-stage">
          <div data-spatial-image-surface="" data-spatial-image-surface-state="ready">
            {wideImage ? (
              <img
                alt="Map"
                height={500}
                src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='944' height='500'%3E%3Crect width='944' height='500' fill='%23cbd5e1'/%3E%3C/svg%3E"
                width={944}
              />
            ) : null}
            <span
              className="sc-course-drag-drop-marker"
              data-course-state="correct"
              data-edge-x="middle"
              data-edge-y="top"
              data-testid="correct-marker"
              style={{ left: "25%", top: "30%" }}
            >
              <button aria-label="Placed London" type="button">
                <span aria-hidden>⌖</span>
              </button>
              <span className="sc-course-drag-drop-marker__label">London</span>
            </span>
            <span
              className="sc-course-drag-drop-marker"
              data-course-state="incorrect"
              data-edge-x="right"
              data-edge-y="bottom"
              data-testid="incorrect-marker"
              style={{ left: "90%", top: "85%" }}
            >
              <button aria-label="Placed Paris" type="button">
                <span aria-hidden>⚑</span>
              </button>
              <span className="sc-course-drag-drop-marker__label">Paris</span>
            </span>
            <span
              className="sc-course-drag-drop-marker"
              data-edge-x="middle"
              data-edge-y="top"
              data-selected=""
              data-testid="selected-marker"
              style={{ left: "55%", top: "40%" }}
            >
              <button aria-label="Placed Madrid" aria-pressed="true" type="button">
                <span aria-hidden>●</span>
              </button>
              <span className="sc-course-drag-drop-marker__label">Madrid</span>
            </span>
            <span
              className="sc-course-drag-drop-marker"
              data-edge-x="left"
              data-edge-y="top"
              data-testid="plain-marker"
              style={{ left: "10%", top: "20%" }}
            >
              <button aria-label="Placed Rome" type="button">
                <span aria-hidden>●</span>
              </button>
              <span className="sc-course-drag-drop-marker__label">Rome</span>
            </span>
            <button
              aria-label="Position Berlin"
              className="sc-course-drag-drop-keyboard-cursor"
              data-drag-drop-keyboard-cursor=""
              type="button"
            >
              <span aria-hidden>●</span>
            </button>
          </div>
          <div data-testid="media-alert" role="alert">
            <p>The background image is unavailable.</p>
            <button type="button">Retry image</button>
          </div>
        </div>
        <aside
          aria-label="Markers"
          className="sc-course-drag-drop-tray"
          data-drag-drop-return-state="active"
        >
          <div className="sc-course-drag-drop-tray__return-target">Drop to return</div>
          <div className="sc-course-drag-drop-tray__header">
            <h3>Markers to place</h3>
            <span className="sc-course-drag-drop-interaction__progress">0 / 2</span>
          </div>
          <div className="sc-course-drag-drop-tray__unplaced">
            <span className="sc-course-drag-drop-source">
              <button aria-label="Select Berlin for placement" aria-pressed="true" type="button">
                <span aria-hidden>●</span>
                <span>Berlin</span>
              </button>
            </span>
            <span className="sc-course-drag-drop-source">
              <button aria-label="Select Oslo for placement" aria-pressed="false" type="button">
                <span aria-hidden>●</span>
                <span>Oslo</span>
              </button>
            </span>
          </div>
          <div className="sc-course-drag-drop-tray__actions">
            <button className="sc-course-drag-drop-tray__reset" type="button">
              Reset
            </button>
          </div>
        </aside>
      </div>
      <span
        className="sc-course-drag-drop-marker sc-course-drag-drop-drag-preview"
        data-edge-x="middle"
        data-edge-y="top"
      >
        <button type="button">
          <span aria-hidden>●</span>
        </button>
      </span>
    </section>
  );
}

function mountDragDrop(appearance: "light" | "dark") {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mountedRoots.push(root);
  root.render(
    <>
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance={appearance}>
        <div data-themed="true">
          <DragDropFixture />
        </div>
      </CourseThemeProvider>
      <div data-themed="false">
        <DragDropFixture />
      </div>
    </>,
  );
  return { host };
}

function mountAuthoring(appearance: "light" | "dark") {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mountedRoots.push(root);
  root.render(
    <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance={appearance}>
      <DragDropAuthoringFixture />
    </CourseThemeProvider>,
  );
  return { host };
}

function DragDropAuthoringFixture() {
  return (
    <section className="sc-course-drag-drop-authoring-shell">
      <div
        className="sc-course-drag-drop-authoring-fit-stage"
        data-drag-drop-authoring-presentation="compact"
        data-testid="authoring-compact"
      >
        <div className="sc-course-drag-drop-authoring-canvas" data-spatial-image-surface="" />
      </div>
      <div
        className="sc-course-drag-drop-authoring-fit-stage"
        data-drag-drop-authoring-presentation="bounded"
        data-testid="authoring-bounded"
      >
        <div className="sc-course-drag-drop-authoring-canvas" data-spatial-image-surface="" />
      </div>
    </section>
  );
}

function mountInRegion(appearance: "light" | "dark", regionWidth: number) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mountedRoots.push(root);
  root.render(
    <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance={appearance}>
      <div
        data-testid="region"
        data-themed="true"
        style={{
          display: "grid",
          gridTemplateColumns: "44px minmax(0, 1fr)",
          width: `${regionWidth}px`,
        }}
      >
        <span data-testid="shell-ordinal" style={{ width: "44px" }} />
        <div data-node="drag-drop-canvas">
          <DragDropFixture wideImage />
        </div>
      </div>
    </CourseThemeProvider>,
  );
  return { host };
}

function scopedGeometry(scope: HTMLElement): Record<string, string> {
  const geometry: Record<string, string> = {};
  const pick = (selector: string, properties: readonly string[]): void => {
    const element = scope.querySelector<HTMLElement>(selector);
    if (!element) throw new Error(`Expected ${selector}`);
    const style = getComputedStyle(element);
    for (const property of properties) {
      geometry[`${selector}::${property}`] = style.getPropertyValue(property);
    }
  };
  pick(".sc-course-drag-drop-interaction", ["display"]);
  pick(".sc-course-drag-drop-interaction__layout", ["display"]);
  pick(".sc-course-drag-drop-stage", ["display", "overflow"]);
  pick(".sc-course-drag-drop-tray", ["display", "overflow", "max-height"]);
  pick(".sc-course-drag-drop-marker", ["position"]);
  pick(".sc-course-drag-drop-tray__actions", ["position", "display"]);
  return geometry;
}

function requireElement<ElementType extends Element>(
  root: ParentNode,
  selector: string,
): ElementType {
  const element = root.querySelector<ElementType>(selector);
  if (!element) throw new Error(`Expected ${selector}`);
  return element;
}

async function waitForCondition(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (condition()) return;
    await new Promise(requestAnimationFrame);
  }
  throw new Error("Timed out waiting for browser render");
}

function contrastRatio(foreground: string, background: string): number {
  const foregroundLuminance = relativeLuminance(parseRgb(foreground));
  const backgroundLuminance = relativeLuminance(parseRgb(background));
  const lighter = Math.max(foregroundLuminance, backgroundLuminance);
  const darker = Math.min(foregroundLuminance, backgroundLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

function parseRgb(value: string): [number, number, number] {
  const channels = value
    .match(/[\d.]+/g)
    ?.slice(0, 3)
    .map(Number);
  const [red, green, blue] = channels ?? [];
  if (red === undefined || green === undefined || blue === undefined) {
    throw new Error(`Expected RGB colour, received: ${value}`);
  }
  return [red, green, blue];
}

function relativeLuminance([red, green, blue]: [number, number, number]): number {
  const linearize = (channel: number) => {
    const normalized = channel / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return linearize(red) * 0.2126 + linearize(green) * 0.7152 + linearize(blue) * 0.0722;
}
