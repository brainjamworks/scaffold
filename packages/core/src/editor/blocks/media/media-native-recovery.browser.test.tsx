import { tabToControl } from "@/editor/testing/tab-to-control";
import { Editor, type JSONContent } from "@tiptap/core";
import { EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import UniqueID from "@tiptap/extension-unique-id";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser/context";
import "@/styles/globals.css";
import { createCourseDocumentInlineContentExtensions } from "@/composition/model/create-document-composition";
import { ExtendedParagraph } from "@/editor/rich-text/model/paragraph";
import { ScaffoldServicesProvider } from "@/host/providers/ScaffoldServicesProvider";
import type { MediaPort } from "@/host/ports/media";
import { ImageBlockRuntimeExtension } from "./image-block-runtime-extension";
import { AudioBlockRuntimeExtension } from "./audio-block-runtime-extension";

const urls: string[] = [];
const editors: Editor[] = [];
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="green"/></svg>';
const blobUrl = (bytes: BlobPart, type: string) => {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  urls.push(url);
  return url;
};
afterEach(() => {
  cleanup();
  editors.splice(0).forEach((editor) => editor.destroy());
  urls.splice(0).forEach((url) => URL.revokeObjectURL(url));
  vi.restoreAllMocks();
});

function port(resolve: MediaPort["resolve"]): MediaPort {
  return {
    resolve,
    upload: async () => {
      throw new Error("Unexpected upload");
    },
  };
}
function mount(block: JSONContent, media: MediaPort | null) {
  const editor = new Editor({
    editable: false,
    enableContentCheck: true,
    extensions: [
      UniqueID.configure({ types: ["image_block", "audio_block"], updateDocument: false }),
      StarterKit.configure({ link: false, underline: false, undoRedo: false, paragraph: false }),
      ExtendedParagraph,
      ...createCourseDocumentInlineContentExtensions(),
      ImageBlockRuntimeExtension,
      AudioBlockRuntimeExtension,
    ],
    content: { type: "doc", content: [block] },
  });
  editor.state.doc.check();
  editors.push(editor);
  return render(
    <ScaffoldServicesProvider ports={{ media }}>
      <button>Before</button>
      <EditorContent editor={editor} />
      <button>After</button>
    </ScaffoldServicesProvider>,
  );
}
function resolvedBlock(type: string, extra: Record<string, string>): JSONContent {
  return {
    type,
    attrs: { id: "probemedia01", data: { mode: "managed", mediaId: "test-media", ...extra } },
  };
}
const image = resolvedBlock("image_block", { alt: "Campus map" });
const audio = resolvedBlock("audio_block", { title: "Lecture clip" });

it("preserves image alt and keyboard focus across repeated decode failure and retry", async () => {
  const broken = blobUrl("invalid image bytes", "image/png");
  const resolve = vi
    .fn<MediaPort["resolve"]>()
    .mockResolvedValueOnce(broken)
    .mockResolvedValueOnce(broken)
    .mockResolvedValueOnce(blobUrl(svg, "image/svg+xml"));
  mount(image, port(resolve));

  const retry = await screen.findByRole("button", { name: "Retry loading image" });
  expect(screen.getByRole("alert").textContent).toBe("Image unavailable");
  expect(screen.getByText("Campus map")).toBeTruthy();
  expect(resolve).toHaveBeenCalledTimes(1);
  screen.getByRole("button", { name: "Before" }).focus();
  await tabToControl();
  expect(document.activeElement).toBe(retry);
  await userEvent.keyboard("{Enter}");
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Retry loading image" }),
    ),
  );
  expect(resolve).toHaveBeenCalledTimes(2);

  await userEvent.keyboard("{Enter}");
  const recovered = await screen.findByRole<HTMLImageElement>("img", { name: "Campus map" });
  await recovered.decode();
  expect(document.activeElement).toBe(recovered.closest("[data-image-state]"));
  expect(resolve).toHaveBeenCalledTimes(3);
});

function wavBytes() {
  const header = new Uint8Array(44 + 800);
  const view = new DataView(header.buffer);
  for (const [offset, label] of [
    [0, "RIFF"],
    [8, "WAVEfmt "],
    [36, "data"],
  ] as const) {
    header.set(new TextEncoder().encode(label), offset);
  }
  view.setUint32(4, header.length - 8, true);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  view.setUint32(40, 800, true);
  header.fill(128, 44);
  return header;
}

it("recovers corrupt native audio through keyboard retry and respects focus moved during lookup", async () => {
  const broken = blobUrl("invalid audio bytes", "audio/wav");
  const valid = blobUrl(wavBytes(), "audio/wav");
  let finishLookup!: (url: string) => void;
  const next = new Promise<string>((resolve) => {
    finishLookup = resolve;
  });
  const resolve = vi
    .fn<MediaPort["resolve"]>()
    .mockResolvedValueOnce(broken)
    .mockReturnValueOnce(next);
  const { container } = mount(audio, port(resolve));

  const retry = await screen.findByRole("button", { name: "Retry loading audio" });
  expect(screen.getByRole("alert").textContent).toBe("Audio unavailable");
  expect(container.querySelector("audio")).toBeNull();
  expect(resolve).toHaveBeenCalledTimes(1);
  screen.getByRole("button", { name: "Before" }).focus();
  await tabToControl();
  expect(document.activeElement).toBe(retry);
  await userEvent.keyboard("{Enter}");
  expect(screen.getByRole("status").textContent).toBe("Loading audio...");
  const after = screen.getByRole("button", { name: "After" });
  await tabToControl();
  expect(document.activeElement).toBe(after);
  finishLookup(valid);
  await screen.findByRole("button", { name: "Play" });
  await waitFor(() => expect(container.querySelector("audio")?.duration).toBeCloseTo(0.1));
  expect(document.activeElement).toBe(after);
  expect(resolve).toHaveBeenCalledTimes(2);
});

it("keeps Play focused on permission denial, ignores cancellation, and hands off source failures", async () => {
  const valid = blobUrl(wavBytes(), "audio/wav");
  const { container } = mount(
    audio,
    port(async () => valid),
  );
  const play = await screen.findByRole("button", { name: "Play" });
  const native = container.querySelector("audio");
  if (!native) throw new Error("Expected mounted audio");
  const playNative = vi
    .spyOn(native, "play")
    .mockRejectedValueOnce(new DOMException("permission detail", "NotAllowedError"))
    .mockRejectedValueOnce(new DOMException("cancel detail", "AbortError"))
    .mockRejectedValueOnce(new DOMException("codec detail", "NotSupportedError"));

  screen.getByRole("button", { name: "Before" }).focus();
  await tabToControl();
  expect(document.activeElement).toBe(play);
  await userEvent.keyboard("{Enter}");
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Playback was blocked. Try Play again.",
  );
  expect(document.activeElement).toBe(play);

  await userEvent.keyboard("{Enter}");
  await waitFor(() => expect(playNative).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(document.activeElement).toBe(play);

  await userEvent.keyboard("{Enter}");
  const retry = await screen.findByRole("button", { name: "Retry loading audio" });
  expect(document.activeElement).toBe(retry);
  await userEvent.keyboard("{Enter}");
  await screen.findByRole("button", { name: "Play" });
  expect(container.querySelector("audio")).not.toBe(native);
});
