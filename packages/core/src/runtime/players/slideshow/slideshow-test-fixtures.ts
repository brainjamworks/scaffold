import { EmbeddedDataIdSchema, EmbeddedNodeIdSchema } from "@scaffold/contracts";
import type { SlideshowSurfaceRuntimeComposition } from "./slideshow-surface-runtime-composition";

export function requirePresent<T>(value: T): NonNullable<T> {
  if (value == null) throw new Error("Expected a slideshow test fixture value");
  return value;
}

const fixtureIds = new Map<string, string>();

function fixtureId(label: string): string {
  if (/^[0-9A-Za-z_-]{12}$/.test(label)) return label;
  let id = fixtureIds.get(label);
  if (id === undefined) {
    id = `fixture${String(fixtureIds.size).padStart(5, "0")}`;
    fixtureIds.set(label, id);
  }
  return id;
}

export function fixtureNodeId(label: string) {
  return EmbeddedNodeIdSchema.parse(fixtureId(label));
}

export function fixtureDataId(label: string) {
  return EmbeddedDataIdSchema.parse(fixtureId(label));
}

export function requireHtmlElement(node: Node): HTMLElement {
  if (!(node instanceof HTMLElement)) throw new Error("Expected an HTML element");
  return node;
}

export function resizeObserverEntry(
  target: Element,
  width: number,
  height: number,
): ResizeObserverEntry {
  const size: ResizeObserverSize = { inlineSize: width, blockSize: height };
  return {
    target,
    contentRect: new DOMRectReadOnly(0, 0, width, height),
    borderBoxSize: [size],
    contentBoxSize: [size],
    devicePixelContentBoxSize: [size],
  };
}

type CompositionWithControls = SlideshowSurfaceRuntimeComposition &
  Required<Pick<SlideshowSurfaceRuntimeComposition, "presentationControls">>;

type CompositionWithSeek = CompositionWithControls &
  Required<Pick<SlideshowSurfaceRuntimeComposition, "seek">>;

function hasPresentationControls(
  composition: SlideshowSurfaceRuntimeComposition | null | undefined,
): composition is CompositionWithControls {
  return composition?.presentationControls !== undefined;
}

function hasPresentationSeek(
  composition: CompositionWithControls,
): composition is CompositionWithSeek {
  return composition.seek !== undefined;
}

export function requirePresentationControls(
  composition: SlideshowSurfaceRuntimeComposition | null | undefined,
  message: string,
): CompositionWithControls {
  if (!hasPresentationControls(composition)) throw new Error(message);
  return composition;
}

export function requirePresentationSeek(
  composition: SlideshowSurfaceRuntimeComposition | null | undefined,
  message: string,
): CompositionWithSeek {
  if (!hasPresentationControls(composition) || !hasPresentationSeek(composition)) {
    throw new Error(message);
  }
  return composition;
}
