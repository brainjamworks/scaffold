import { useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser/context";

import { OverlayBoundary } from "@/ui/overlays/OverlayBoundary";
import { requirePresent } from "@/ui/testing/require-present";

import { Sheet } from "../app/Sheet/Sheet";
import { WorkspaceDialog } from "./WorkspaceDialog";

import "@/styles/globals.css";

type Modal = typeof Sheet | typeof WorkspaceDialog;

const roots: Root[] = [];
const containers: HTMLElement[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) root.unmount();
  for (const container of containers.splice(0)) container.remove();
});

function mount(theme: string, children: (container: HTMLElement) => ReactNode) {
  const container = document.createElement("section");
  container.style.setProperty("--test-theme-owner", theme);
  const mountPoint = document.createElement("div");
  container.append(mountPoint);
  document.body.append(container);
  const root = createRoot(mountPoint);
  containers.push(container);
  roots.push(root);
  root.render(
    <OverlayBoundary container={container} kind="viewport">
      {children(container)}
    </OverlayBoundary>,
  );
  return {
    container,
    mountPoint,
    unmount() {
      root.unmount();
      roots.splice(roots.indexOf(root), 1);
    },
  };
}

function NestedModals({
  Parent,
  Child,
  onParentChange,
  onChildChange,
  contentRef,
}: {
  Parent: Modal;
  Child: Modal;
  onParentChange: (open: boolean) => void;
  onChildChange: (open: boolean) => void;
  contentRef: (node: HTMLDivElement | null) => void | (() => void);
}) {
  const [launcherPresent, setLauncherPresent] = useState(true);
  return (
    <Parent.Root onOpenChange={onParentChange}>
      <Parent.Trigger>Open parent</Parent.Trigger>
      <Parent.Content ref={contentRef} style={{ animation: "none" }}>
        <Parent.Title>Parent modal</Parent.Title>
        <Parent.Description>Parent description</Parent.Description>
        <Child.Root onOpenChange={onChildChange}>
          {launcherPresent && <Child.Trigger>Open child</Child.Trigger>}
          <Child.Content style={{ animation: "none" }}>
            <Child.Title>Child modal</Child.Title>
            <Child.Description>Child description</Child.Description>
            <button onClick={() => setLauncherPresent(false)}>Remove child launcher</button>
          </Child.Content>
        </Child.Root>
      </Parent.Content>
    </Parent.Root>
  );
}

describe.each([
  { name: "Sheet containing WorkspaceDialog", Parent: Sheet, Child: WorkspaceDialog },
  { name: "WorkspaceDialog containing Sheet", Parent: WorkspaceDialog, Child: Sheet },
])("$name", ({ Parent, Child }) => {
  it("closes only the topmost modal and handles connected and removed launchers", async () => {
    const onParentChange = vi.fn();
    const onChildChange = vi.fn();
    mount("app", () => (
      <NestedModals
        Parent={Parent}
        Child={Child}
        onParentChange={onParentChange}
        onChildChange={onChildChange}
        contentRef={() => undefined}
      />
    ));
    const parentLauncher = page.getByRole("button", { name: "Open parent" });
    await parentLauncher.click();
    const childLauncher = page.getByRole("button", { name: "Open child" });
    await childLauncher.click();

    const child = page.getByRole("dialog", { name: "Child modal" });
    await expect.element(child).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(child).not.toBeInTheDocument();
    await expect.element(childLauncher).toHaveFocus();
    expect(onParentChange.mock.calls).toEqual([[true]]);

    const launcherNode = childLauncher.element();
    await childLauncher.click();
    await child.getByRole("button", { name: "Remove child launcher" }).click();
    expect(launcherNode.isConnected).toBe(false);
    const focus = vi.spyOn(launcherNode, "focus");
    try {
      await userEvent.keyboard("{Escape}");
      await expect.element(child).not.toBeInTheDocument();
      expect(focus).not.toHaveBeenCalled();
      expect(onChildChange.mock.calls).toEqual([[true], [false], [true], [false]]);
      expect(onParentChange.mock.calls).toEqual([[true]]);
      await userEvent.keyboard("{Escape}");
      await expect.element(parentLauncher).toHaveFocus();
      expect(onParentChange.mock.calls).toEqual([[true], [false]]);
    } finally {
      focus.mockRestore();
    }
  });

  it("releases nested isolation and scroll lock on unmount while a Course root survives", async () => {
    const onParentChange = vi.fn();
    const onChildChange = vi.fn();
    const releaseRef = vi.fn();
    const contentRef = vi.fn((node: HTMLDivElement | null) => (node ? releaseRef : undefined));
    const listenersAdded = vi.spyOn(document, "addEventListener");
    const listenersRemoved = vi.spyOn(document, "removeEventListener");
    try {
      const app = mount("app", () => (
        <NestedModals
          Parent={Parent}
          Child={Child}
          onParentChange={onParentChange}
          onChildChange={onChildChange}
          contentRef={contentRef}
        />
      ));
      const course = mount("course", () => (
        <WorkspaceDialog.Root>
          <WorkspaceDialog.Trigger>Open Course workspace</WorkspaceDialog.Trigger>
          <WorkspaceDialog.Content>
            <WorkspaceDialog.Title>Course workspace</WorkspaceDialog.Title>
            <WorkspaceDialog.Description>Course description</WorkspaceDialog.Description>
          </WorkspaceDialog.Content>
        </WorkspaceDialog.Root>
      ));

      await page.getByRole("button", { name: "Open parent" }).click();
      const parent = page.getByRole("dialog", { name: "Parent modal" }).element();
      await page.getByRole("button", { name: "Open child" }).click();
      const child = page.getByRole("dialog", { name: "Child modal" });
      await expect.element(child).toBeVisible();
      const childNode = child.element();
      expect(contentRef).toHaveBeenCalledExactlyOnceWith(parent);
      expect(parent.parentElement?.parentElement).toBe(app.container);
      expect(childNode.parentElement?.parentElement).toBe(parent);
      expect(childNode.parentElement?.getAttribute("data-kind")).toBe("contained");
      expect(getComputedStyle(childNode).getPropertyValue("--test-theme-owner").trim()).toBe("app");
      expect(app.mountPoint.inert).toBe(true);
      expect(course.mountPoint.inert).toBe(false);
      await expect.poll(() => document.body.hasAttribute("data-scroll-locked")).toBe(true);

      const modalListeners = listenersAdded.mock.calls.filter(([type]) =>
        ["keydown", "wheel", "touchmove", "touchstart"].includes(type),
      );
      expect(modalListeners.map(([type]) => type)).toEqual(
        expect.arrayContaining(["keydown", "wheel", "touchmove", "touchstart"]),
      );

      app.unmount();
      await expect.element(child).not.toBeInTheDocument();
      expect(releaseRef).toHaveBeenCalledTimes(1);
      expect(contentRef).toHaveBeenCalledTimes(1);
      expect(app.container.querySelector("[data-scaffold-overlay-host]")).toBeNull();
      expect(app.mountPoint.inert).toBe(false);
      await expect.poll(() => document.body.hasAttribute("data-scroll-locked")).toBe(false);
      for (const [type, listener] of modalListeners) {
        expect(
          listenersRemoved.mock.calls.some(
            ([removedType, removedListener]) =>
              removedType === type && removedListener === listener,
          ),
        ).toBe(true);
      }

      const courseLauncher = page.getByRole("button", { name: "Open Course workspace" });
      await courseLauncher.click();
      const courseModal = page.getByRole("dialog", { name: "Course workspace" });
      await expect.element(courseModal).toBeVisible();
      expect(requirePresent(courseModal.element().parentElement).parentElement).toBe(
        course.container,
      );
      expect(
        getComputedStyle(courseModal.element()).getPropertyValue("--test-theme-owner").trim(),
      ).toBe("course");
      expect(app.mountPoint.inert).toBe(false);
      await userEvent.keyboard("{Escape}");
      await expect.element(courseLauncher).toHaveFocus();
      expect(onParentChange.mock.calls).toEqual([[true]]);
      expect(onChildChange.mock.calls).toEqual([[true]]);
    } finally {
      listenersAdded.mockRestore();
      listenersRemoved.mockRestore();
    }
  });
});
