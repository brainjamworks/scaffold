// @vitest-environment happy-dom

import { cleanup, render, screen } from "@testing-library/react";
import { createRef, StrictMode, useLayoutEffect, type Ref } from "react";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { WorkspaceDialog } from "./WorkspaceDialog/WorkspaceDialog";
import { AppDialog } from "./app/AppDialog/AppDialog";
import { Sheet } from "./app/Sheet/Sheet";
import { useOverlayBoundary } from "@/ui/overlays/portal-host-context";

afterEach(cleanup);

function BoundaryProbe({ onBoundary }: { onBoundary: (boundary: Element | null) => void }) {
  const resolution = useOverlayBoundary();
  const boundary = resolution.status === "ready" ? resolution.environment.collisionBoundary : null;
  useLayoutEffect(() => {
    onBoundary(boundary);
  }, [boundary, onBoundary]);
  return null;
}

it.each([
  ["AppDialog", AppDialog],
  ["Sheet", Sheet],
  ["WorkspaceDialog", WorkspaceDialog],
] as const)(
  "%s preserves caller refs and boundary ownership across detach and reopen",
  (_name, Dialog) => {
    const onBoundary = vi.fn<(boundary: Element | null) => void>();

    function example(open: boolean, ref: Ref<HTMLDivElement>) {
      return (
        <StrictMode>
          <Dialog.Root open={open}>
            <Dialog.Content ref={ref}>
              <Dialog.Title>Ref lifecycle</Dialog.Title>
              <Dialog.Description>Content ref and overlay ownership</Dialog.Description>
              <BoundaryProbe onBoundary={onBoundary} />
            </Dialog.Content>
          </Dialog.Root>
        </StrictMode>
      );
    }

    function getContent() {
      const dialog = screen.getByRole("dialog", { name: "Ref lifecycle" });
      expect(onBoundary).toHaveBeenLastCalledWith(dialog);
      expect(dialog.querySelector(":scope > [data-scaffold-overlay-host]")).not.toBeNull();
      return dialog;
    }

    const onDispose = vi.fn<(connected: boolean) => void>();
    const attach = vi.fn((node: HTMLDivElement | null) => {
      if (node) return vi.fn(() => onDispose(node.isConnected));
    });
    const view = render(example(true, attach));
    const dialog = getContent();
    const initialAttachments = attach.mock.results.map(({ value }) => value);
    expect(initialAttachments.length).toBeGreaterThan(0);
    expect(attach.mock.calls.every(([node]) => node === dialog)).toBe(true);
    for (const dispose of initialAttachments.slice(0, -1)) {
      expect(dispose).toHaveBeenCalledTimes(1);
    }
    expect(initialAttachments.at(-1)).not.toHaveBeenCalled();

    const legacy = vi.fn<(node: HTMLDivElement | null) => void>();
    view.rerender(example(true, legacy));
    expect(getContent()).toBe(dialog);
    expect(legacy.mock.calls).toEqual([[dialog]]);
    for (const dispose of initialAttachments) {
      expect(dispose).toHaveBeenCalledTimes(1);
    }
    expect(attach).toHaveBeenCalledTimes(initialAttachments.length);

    const objectRef = createRef<HTMLDivElement>();
    view.rerender(example(true, objectRef));
    expect(legacy.mock.calls).toEqual([[dialog], [null]]);
    expect(objectRef.current).toBe(getContent());

    view.rerender(example(false, objectRef));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(objectRef.current).toBeNull();

    view.rerender(example(true, objectRef));
    const reopened = getContent();
    expect(reopened).not.toBe(dialog);
    expect(objectRef.current).toBe(reopened);

    attach.mockClear();
    view.rerender(example(true, attach));
    expect(objectRef.current).toBeNull();
    expect(attach.mock.calls).toEqual([[reopened]]);
    const dispose = attach.mock.results[0]?.value;
    const replacement = vi.fn<(node: HTMLDivElement | null) => void>();
    onDispose.mockClear();
    view.rerender(example(false, replacement));
    expect(replacement).not.toHaveBeenCalled();
    expect(onDispose.mock.calls).toEqual([[true]]);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(attach.mock.calls).toEqual([[reopened]]);

    attach.mockClear();
    view.rerender(example(true, attach));
    const finalContent = getContent();
    expect(finalContent).not.toBe(reopened);
    expect(attach.mock.calls).toEqual([[finalContent]]);
    const finalDispose = attach.mock.results[0]?.value;
    onDispose.mockClear();
    view.unmount();
    expect(onDispose.mock.calls).toEqual([[true]]);
    expect(finalDispose).toHaveBeenCalledTimes(1);
    expect(attach.mock.calls).toEqual([[finalContent]]);
  },
);
