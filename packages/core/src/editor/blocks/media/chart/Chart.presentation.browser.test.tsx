import { EmbeddedDataIdSchema } from "@scaffold/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";
import { render } from "vitest-browser-react";

import "@/styles/globals.css";

import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";

import { Chart } from "./Chart";
import { createChartSample } from "./chart-samples";

describe("learner Chart data in Chromium", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(["auto", "360px", "256px"])(
    "keeps a narrow chart bounded at height %s",
    async (height) => {
      const drawText = vi.spyOn(CanvasRenderingContext2D.prototype, "fillText");
      const sample = createChartSample("bar");
      const [category, value] = sample.data.columns;
      if (!category || !value) throw new Error("Bar fixture requires category and value columns.");
      const chart = {
        ...sample,
        caption: "Fruit counts",
        data: {
          ...sample.data,
          rows: Array.from({ length: 80 }, (_, index) => ({
            id: EmbeddedDataIdSchema.parse(`fruit${String(index).padStart(7, "0")}`),
            cells: { [category.id]: `Fruit${"longlabel".repeat(16)}-${index}`, [value.id]: index },
          })),
        },
      };
      await render(
        <CourseThemeProvider appearance="light" theme={createDefaultPersistedCourseTheme()}>
          <div className="sc-course-chart" style={{ height, width: 280 }} data-testid="chart">
            <Chart chart={chart} showCaption />
          </div>
        </CourseThemeProvider>,
      );

      const frame = page.getByTestId("chart").element();
      const caption = page.getByText("Fruit counts").element();
      const image = page.getByRole("img", { name: "Fruit counts" }).element();
      await expect.poll(() => image.querySelector("canvas")).not.toBeNull();
      await expect
        .poll(() => drawText.mock.calls.some(([text]) => text === "Scroll to see more"))
        .toBe(true);
      const plotBounds = image.getBoundingClientRect();
      const frameBounds = frame.getBoundingClientRect();
      const captionBounds = caption.getBoundingClientRect();
      expect(plotBounds.height).toBeGreaterThan(0);
      if (height === "auto") {
        expect(plotBounds.height).toBeGreaterThanOrEqual(256);
      }
      expect(captionBounds.bottom).toBeLessThanOrEqual(frameBounds.bottom);
      await expect.element(page.getByRole("table")).not.toBeInTheDocument();

      const toggle = page.getByRole("button", { name: "Show data" }).element();
      await userEvent.tab();
      expect(toggle).toHaveFocus();
      expect(toggle.matches(":focus-visible")).toBe(true);
      await userEvent.keyboard("{Enter}");

      const panel = page.getByRole("region", { name: "Fruit counts data" }).element();
      await expect.element(page.getByRole("table")).toBeVisible();
      await expect.element(page.getByRole("img", { name: "Fruit counts" })).not.toBeInTheDocument();
      await expect.element(page.getByRole("cell", { name: "79", exact: true })).toBeInTheDocument();
      await expect
        .element(page.getByRole("cell", { name: `Fruit${"longlabel".repeat(16)}-79` }))
        .toBeInTheDocument();
      expect(toggle).toHaveFocus();
      expect(panel.getBoundingClientRect().toJSON()).toEqual(plotBounds.toJSON());
      expect(frame.getBoundingClientRect().toJSON()).toEqual(frameBounds.toJSON());
      expect(caption.getBoundingClientRect().toJSON()).toEqual(captionBounds.toJSON());

      await userEvent.tab();
      expect(panel).toHaveFocus();
      expect(panel.scrollHeight).toBeGreaterThan(panel.clientHeight);
      await userEvent.keyboard("{End}");
      await expect.poll(() => panel.scrollTop).toBeGreaterThan(0);

      await userEvent.click(page.getByRole("button", { name: "Hide data" }));
      await expect.element(page.getByRole("table")).not.toBeInTheDocument();
      await userEvent.click(page.getByRole("button", { name: "Show data" }));
      await expect.element(page.getByRole("table")).toBeVisible();
    },
  );
});
