import { cleanup, render, screen } from "@testing-library/react";
import { createRef, StrictMode, type Ref } from "react";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { CourseThemeProvider } from "@/theme/course/CourseThemeProvider";
import { createDefaultPersistedCourseTheme } from "@/theme/course/default-course-theme";

import { ImageHotspotCourseWorkspace } from "./ImageHotspotCourseWorkspace";

afterEach(cleanup);

const theme = createDefaultPersistedCourseTheme();

function workspace(open: boolean, ref: Ref<HTMLDivElement>) {
  return (
    <StrictMode>
      <CourseThemeProvider theme={theme} appearance="light">
        <ImageHotspotCourseWorkspace.Root open={open}>
          <ImageHotspotCourseWorkspace.Content
            ref={ref}
            open={open}
            title="Answer Image Hotspot"
            description="Select a location on the map."
          >
            Map
          </ImageHotspotCourseWorkspace.Content>
        </ImageHotspotCourseWorkspace.Root>
      </CourseThemeProvider>
    </StrictMode>
  );
}

it("cleans up the mounted ref before removal on close and unmount", async () => {
  const disposed = vi.fn();
  const ref = vi.fn((node: HTMLDivElement | null) => {
    if (node) return () => disposed(node, node.isConnected);
  });
  const nextDisposed = vi.fn();
  const nextRef = vi.fn((node: HTMLDivElement | null) => {
    if (node) return () => nextDisposed(node, node.isConnected);
  });
  const { rerender, unmount } = render(workspace(true, ref));
  const firstDialog = await screen.findByRole("dialog");
  rerender(workspace(false, nextRef));
  expect(screen.queryByRole("dialog")).toBeNull();
  const firstAttachments = ref.mock.calls.filter(([node]) => node === firstDialog);
  expect(firstAttachments.length).toBeGreaterThan(0);
  expect(disposed.mock.calls).toEqual(firstAttachments.map(([node]) => [node, true]));

  expect(nextRef).not.toHaveBeenCalled();
  rerender(workspace(true, nextRef));
  const nextDialog = await screen.findByRole("dialog");
  unmount();
  expect(nextDialog).not.toBe(firstDialog);
  expect(ref.mock.calls.every(([node]) => node !== null)).toBe(true);
  expect(disposed.mock.calls).toHaveLength(firstAttachments.length);
  expect(nextRef.mock.calls.length).toBeGreaterThan(0);
  expect(nextRef.mock.calls.every(([node]) => node === nextDialog)).toBe(true);
  expect(nextDisposed.mock.calls).toEqual(nextRef.mock.calls.map(([node]) => [node, true]));
});

it("clears object refs before invoking replacement callback refs", async () => {
  const objectRef = createRef<HTMLDivElement>();
  const callbackRef = vi.fn((_node: HTMLDivElement | null) => {
    expect(objectRef.current).toBeNull();
  });
  const { rerender, unmount } = render(workspace(true, objectRef));
  const dialog = await screen.findByRole("dialog");
  expect(objectRef.current).toBe(dialog);
  rerender(workspace(true, callbackRef));
  expect(callbackRef).toHaveBeenLastCalledWith(dialog);
  unmount();
  expect(callbackRef).toHaveBeenLastCalledWith(null);
});
