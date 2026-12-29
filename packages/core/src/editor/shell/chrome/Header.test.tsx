// @vitest-environment happy-dom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { Header } from "./Header";

function EditableHeader({ initialTitle }: { initialTitle: string }) {
  const [title, setTitle] = useState(initialTitle);
  return <Header title={title} onTitleChange={setTitle} />;
}

describe("Header", () => {
  it("announces save transitions in one pre-mounted region and clears it on owner changes", () => {
    const props = { title: "Course title", onTitleChange: vi.fn(), saveOwner: {} };
    const { rerender } = render(<Header {...props} />);
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();

    rerender(<Header {...props} saveState="saving" />);
    expect(status.textContent).toBe("Saving");
    expect(document.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);

    rerender(<Header {...props} saveState="error" />);
    expect(status.textContent).toBe("Save failed. Try saving again.");
    expect(screen.getByText("Save failed")).toBeVisible();

    rerender(<Header {...props} saveState="saving" />);
    expect(status.textContent).toBe("Saving");
    rerender(<Header {...props} saveState="saved" />);
    expect(status.textContent).toBe("Saved");
    const message = status.firstChild;
    rerender(<Header {...props} title="Renamed" saveState="saved" />);
    expect(status.firstChild).toBe(message);

    rerender(<Header {...props} saveOwner={{}} saveState="saved" />);
    expect(screen.getByRole("status")).toBe(status);
    expect(status).toBeEmptyDOMElement();
  });

  it("shows and announces actionable refusals for the current save", () => {
    const props = { title: "Course title", onTitleChange: vi.fn(), saveOwner: {} };
    const { rerender } = render(<Header {...props} />);
    const status = screen.getByRole("status");
    const first = "Save denied. Ask your course administrator for editing access.";
    const second = "The platform rejected this draft. Check your recent changes and save again.";

    rerender(<Header {...props} saveState="error" saveFailureMessage={first} />);
    expect(status).toBeVisible();
    expect(status).toHaveTextContent(first);

    rerender(<Header {...props} saveState="error" saveFailureMessage={second} />);
    expect(status).toHaveTextContent(second);

    rerender(<Header {...props} saveState="saving" />);
    expect(status).toHaveTextContent("Saving");
    expect(status).toHaveClass("sc-sr-only");
  });

  it("identifies the document title field for browser form heuristics", () => {
    render(<Header title="Course title" onTitleChange={vi.fn()} />);

    const title = screen.getByLabelText("Document title");

    expect(title.getAttribute("id")).toBe("scaffold-document-title");
    expect(title.getAttribute("name")).toBe("scaffold-document-title");
  });

  it("renders the brand lockup for the requested application surface", () => {
    render(<Header title="Course title" onTitleChange={vi.fn()} brandSurface="dark" />);

    const mark = screen.getByRole("img", { name: "scaffold mark" });
    const markStroke = mark.querySelector("path")?.getAttribute("stroke");
    const wordmark = mark.closest("[data-scaffold-wordmark]")?.querySelector(":scope > span");

    expect(markStroke).toBe("#FFFFFF");
    expect(wordmark).toHaveStyle({ color: "#FFFFFF" });
  });

  it("allows a temporary blank title and materializes Untitled on blur", async () => {
    const user = userEvent.setup();
    render(<EditableHeader initialTitle="Course title" />);
    const title = screen.getByLabelText("Document title");

    await user.clear(title);
    expect(title).toHaveValue("");

    await user.type(title, "   ");
    expect(title).toHaveValue("   ");

    await user.tab();
    expect(title).toHaveValue("Untitled");
  });

  it("trims a non-empty title on blur", async () => {
    const user = userEvent.setup();
    render(<EditableHeader initialTitle="  Course title  " />);
    const title = screen.getByLabelText("Document title");

    await user.click(title);
    await user.tab();

    expect(title).toHaveValue("Course title");
  });

  it("does not report a change when a blurred title is already canonical", async () => {
    const user = userEvent.setup();
    const onTitleChange = vi.fn();
    render(<Header title="Course title" onTitleChange={onTitleChange} />);
    const title = screen.getByLabelText("Document title");

    await user.click(title);
    await user.tab();

    expect(onTitleChange).not.toHaveBeenCalled();
  });
});
