import { cleanup, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser/context";

import { PaginatedLayoutShell } from "./paginated-components";
import "./paginated.css";

afterEach(cleanup);

function Pager({ direction }: { direction: "rtl" | "ltr" | "css-rtl" }) {
  const [active, setActive] = useState("two");
  return (
    <div
      dir={direction === "css-rtl" ? undefined : direction}
      style={direction === "css-rtl" ? { direction: "rtl" } : undefined}
      className="sc-course-paginated"
    >
      <PaginatedLayoutShell
        activeId={active}
        layoutId="pager"
        onActivate={setActive}
        runtime
        pages={[
          { id: "one", index: 0, label: "First" },
          { id: "two", index: 1, label: "Middle" },
          { id: "three", index: 2, label: "Last" },
        ]}
      >
        <p>{active}</p>
      </PaginatedLayoutShell>
    </div>
  );
}

it.each(["rtl", "ltr", "css-rtl"] as const)(
  "moves to the visual neighbour without wrapping in %s",
  async (direction) => {
    render(<Pager direction={direction} />);
    const button = (name: string) => screen.getByRole("button", { name });
    const middle = button("Middle");
    const last = button("Last");
    const rtl = direction !== "ltr";
    expect(last.getBoundingClientRect().x < middle.getBoundingClientRect().x).toBe(rtl);
    const previous = button("Previous page");
    const next = button("Next page");
    expect(next.getBoundingClientRect().x < previous.getBoundingClientRect().x).toBe(rtl);
    for (const [control, glyph] of [
      [previous, "‹"],
      [next, "›"],
    ] as const) {
      const icon = control.querySelector("[aria-hidden=true]");
      if (!icon) throw new Error("Missing page arrow");
      expect(icon.textContent).toBe(glyph);
      expect(getComputedStyle(icon).direction).toBe(rtl ? "rtl" : "ltr");
    }
    middle.focus();
    const forward = rtl ? "{ArrowLeft}" : "{ArrowRight}";
    await userEvent.keyboard(forward);
    expect(last).toHaveFocus();
    expect(last).toHaveAttribute("aria-current", "page");
    await userEvent.keyboard(forward);
    expect(last).toHaveFocus();
    await userEvent.keyboard(rtl ? "{ArrowRight}" : "{ArrowLeft}");
    expect(middle).toHaveFocus();
    await userEvent.keyboard("{Home}");
    expect(button("First")).toHaveFocus();
    await userEvent.keyboard("{End}");
    expect(last).toHaveFocus();
  },
);

it.each([
  ["Previous page", "First", "Next page"],
  ["Next page", "Last", "Previous page"],
])("keeps focus on the endpoint after activating %s", async (label, endpoint, opposite) => {
  render(<Pager direction="ltr" />);
  const step = screen.getByRole("button", { name: label });
  const page = screen.getByRole("button", { name: endpoint });

  step.focus();
  await userEvent.keyboard("{Enter}");

  expect(step).toBeDisabled();
  expect(page).toHaveAttribute("aria-current", "page");
  expect(page).toHaveFocus();

  await userEvent.click(screen.getByRole("button", { name: opposite }));
  expect(screen.getByRole("button", { name: "Middle" })).toHaveAttribute("aria-current", "page");
});

it("leaves outside focus in place when the active page changes externally", async () => {
  const pages = [
    { id: "one", index: 0, label: "First" },
    { id: "two", index: 1, label: "Last" },
  ];
  const fixture = (activeId: string) => (
    <>
      <button type="button">Outside</button>
      <PaginatedLayoutShell
        activeId={activeId}
        layoutId="controlled-pager"
        onActivate={() => {}}
        pages={pages}
        runtime
      >
        <p>{activeId}</p>
      </PaginatedLayoutShell>
    </>
  );
  const { rerender } = render(fixture("one"));
  const outside = screen.getByRole("button", { name: "Outside" });
  outside.focus();

  rerender(fixture("two"));
  expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
  expect(outside).toHaveFocus();
});
