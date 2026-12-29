import { createRoot, type Root } from "react-dom/client";
import { useEffect, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { userEvent } from "vite-plus/test/browser/context";

import "@/editor/frame/view/bounded-placement.css";

import { emptyPdfEmbedData } from "./content";
import "./PdfEmbed.css";
import { PdfEmbedSurface } from "./PdfEmbedSurface";

vi.mock("react-pdf", () => ({
  pdfjs: { GlobalWorkerOptions: {} },
  Document({
    children,
    className,
    onLoadSuccess,
  }: {
    children: ReactNode;
    className?: string;
    onLoadSuccess?: (result: { numPages: number }) => void;
  }) {
    useEffect(() => {
      onLoadSuccess?.({ numPages: 3 });
    }, [onLoadSuccess]);
    return <div className={className}>{children}</div>;
  },
  Page({
    onLoadSuccess,
    pageNumber,
    scale,
    width,
  }: {
    onLoadSuccess?: (result: {
      originalHeight: number;
      originalWidth: number;
      pageNumber: number;
    }) => void;
    pageNumber: number;
    scale?: number;
    width?: number;
  }) {
    useEffect(() => {
      onLoadSuccess?.({
        originalHeight: 800,
        originalWidth: 600,
        pageNumber,
      });
    }, [onLoadSuccess, pageNumber]);

    const renderedWidth = width ?? 600 * (scale ?? 1);

    return (
      <div className="react-pdf__Page">
        <canvas
          data-pdf-page=""
          style={{
            width: `${renderedWidth}px`,
            height: `${(renderedWidth * 800) / 600}px`,
          }}
        />
      </div>
    );
  },
}));

type RendererKind = "authoring" | "runtime";

interface MountedPdf {
  frame: HTMLElement;
  host: HTMLElement;
  root: Root;
}

const mountedPdfs: MountedPdf[] = [];
const mountedStyles: HTMLStyleElement[] = [];

afterEach(() => {
  for (const mounted of mountedPdfs.splice(0)) {
    mounted.root.unmount();
    mounted.host.remove();
  }
  for (const style of mountedStyles.splice(0)) style.remove();
  document.body.replaceChildren();
});

describe("PDF bounded geometry", () => {
  it("allows adapter-layer overrides without losing stage geometry", () => {
    const adapterStyles = document.createElement("style");
    adapterStyles.textContent = `
      @layer sc-adapters {
        .sc-course-pdf-embed__stage {
          background: rgb(12 34 56);
        }
      }
    `;
    document.head.append(adapterStyles);
    mountedStyles.push(adapterStyles);

    const stage = document.createElement("div");
    stage.className = "sc-course-pdf-embed__stage";
    document.body.append(stage);

    expect(stage.getBoundingClientRect().width).toBeCloseTo(document.body.clientWidth, 0);
    expect(getComputedStyle(stage).minHeight).toBe("0px");
    expect(getComputedStyle(stage).backgroundColor).toBe("rgb(12, 34, 56)");
  });

  it.each(["authoring", "runtime"] as const)(
    "fills a finite %s frame while reserving caption and navigation chrome",
    async (kind) => {
      const mounted = await mountPdf({ bounded: true, kind });
      const figure = requiredElement<HTMLElement>(mounted.frame, ".sc-course-pdf-embed__figure");
      const caption = requiredElement<HTMLElement>(mounted.frame, ".sc-course-pdf-embed__caption");
      const stage = requiredElement<HTMLElement>(mounted.frame, ".sc-course-pdf-embed__stage");
      const canvas = requiredElement<HTMLCanvasElement>(mounted.frame, "[data-pdf-page]");
      const chrome = requiredElement<HTMLElement>(mounted.frame, ".sc-course-pdf-embed__chrome");
      const frameRect = mounted.frame.getBoundingClientRect();
      const figureRect = figure.getBoundingClientRect();
      const captionRect = caption.getBoundingClientRect();
      const stageRect = stage.getBoundingClientRect();
      const canvasRect = canvas.getBoundingClientRect();
      const chromeRect = chrome.getBoundingClientRect();

      expect(frameRect.height).toBeCloseTo(300, 0);
      expect(figureRect.height).toBeCloseTo(frameRect.height, 0);
      expect(captionRect.bottom).toBeLessThanOrEqual(stageRect.top + 1);
      expect(stageRect.height).toBeGreaterThan(0);
      expect(stageRect.bottom).toBeLessThanOrEqual(chromeRect.top + 1);
      expect(chromeRect.bottom).toBeLessThanOrEqual(frameRect.bottom + 1);
      expect(canvasRect.width).toBeLessThanOrEqual(stageRect.width + 1);
      expect(canvasRect.height).toBeLessThanOrEqual(stageRect.height + 1);
    },
  );

  it("keeps ordinary page-flow PDF height intrinsic", async () => {
    const mounted = await mountPdf({ bounded: false, kind: "runtime" });
    const stage = requiredElement<HTMLElement>(mounted.frame, ".sc-course-pdf-embed__stage");
    const canvas = requiredElement<HTMLCanvasElement>(mounted.frame, "[data-pdf-page]");
    const stageRect = stage.getBoundingClientRect();
    const canvasRect = canvas.getBoundingClientRect();

    expect(mounted.frame.hasAttribute("data-bounded-placement")).toBe(false);
    expect(canvasRect.width).toBeCloseTo(stage.clientWidth, 0);
    expect(stageRect.height).toBeGreaterThanOrEqual(canvasRect.height);
    expect(canvasRect.width / canvasRect.height).toBeCloseTo(600 / 800, 2);
  });

  it("keeps the fitted Page viewport height while fixed zoom scrolls inside it", async () => {
    const mounted = await mountPdf({ bounded: false, kind: "runtime" });
    const stage = requiredElement<HTMLElement>(mounted.frame, ".sc-course-pdf-embed__stage");
    const fittedStageHeight = stage.getBoundingClientRect().height;

    requiredElement<HTMLButtonElement>(mounted.frame, '[aria-label="Zoom in"]').click();
    await waitForCondition(() =>
      mounted.frame.querySelector('[aria-label="Zoom 125%. Reset to fit"]'),
    );
    await nextLayoutFrames(3);

    const canvas = requiredElement<HTMLCanvasElement>(mounted.frame, "[data-pdf-page]");

    expect(stage.getBoundingClientRect().height).toBeCloseTo(fittedStageHeight, 0);
    expect(canvas.getBoundingClientRect().height).toBeGreaterThan(fittedStageHeight);
    expect(getComputedStyle(stage).overflow).toBe("auto");
    expect(stage.scrollHeight).toBeGreaterThan(stage.clientHeight);
    expect(stage.tabIndex).toBe(0);
  });

  it("contains the lazy-loading fallback inside a short bounded frame", () => {
    const host = document.createElement("div");
    host.style.width = "640px";
    host.className = "sc-region";
    host.style.height = "180px";

    const frame = document.createElement("div");
    frame.className = "sc-course-pdf-embed";
    frame.dataset["authoringFrame"] = "block";
    frame.dataset["boundedPlacement"] = "fill";

    const fallback = document.createElement("div");
    fallback.className = "sc-course-pdf-embed__fallback";
    frame.append(fallback);
    host.append(frame);
    document.body.append(host);

    const frameRect = frame.getBoundingClientRect();
    const fallbackRect = fallback.getBoundingClientRect();

    expect(frameRect.height).toBeCloseTo(180, 0);
    expect(fallbackRect.height).toBeCloseTo(frameRect.height, 0);
    expect(fallbackRect.bottom).toBeLessThanOrEqual(frameRect.bottom + 1);
  });

  it("makes an enlarged page keyboard-scrollable instead of clipping it", async () => {
    const mounted = await mountPdf({ bounded: true, kind: "runtime" });
    const stage = requiredElement<HTMLElement>(mounted.frame, ".sc-course-pdf-embed__stage");

    for (let index = 0; index < 4; index += 1) {
      requiredElement<HTMLButtonElement>(mounted.frame, '[aria-label="Zoom in"]').click();
      await nextLayoutFrames(1);
    }

    await waitForCondition(() =>
      mounted.frame.querySelector('[aria-label="Zoom 125%. Reset to fit"]'),
    );
    await nextLayoutFrames(3);

    const canvas = requiredElement<HTMLCanvasElement>(mounted.frame, "[data-pdf-page]");

    expect(stage.tabIndex).toBe(0);
    expect(getComputedStyle(stage).overflow).toBe("auto");
    expect(canvas.getBoundingClientRect().width).toBeGreaterThan(stage.clientWidth);
    expect(stage.scrollWidth).toBeGreaterThan(stage.clientWidth);
    expect(stage.scrollHeight).toBeGreaterThan(stage.clientHeight);

    stage.scrollLeft = 0;
    await nextLayoutFrames(1);
    expect(canvas.getBoundingClientRect().left).toBeGreaterThanOrEqual(
      stage.getBoundingClientRect().left - 1,
    );

    stage.scrollLeft = stage.scrollWidth - stage.clientWidth;
    await nextLayoutFrames(1);
    expect(canvas.getBoundingClientRect().right).toBeLessThanOrEqual(
      stage.getBoundingClientRect().right + 1,
    );
  });

  it("centres and wraps the PDF chrome structurally in a narrow host", async () => {
    const mounted = await mountPdf({ bounded: false, kind: "runtime", width: 360 });
    const chrome = requiredElement<HTMLElement>(mounted.frame, ".sc-course-pdf-embed__chrome");
    const chromeEnd = requiredElement<HTMLElement>(
      mounted.frame,
      ".sc-course-pdf-embed__chrome-end",
    );

    expect(getComputedStyle(chrome).justifyContent).toBe("center");
    expect(getComputedStyle(chromeEnd).marginInlineStart).toBe("0px");
  });
});

it("moves keyboard focus to the available control when a PDF endpoint disables its button", async () => {
  const { frame } = await mountPdf({ bounded: false, kind: "runtime" });
  const button = (name: string) =>
    requiredElement<HTMLButtonElement>(frame, `[aria-label="${name}"]`);
  const next = button("Next page");
  const previous = button("Previous page");

  next.focus();
  await userEvent.keyboard("{Enter}{Enter}");
  await waitForCondition(() => next.disabled);
  expect(document.activeElement).toBe(previous);

  await userEvent.keyboard("{Enter}{Enter}");
  await waitForCondition(() => previous.disabled);
  expect(document.activeElement).toBe(next);

  const zoomIn = button("Zoom in");
  const zoomOut = button("Zoom out");
  zoomIn.focus();
  for (let step = 0; step < 8 && !zoomIn.disabled; step += 1) {
    await userEvent.keyboard("{Enter}");
  }
  expect(document.activeElement).toBe(zoomOut);

  for (let step = 0; step < 8 && !zoomOut.disabled; step += 1) {
    await userEvent.keyboard("{Enter}");
  }
  expect(document.activeElement).toBe(button("Zoom 50%. Reset to fit"));
  await userEvent.keyboard("{Enter}");
  await waitForCondition(() => button("PDF zoom set to fit").disabled);
  expect(document.activeElement).toBe(zoomOut);
});

async function mountPdf(input: {
  bounded: boolean;
  kind: RendererKind;
  width?: number;
}): Promise<MountedPdf> {
  const host = document.createElement("div");
  host.style.width = `${input.width ?? 640}px`;
  if (input.bounded) {
    host.className = "sc-region";
    host.style.height = "300px";
  }

  const frame = document.createElement("div");
  frame.className = "sc-course-pdf-embed";
  frame.setAttribute(
    input.kind === "authoring" ? "data-authoring-frame" : "data-runtime-frame",
    "block",
  );
  if (input.bounded) frame.dataset["boundedPlacement"] = "fill";

  host.append(frame);
  document.body.append(host);
  const root = createRoot(frame);
  root.render(
    <PdfEmbedSurface
      data={emptyPdfEmbedData({
        source: {
          mode: "external",
          src: "https://example.com/sample.pdf",
        },
        title: "Course handbook",
      })}
      mediaPort={null}
      {...(input.kind === "authoring"
        ? { replaceAction: <button type="button">Replace PDF</button> }
        : {})}
    />,
  );

  const mounted = { frame, host, root };
  mountedPdfs.push(mounted);
  await waitForCondition(() => frame.querySelector("[data-pdf-page]"));
  await nextLayoutFrames(3);
  return mounted;
}

function requiredElement<T extends Element>(root: ParentNode, selector: string): T {
  const matches = root.querySelectorAll<T>(selector);
  if (matches.length !== 1 || !matches[0]) {
    throw new Error(`Expected one element for ${selector}, found ${matches.length}.`);
  }
  return matches[0];
}

async function waitForCondition(condition: () => unknown): Promise<void> {
  const deadline = performance.now() + 5_000;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error("Timed out waiting for PDF browser state.");
    await nextLayoutFrames(1);
  }
}

async function nextLayoutFrames(count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}
