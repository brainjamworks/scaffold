import { createStore } from "zustand/vanilla";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";

import {
  AuthorPreviewSessionController,
  type AuthorPreviewSnapshot,
  type CreateAuthorPreviewSessionControllerInput,
} from "./author-preview-session-controller";
import type { AuthoringDocumentBinding } from "./use-authoring-document";

export type AuthorPreviewBinding =
  | { readonly status: "initializing" }
  | {
      readonly status: "ready";
      readonly session: AuthorPreviewSessionController;
      readonly snapshot: AuthorPreviewSnapshot;
    };

export interface UseAuthorPreviewInput {
  readonly document: Pick<AuthoringDocumentBinding, "getSnapshot" | "subscribe">;
  readonly prepare: CreateAuthorPreviewSessionControllerInput["prepare"];
}

interface PreviewOwnerState {
  readonly document: UseAuthorPreviewInput["document"];
  readonly session: AuthorPreviewSessionController;
}

const NO_SNAPSHOT = null;
const subscribeToInitializingOwner = () => () => undefined;
const getInitializingSnapshot = () => NO_SNAPSHOT;

export function useAuthorPreview({
  document,
  prepare,
}: UseAuthorPreviewInput): AuthorPreviewBinding {
  const prepareRef = useRef(prepare);
  useLayoutEffect(() => {
    prepareRef.current = prepare;
  }, [prepare]);
  const ownerStore = useMemo(() => createStore<PreviewOwnerState | null>(() => null), []);
  const ownerState = useSyncExternalStore(
    ownerStore.subscribe,
    ownerStore.getState,
    ownerStore.getInitialState,
  );
  const session = ownerState?.document === document ? ownerState.session : null;

  useEffect(() => {
    const nextSession = new AuthorPreviewSessionController({
      prepare: (input, retainedServices) => prepareRef.current(input, retainedServices),
    });
    const unsubscribeDocument = document.subscribe(() => {
      nextSession.observeDocument(document.getSnapshot());
    });
    nextSession.observeDocument(document.getSnapshot());
    ownerStore.setState({ document, session: nextSession });
    return () => {
      ownerStore.setState(null);
      unsubscribeDocument();
      nextSession.dispose();
    };
  }, [document, ownerStore]);

  const subscribe = useCallback(
    (listener: () => void) => session?.subscribe(listener) ?? subscribeToInitializingOwner(),
    [session],
  );
  const getSnapshot = useCallback(
    () => session?.getSnapshot() ?? getInitializingSnapshot(),
    [session],
  );
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  return session && snapshot ? { status: "ready", session, snapshot } : { status: "initializing" };
}
