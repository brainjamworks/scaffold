import { expect, it } from "vite-plus/test";
import { render } from "vitest-browser-react";

import "@/styles/globals.css";
import "@/editor/assessment/shared/chrome/assessment-feedback-popover.css";
import "@/editor/blocks/figure-composition/gallery/Gallery.css";
import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";
import "@/theme/course/designs/scaffold-flow/v1/theme.css";

import { renderRuntimeRichTextNode } from "./render-rich-text";

it.each(["feedback", "caption"])(
  "keeps embedded %s heading and sibling metrics",
  async (context) => {
    const caption = context === "caption";
    const levels = [1, 2, 3, 4, 5, 6];
    const fixture = (native: boolean) => (
      <div
        className={
          caption
            ? "sc-course-gallery__shared-caption"
            : "sc-course-assessment-feedback-rich-text sc-course-assessment-feedback-rich-text--runtime"
        }
      >
        {levels.flatMap((level) => [
          renderRuntimeRichTextNode(
            {
              type: "heading",
              attrs: native ? { level } : {},
              content: [{ type: "text", text: "A heading long enough to wrap onto another line" }],
            },
            String(level),
          ),
          <p key={`support-${level}`}>Supporting text</p>,
        ])}
      </div>
    );
    const view = await render(
      <CourseThemeProvider theme={createDefaultPersistedCourseTheme()} appearance="light">
        <div style={{ width: 220 }} className={caption ? "ProseMirror" : undefined}>
          {fixture(true)}
          {fixture(false)}
        </div>
      </CourseThemeProvider>,
    );
    const [headings, fallback] = view.container.querySelectorAll(
      caption ? ".sc-course-gallery__shared-caption" : ".sc-course-assessment-feedback-rich-text",
    );
    if (!headings || !fallback) throw new Error("Missing rich text fixture");
    expect(Array.from(headings.children, (child) => child.localName)).toEqual(
      levels.flatMap((level) => [`h${level}`, "p"]),
    );
    expect(fallback.querySelectorAll("p")).toHaveLength(12);
    await document.fonts.ready;
    expect(headings.getBoundingClientRect().height).toBeGreaterThan(0);
    expect(metrics(headings)).toEqual(metrics(fallback));
  },
);

function metrics(container: Element) {
  return Array.from(container.children, (child) => {
    const { font, margin, color, textWrap } = getComputedStyle(child);
    const { top, height } = child.getBoundingClientRect();
    return {
      font,
      margin,
      color,
      textWrap,
      height,
      offset: top - container.getBoundingClientRect().top,
    };
  });
}
