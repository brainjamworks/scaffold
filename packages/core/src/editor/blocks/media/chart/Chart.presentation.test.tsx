// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createChartSample } from "./chart-samples";
import { Chart } from "./Chart";

vi.mock("./chart-renderer", () => ({
  ChartRenderer: ({ ariaLabel, hideVisual }: { ariaLabel: string; hideVisual: boolean }) => (
    <div
      aria-label={ariaLabel}
      aria-hidden={hideVisual}
      className="sc-course-chart__visual"
      role="img"
    />
  ),
}));

afterEach(cleanup);

describe("Chart Course presentation", () => {
  it.each([
    { caption: "Learner confidence", title: "Confidence", expected: "Learner confidence" },
    { caption: "", title: "Confidence", expected: "Confidence" },
    { caption: "   ", title: "   ", expected: "Bar chart" },
  ])("names the visual and data table from $expected", ({ caption, title, expected }) => {
    const chart = { ...createChartSample("bar"), caption, title };
    const { container } = render(<Chart chart={chart} showCaption />);

    expect(container.querySelector("figure")).toHaveClass("sc-course-chart__figure");
    expect(screen.getByRole("img", { name: expected })).toHaveClass("sc-course-chart__visual");
    expect(screen.queryByRole("table")).toBeNull();
    const toggle = screen.getByRole("button", { name: "Show data" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const region = screen.getByRole("region", { name: `${expected} data` });
    expect(toggle).toHaveAttribute("aria-controls", region.id);
    const table = within(region).getByRole("table", { name: `${expected} data table` });
    expect(within(table).getByRole("columnheader", { name: "Value" })).toHaveAttribute(
      "scope",
      "col",
    );
    expect(within(table).getByRole("cell", { name: "34" })).toBeInTheDocument();
    expect(screen.getAllByRole("table")).toHaveLength(1);
    expect(screen.queryByRole("img")).toBeNull();

    fireEvent.click(toggle);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("img", { name: expected })).toBeInTheDocument();
    expect(container.querySelector('[class*="sc-chart"]')).toBeNull();
  });

  it("shows a visible status when chart data is unavailable", () => {
    render(<Chart chart={null} />);

    expect(screen.getByRole("status")).toHaveTextContent("Chart data is unavailable.");
    expect(screen.getByRole("status")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });
});
