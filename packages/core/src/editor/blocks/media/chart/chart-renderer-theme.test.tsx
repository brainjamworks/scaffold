// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createDefaultPersistedCourseTheme } from "@/theme/course";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";

import { Chart } from "./Chart";
import { ChartRenderer } from "./chart-renderer";
import { createChartSample } from "./chart-samples";

const echarts = vi.hoisted(() => ({
  init: vi.fn<(element: HTMLElement, theme: Record<string, unknown>) => unknown>(),
  instances: [] as Array<{
    dispose: ReturnType<typeof vi.fn>;
    resize: ReturnType<typeof vi.fn>;
    setOption: ReturnType<typeof vi.fn>;
  }>,
}));

vi.mock("echarts/charts", () => ({
  BarChart: {},
  HeatmapChart: {},
  LineChart: {},
  PieChart: {},
  ScatterChart: {},
}));
vi.mock("echarts/components", () => ({
  AriaComponent: {},
  DataZoomComponent: {},
  GraphicComponent: {},
  GridComponent: {},
  LegendComponent: {},
  TitleComponent: {},
  TooltipComponent: {},
  VisualMapComponent: {},
}));
vi.mock("echarts/renderers", () => ({ CanvasRenderer: {} }));
vi.mock("echarts/core", () => ({ init: echarts.init, use: vi.fn() }));

beforeEach(() => {
  echarts.instances.length = 0;
  echarts.init.mockReset();
  echarts.init.mockImplementation(() => {
    const instance = { dispose: vi.fn(), resize: vi.fn(), setOption: vi.fn() };
    echarts.instances.push(instance);
    return instance;
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(640);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(360);
  vi.spyOn(globalThis, "getComputedStyle").mockImplementation((element) => {
    const style = document.createElement("div").style;
    const dark = element.closest(".dark") !== null;
    const read = style.getPropertyValue.bind(style);
    vi.spyOn(style, "getPropertyValue").mockImplementation(
      (name) => chartToken(name, dark) || read(name),
    );
    return style;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("ChartRenderer Course theme redraw", () => {
  it("keeps the data control and rendering error visible after a failed mount", async () => {
    echarts.init.mockImplementationOnce(() => {
      throw new Error("Canvas unavailable");
    });
    render(
      <CourseThemeProvider appearance="light" theme={createDefaultPersistedCourseTheme()}>
        <Chart chart={createChartSample("bar")} />
      </CourseThemeProvider>,
    );

    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("Chart could not be rendered.");
    fireEvent.click(screen.getByRole("button", { name: "Show data" }));

    expect(status).toBeVisible();
    expect(screen.getByRole("table")).toBeVisible();
    expect(echarts.init).toHaveBeenCalledTimes(1);
  });

  it("waits for measurement without polling and disposes after reveal", () => {
    vi.useFakeTimers();
    const frames = vi.spyOn(globalThis, "requestAnimationFrame");
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(0);
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(0);
    const observer = { observe: vi.fn(), disconnect: vi.fn() };
    let deliverResize: (() => void) | undefined;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          deliverResize = callback;
        }
        observe = observer.observe;
        disconnect = observer.disconnect;
      },
    );

    const option = {
      xAxis: { type: "category", data: ["One"] },
      yAxis: { type: "value" },
      series: [{ type: "bar", data: [1] }],
    };
    const { unmount } = render(
      <CourseThemeProvider appearance="light" theme={createDefaultPersistedCourseTheme()}>
        <ChartRenderer ariaLabel="Learner confidence" chartType="bar" option={option} />
      </CourseThemeProvider>,
    );

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(echarts.init).not.toHaveBeenCalled();
    expect(frames).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    expect(observer.observe).toHaveBeenCalledWith(screen.getByRole("img"));

    width.mockReturnValue(320);
    height.mockReturnValue(256);
    act(() => deliverResize?.());
    expect(echarts.init).toHaveBeenCalledOnce();

    expect(echarts.instances[0]?.setOption).toHaveBeenLastCalledWith(
      expect.objectContaining({ xAxis: expect.objectContaining({ type: "value" }) }),
      { notMerge: true },
    );

    width.mockReturnValue(640);
    act(() => deliverResize?.());
    expect(echarts.instances[0]?.resize).toHaveBeenCalledOnce();

    expect(echarts.instances[0]?.setOption).toHaveBeenLastCalledWith(
      expect.objectContaining({ xAxis: expect.objectContaining({ type: "category" }) }),
      { notMerge: true },
    );

    unmount();
    expect(observer.disconnect).toHaveBeenCalledOnce();
    expect(echarts.instances[0]?.dispose).toHaveBeenCalledOnce();
    act(() => deliverResize?.());
    expect(echarts.init).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("recreates ECharts after Course appearance changes commit", async () => {
    const theme = createDefaultPersistedCourseTheme();
    const { rerender } = render(
      <CourseThemeProvider appearance="light" theme={theme}>
        <ChartRenderer ariaLabel="Learner confidence" chartType="bar" option={{ series: [] }} />
      </CourseThemeProvider>,
    );

    await waitFor(() => expect(echarts.init).toHaveBeenCalledOnce());
    const firstTheme = echarts.init.mock.calls[0]?.[1];
    expect(firstTheme?.["textStyle"]).toMatchObject({ color: "#111111" });

    rerender(
      <CourseThemeProvider appearance="dark" theme={theme}>
        <ChartRenderer ariaLabel="Learner confidence" chartType="bar" option={{ series: [] }} />
      </CourseThemeProvider>,
    );

    await waitFor(() => expect(echarts.init).toHaveBeenCalledTimes(2));
    expect(echarts.instances[0]?.dispose).toHaveBeenCalledOnce();
    const secondTheme = echarts.init.mock.calls[1]?.[1];
    expect(secondTheme?.["textStyle"]).toMatchObject({ color: "#f5f5f5" });
  });
});

function chartToken(name: string, dark: boolean): string {
  const values: Record<string, string> = {
    "--accent-a3": dark ? "rgba(129, 140, 248, 0.16)" : "rgba(79, 70, 229, 0.12)",
    "--color-panel-solid": dark ? "#18181b" : "#ffffff",
    "--gray-11": dark ? "#d4d4d8" : "#52525b",
    "--gray-12": dark ? "#f5f5f5" : "#111111",
    "--gray-a4": dark ? "rgba(255,255,255,.08)" : "rgba(0,0,0,.08)",
    "--gray-a6": dark ? "rgba(255,255,255,.16)" : "rgba(0,0,0,.16)",
    "--shadow-4": "0 8px 24px rgba(0,0,0,.12)",
    "--default-font-family": "Chart Sans",
    "--heading-font-family": "Chart Heading",
    "--sc-course-chart-axis-font-size": "11",
    "--sc-course-chart-compact-font-size": "10",
    "--sc-course-chart-supporting-font-size": "12",
    "--sc-course-chart-body-font-size": "13",
    "--sc-course-chart-title-font-size": "17",
    "--sc-course-chart-bar-radius": "6",
    "--sc-course-chart-tooltip-radius": "12",
    "--sc-course-chart-pie-radius": "6",
    "--sc-course-chart-symbol-size": "8",
    "--sc-course-chart-line-width": "2.5",
    "--sc-course-chart-line-emphasis-scale": "1.3",
    "--sc-course-chart-series-emphasis-size": "6",
  };
  if (name.startsWith("--sc-course-data-series-")) return "#4f46e5";
  return values[name] ?? "";
}
