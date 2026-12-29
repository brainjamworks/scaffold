import { render } from "vitest-browser-react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser/context";

import { renderCalloutAuthoringIconControl } from "@/editor/blocks/presentation/callout/callout-authoring-controls";
import { renderSidebarAuthoringIconControl } from "@/editor/blocks/presentation/sidebar/sidebar-authoring-controls";
import { renderNumberedListIconControl } from "@/editor/blocks/structured-content/numbered-list/numbered-list-authoring-controls";
import { catalogIconValue } from "@/schemas/media/icon";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";

import "@/styles/globals.css";
import "@/editor/blocks/presentation/callout/Callout.css";
import "@/editor/blocks/presentation/callout/CalloutAuthoringControls.css";
import "@/editor/blocks/presentation/sidebar/SidebarAuthoringControls.css";
import "@/editor/blocks/structured-content/numbered-list/NumberedListAuthoringControls.css";

it.each([
  {
    name: "callout",
    renderAction: renderCalloutAuthoringIconControl,
    className: "sc-course-callout__icon-slot sc-app-callout-icon-trigger",
    width: 32,
  },
  {
    name: "sidebar",
    renderAction: renderSidebarAuthoringIconControl,
    className: "sc-app-sidebar-icon-trigger",
    width: 44,
  },
  {
    name: "numbered list",
    renderAction: renderNumberedListIconControl,
    className: "sc-app-numbered-list-icon-picker",
    width: 44,
  },
])("preserves the $name icon action inside editable content", async (specimen) => {
  const onValueChange = vi.fn();
  const onEditorMouseDown = vi.fn();
  const onEditorClick = vi.fn();
  const initialIcon = catalogIconValue("info");
  const view = await render(
    <AppThemeProvider appearance="light">
      <div
        className="sc-course-callout"
        contentEditable
        suppressContentEditableWarning
        onMouseDown={onEditorMouseDown}
        onClick={onEditorClick}
      >
        {specimen.renderAction({
          className: specimen.className,
          fallbackValue: initialIcon,
          value: initialIcon,
          onValueChange,
        })}
      </div>
    </AppThemeProvider>,
    { baseElement: document.body },
  );

  const trigger = view.getByRole("button", { name: `Choose ${specimen.name} icon` });
  const element = trigger.element();
  expect(element).toBeInstanceOf(HTMLButtonElement);
  expect(element.getAttribute("contenteditable")).toBe("false");
  expect(element.getBoundingClientRect().width).toBeCloseTo(specimen.width, 0);
  expect(element.getBoundingClientRect().height).toBeCloseTo(specimen.width, 0);

  await trigger.click();
  expect(onEditorMouseDown).not.toHaveBeenCalled();
  expect(onEditorClick).not.toHaveBeenCalled();
  const search = view.getByRole("searchbox", { name: /search icons/i });
  await expect.element(search).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(trigger).toHaveFocus();

  await userEvent.keyboard("{Enter}");
  await expect.element(search).toHaveFocus();
  expect(onEditorClick).not.toHaveBeenCalled();
  await view.getByRole("button", { name: "Use default icon" }).click();
  expect(onValueChange).toHaveBeenCalledExactlyOnceWith(null);
});
