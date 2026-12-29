import { useCallback, useLayoutEffect, useRef, useState, type Ref } from "react";

function attachRef(ref: NonNullable<Ref<HTMLDivElement>>, node: HTMLDivElement): () => void {
  if (typeof ref === "function") {
    const dispose = ref(node);
    return typeof dispose === "function"
      ? dispose
      : () => {
          ref(null);
        };
  }

  ref.current = node;
  return () => {
    ref.current = null;
  };
}

export function useDialogContentRef(forwardedRef: Ref<HTMLDivElement>) {
  const [contentElement, setContentElement] = useState<HTMLDivElement | null>(null);
  const owner = useRef<{ ref: NonNullable<typeof forwardedRef>; dispose: () => void } | null>(null);

  const contentRef = useCallback((node: HTMLDivElement | null) => {
    setContentElement(node);
    if (node === null) return;

    return () => {
      const previous = owner.current;
      owner.current = null;
      previous?.dispose();
      setContentElement(null);
    };
  }, []);

  // Presence keeps its composed ref stable and can retain closed content during an exit.
  // Transfer ownership only while the node remains open. Its DOM ref owns eventual cleanup.
  useLayoutEffect(() => {
    if (!contentElement?.isConnected || contentElement.dataset.state === "closed") return;
    const previous = owner.current;
    if ((previous?.ref ?? null) === forwardedRef) return;

    owner.current = null;
    previous?.dispose();
    if (forwardedRef) {
      owner.current = { ref: forwardedRef, dispose: attachRef(forwardedRef, contentElement) };
    }
  });

  return { contentElement, contentRef };
}
