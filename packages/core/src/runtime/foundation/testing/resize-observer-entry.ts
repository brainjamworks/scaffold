export function slideshowResizeEntry(target: Element): ResizeObserverEntry {
  const size = { inlineSize: 1024, blockSize: 576 };
  return {
    target,
    contentRect: new DOMRectReadOnly(0, 0, size.inlineSize, size.blockSize),
    contentBoxSize: [size],
    borderBoxSize: [size],
    devicePixelContentBoxSize: [size],
  };
}
