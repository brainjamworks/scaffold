import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import type {
  ScaffoldAuthoringArtifact,
  ScaffoldAuthoringEntryHostServices,
} from "@/host/contracts";
import { UiLocaleProvider } from "@/host/providers/UiLocaleProvider";
import type { ScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { PAGE_ACTIVITY_SURFACE_VARIANT } from "@/editor/surfaces/model/templates/page-activity";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { useAuthoringColorMode } from "@/theme/state/authoring-color-mode";
import { Button } from "@/ui/components/Button/Button";
import { AppShellState } from "@/ui/components/app/AppShellState/AppShellState";
import { Wordmark } from "@/ui/components/app/Mark/Mark";
import { AuthoringColorModeButton } from "@/editor/shell/chrome/AuthoringColorModeButton";

import {
  DocumentCreationGate,
  type DocumentCreationCapabilities,
  type DocumentCreationCatalogSupport,
  type DocumentCreationRequest,
  type DocumentCreationState,
} from "./DocumentCreationGate";
import type { AuthoringArtifactCreationResult } from "./createAndPersistAuthoringArtifact";
import type { ScaffoldAuthoringAppProps } from "./ScaffoldAuthoringApp";
import "./ScaffoldAuthoringEntry.css";

type ReadyAuthoringCapability = typeof import("./ScaffoldAuthoringApp");
type ArtifactCreationCapability = typeof import("./createAndPersistAuthoringArtifact");

let readyAuthoringCapabilityPromise: Promise<ReadyAuthoringCapability> | null = null;
let artifactCreationCapabilityPromise: Promise<ArtifactCreationCapability> | null = null;

function loadReadyAuthoringCapability(): Promise<ReadyAuthoringCapability> {
  readyAuthoringCapabilityPromise ??= import("./ScaffoldAuthoringApp");
  return readyAuthoringCapabilityPromise;
}

function loadArtifactCreationCapability(): Promise<ArtifactCreationCapability> {
  artifactCreationCapabilityPromise ??= import("./createAndPersistAuthoringArtifact");
  return artifactCreationCapabilityPromise;
}

type FailedCapability = "ready_authoring" | "artifact_creation";

class CapabilityLoadError extends Error {
  constructor(readonly capability: FailedCapability) {
    super(`Scaffold ${capability} capability could not be loaded.`);
  }
}

export interface ScaffoldAuthoringEntryProps extends Omit<
  ScaffoldAuthoringAppProps,
  "artifact" | "services"
> {
  application: ScaffoldApplication;
  artifact: ScaffoldAuthoringArtifact | null;
  services: ScaffoldAuthoringEntryHostServices;
  /**
   * Explicit host opt-in for capability-gated creation formats (such as Activity).
   * Omitted by default to preserve existing Flow and Slides creation gate defaults.
   */
  creationCapabilities?: Partial<DocumentCreationCapabilities>;
  /** Locale preference for UI formatting in authoring and Preview. */
  uiLocale?: string;
}

export function ScaffoldAuthoringEntry({ uiLocale, ...props }: ScaffoldAuthoringEntryProps) {
  return (
    <UiLocaleProvider uiLocale={uiLocale}>
      <ScaffoldAuthoringEntryContent {...props} />
    </UiLocaleProvider>
  );
}

function ScaffoldAuthoringEntryContent({
  application,
  artifact,
  creationCapabilities,
  services,
  ...appProps
}: Omit<ScaffoldAuthoringEntryProps, "uiLocale">) {
  const creationGateRef = useRef<HTMLElement>(null);
  const [createdArtifactState, setCreatedArtifactState] = useState<{
    result: AuthoringArtifactCreationResult;
    titleInputRef: ((input: HTMLInputElement | null) => void) | undefined;
  } | null>(null);
  const [creationState, setCreationState] = useState<DocumentCreationState>("idle");
  const [readyCapability, setReadyCapability] = useState<ReadyAuthoringCapability | null>(null);
  const [failedCapability, setFailedCapability] = useState<FailedCapability | null>(null);
  const inFlightCreationAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const savingRef = useRef(false);
  const activeCreation = artifact === null ? (createdArtifactState?.result ?? null) : null;
  const activeArtifact = artifact ?? activeCreation?.artifact ?? null;
  const catalogSupport = useMemo<DocumentCreationCatalogSupport>(
    () => ({
      availableActionIds: new Set(
        application.authoring.catalogues.inDocument.actions.map((action) => action.id),
      ),
      supportsActivitySurface: Boolean(
        application.capabilities.surfaces.registry
          .get(PAGE_ACTIVITY_SURFACE_VARIANT)
          ?.modes.includes("page"),
      ),
    }),
    [application],
  );

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      inFlightCreationAbortRef.current?.abort();
      inFlightCreationAbortRef.current = null;
    };
  }, []);

  const [previousArtifact, setPreviousArtifact] = useState(artifact);
  if (previousArtifact !== artifact) {
    setPreviousArtifact(artifact);
    if (artifact !== null) {
      setCreatedArtifactState(null);
      setCreationState("idle");
    }
  }

  useLayoutEffect(() => {
    if (artifact === null) return;
    inFlightCreationAbortRef.current?.abort();
    inFlightCreationAbortRef.current = null;
  }, [artifact]);

  useEffect(() => {
    if (!activeArtifact || readyCapability || failedCapability) return;
    let cancelled = false;
    void loadReadyAuthoringCapability()
      .then((capability) => {
        if (!cancelled) setReadyCapability(capability);
      })
      .catch(() => {
        if (!cancelled) setFailedCapability("ready_authoring");
      });
    return () => {
      cancelled = true;
    };
  }, [activeArtifact, failedCapability, readyCapability]);

  const handleCancelCreation = useCallback(() => {
    const controller = inFlightCreationAbortRef.current;
    if (!controller || savingRef.current) return;
    inFlightCreationAbortRef.current = null;
    controller.abort();
    setCreationState("idle");
  }, []);

  const handleCreateDocument = useCallback(
    (request: DocumentCreationRequest) => {
      if (inFlightCreationAbortRef.current) return;
      savingRef.current = false;
      const attemptController = new AbortController();
      inFlightCreationAbortRef.current = attemptController;
      setCreationState("creating");
      setFailedCapability(null);

      const isAttemptActive = () => mountedRef.current && !attemptController.signal.aborted;

      const readyPromise = loadReadyAuthoringCapability()
        .then((capability) => {
          if (mountedRef.current) setReadyCapability(capability);
          return capability;
        })
        .catch(() => {
          throw new CapabilityLoadError("ready_authoring");
        });
      const creationCapabilityPromise = loadArtifactCreationCapability().catch(() => {
        throw new CapabilityLoadError("artifact_creation");
      });
      void Promise.all([readyPromise, creationCapabilityPromise])
        .then(([readyAuthoring, { createAndPersistAuthoringArtifact }]) => {
          if (!isAttemptActive()) return null;
          return createAndPersistAuthoringArtifact({
            intent: request.intent,
            ...(request.intent === "activity" && request.presetId !== undefined
              ? { presetId: request.presetId }
              : {}),
            ...(request.intent === "activity" && request.blockActionIds !== undefined
              ? { blockActionIds: request.blockActionIds }
              : {}),
            ...(creationCapabilities ? { capabilities: creationCapabilities } : {}),
            onSaving: () => {
              savingRef.current = true;
              setCreationState("saving");
            },
            services,
            authoringEnvironment: readyAuthoring.createScaffoldAuthoringAppEnvironment(application),
            signal: attemptController.signal,
          });
        })
        .then((result) => {
          if (!result || !isAttemptActive()) return;
          if (result.isErr()) {
            setCreationState(result.error.reason === "cancelled" ? "idle" : "error");
            return;
          }
          setCreatedArtifactState({
            result: result.value,
            titleInputRef: createReadyTitleFocusRef(creationGateRef.current),
          });
          setCreationState("idle");
        })
        .catch((error: unknown) => {
          if (!isAttemptActive()) return;
          if (error instanceof CapabilityLoadError) {
            setFailedCapability(error.capability);
            return;
          }
          setCreationState("error");
        })
        .finally(() => {
          if (inFlightCreationAbortRef.current === attemptController) {
            inFlightCreationAbortRef.current = null;
          }
        });
    },
    [application, creationCapabilities, services],
  );

  if (failedCapability) {
    return (
      <ScaffoldAuthoringEntryAppSurface>
        <ScaffoldAuthoringCapabilityUnavailable capability={failedCapability} />
      </ScaffoldAuthoringEntryAppSurface>
    );
  }

  if (!activeArtifact) {
    return (
      <ScaffoldAuthoringEntryAppSurface>
        <DocumentCreationGate
          {...(creationCapabilities ? { capabilities: creationCapabilities } : {})}
          catalogSupport={catalogSupport}
          onCancel={handleCancelCreation}
          onCreate={handleCreateDocument}
          rootRef={creationGateRef}
          state={creationState}
        />
      </ScaffoldAuthoringEntryAppSurface>
    );
  }

  if (!readyCapability) {
    return (
      <ScaffoldAuthoringEntryAppSurface>
        <AppShellState kind="loading" title="Opening editor" />
      </ScaffoldAuthoringEntryAppSurface>
    );
  }

  const { ScaffoldAuthoringAppForEntry } = readyCapability;
  return (
    <ScaffoldAuthoringAppForEntry
      {...appProps}
      application={application}
      artifact={activeArtifact}
      initialSavedArtifactRevision={activeCreation?.artifactRevision ?? null}
      services={services}
      titleInputRef={artifact === null ? createdArtifactState?.titleInputRef : undefined}
    />
  );
}

function createReadyTitleFocusRef(gate: HTMLElement | null) {
  const ownerDocument = gate?.ownerDocument;
  if (!ownerDocument || !gate?.contains(ownerDocument.activeElement)) return undefined;

  let pending = true;
  return (input: HTMLInputElement | null) => {
    if (!input || !pending) return;
    pending = false;
    // The focused creation control was removed. Leave any newly focused control alone.
    if (
      input.ownerDocument === ownerDocument &&
      ownerDocument.activeElement === ownerDocument.body
    ) {
      input.focus();
    }
  };
}

function ScaffoldAuthoringEntryAppSurface({ children }: { children: ReactNode }) {
  const { mode, toggleMode } = useAuthoringColorMode();
  return (
    <AppThemeProvider appearance={mode}>
      <div className="sc-scaffold-authoring-entry-surface">
        <header className="sc-scaffold-authoring-entry-surface__header">
          <Wordmark markSize={28} surface={mode} />
          <AuthoringColorModeButton mode={mode} onToggle={toggleMode} />
        </header>
        {children}
      </div>
    </AppThemeProvider>
  );
}

function ScaffoldAuthoringCapabilityUnavailable({ capability }: { capability: FailedCapability }) {
  const title =
    capability === "ready_authoring"
      ? "The editor couldn’t load"
      : "Document creation couldn’t load";
  return (
    <AppShellState
      action={
        <Button variant="secondary" onClick={() => window.location.reload()}>
          Reload page
        </Button>
      }
      description="Reload this page to try again."
      kind="error"
      title={title}
    />
  );
}
