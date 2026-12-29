import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { ScaffoldAuthoringEntry } from "@scaffold/core/authoring";
import { createScaffoldApplication, creativeSceneExtensionPack } from "@scaffold/core/extensions";
import {
  INTERACTIONS_FIXTURE_ARTIFACT_ID,
  createInteractionsFixtureArtifact,
} from "@scaffold/core/format";
import {
  resolveUiLocale,
  type ArtifactPersistenceFailure,
  type ScaffoldAuthoringArtifact,
} from "@scaffold/core/ports";

import { ACTIVITY_FIXTURE_ARTIFACT_ID, createActivityFixtureArtifact } from "./activityFixture";
import { browserMediaPort } from "./ports/browserMediaPort";
import { browserPersistencePort } from "./ports/browserPersistencePort";
import { requestPersistentStorage } from "./ports/browserStorageDb";
import { createBrowserLearnerPublicationPort } from "./ports/createBrowserLearnerPublicationPort";
import { LOCAL_ARTIFACT_ID } from "./ports/local-artifact-id";
import "./PlaygroundApp.css";

/**
 * Browser-local Scaffold playground.
 *
 * One single-document, IndexedDB-backed editor surface deployed to
 * playground.scaffold.ac. Adapters provide their own host ports and
 * lifecycle actions instead of importing this application.
 */

const DEFAULT_TITLE = "Untitled";
const scaffoldApplication = createScaffoldApplication({
  packs: [creativeSceneExtensionPack],
});
const playgroundCreationCapabilities = Object.freeze({ activityCreation: true });

type LocalAssessmentPortModule = typeof import("./ports/createLocalAssessmentPort");

let localAssessmentPortModulePromise: Promise<LocalAssessmentPortModule> | null = null;

function loadLocalAssessmentPortModule(): Promise<LocalAssessmentPortModule> {
  localAssessmentPortModulePromise ??= import("./ports/createLocalAssessmentPort");
  return localAssessmentPortModulePromise;
}

export interface PlaygroundAppProps {
  /**
   * IndexedDB key the artifact is saved under. Defaults to one stable
   * single-document slot per playground origin.
   */
  artifactId?: string;
  /**
   * Extra header action slot rendered to the left of the built-in
   * Agent / Preview buttons. The playground uses this for its Reset
   * button.
   */
  headerExtras?: ReactNode;
}

type PlaygroundLoadFailure =
  | { reason: "storage-unavailable" | "read-aborted"; artifactId: string; cause: DOMException }
  | { reason: "seed-failed"; failure: ArtifactPersistenceFailure };

type PlaygroundLoadState =
  | { status: "loading" }
  | { status: "loaded"; artifact: ScaffoldAuthoringArtifact | null }
  | { status: "failed"; error: PlaygroundLoadFailure }
  | { status: "defect"; cause: unknown };

export function PlaygroundApp({
  artifactId = LOCAL_ARTIFACT_ID,
  headerExtras,
}: PlaygroundAppProps) {
  const [load, setLoad] = useState<{ artifactId: string; state: PlaygroundLoadState }>({
    artifactId,
    state: { status: "loading" },
  });
  const loadState: PlaygroundLoadState =
    load.artifactId === artifactId ? load.state : { status: "loading" };
  if (load.artifactId !== artifactId) {
    setLoad({ artifactId, state: { status: "loading" } });
  }
  const focusAnchor = useRef<HTMLDivElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const anchor = focusAnchor.current;
    if (loadState.status === "failed" && anchor?.ownerDocument.activeElement === anchor) {
      retryButton.current?.focus({ preventScroll: true });
    }
  }, [loadState.status]);
  const [attempt, setAttempt] = useState(0);
  const [agentOpen, setAgentOpen] = useState(false);
  const [uiLocale] = useState(() =>
    resolveUiLocale(...(navigator.languages ?? []), navigator.language),
  );
  const learnerPublicationPort = useMemo(
    () => createBrowserLearnerPublicationPort(artifactId),
    [artifactId],
  );
  const authoringServices = useMemo(
    () => ({
      artifactPersistence: browserPersistencePort,
      artifactCreation: {
        createArtifactMetadata: async () => ({
          id: artifactId,
          title: DEFAULT_TITLE,
        }),
      },
      learnerPublication: learnerPublicationPort,
      media: browserMediaPort,
    }),
    [artifactId, learnerPublicationPort],
  );

  // Cancel at commit so a retired fixture load cannot begin a seed write.
  useLayoutEffect(() => {
    let cancelled = false;
    function complete(state: PlaygroundLoadState) {
      if (!cancelled) setLoad({ artifactId, state });
    }

    async function loadDraft() {
      // Start after StrictMode's synchronous effect replay can retire the first setup.
      await Promise.resolve();
      if (cancelled) return;
      void requestPersistentStorage();

      let persisted;
      try {
        persisted = await browserPersistencePort.loadArtifact(artifactId);
      } catch (cause) {
        const error = classifyDraftReadFailure(artifactId, cause);
        if (!error) throw cause;
        complete({ status: "failed", error });
        return;
      }

      if (cancelled) return;
      if (persisted !== null) {
        complete({ status: "loaded", artifact: persisted.artifact });
        return;
      }

      const seed = createFixtureSeed(artifactId);
      if (seed) {
        const saved = await browserPersistencePort.saveArtifact({ artifact: seed });
        if (saved.isErr()) {
          complete({ status: "failed", error: { reason: "seed-failed", failure: saved.error } });
          return;
        }
      }
      complete({ status: "loaded", artifact: seed });
    }

    void loadDraft().catch((cause: unknown) => {
      if (cancelled) {
        console.error("Unable to load the Playground draft.", { artifactId, cause });
        return;
      }
      complete({ status: "defect", cause });
    });

    return () => {
      cancelled = true;
    };
  }, [artifactId, attempt]);

  if (loadState.status === "defect") throw loadState.cause;
  return (
    <div ref={focusAnchor}>
      {loadState.status === "loading" && (
        <div role="status" aria-label="Loading Playground" className="sc-playground-loading" />
      )}
      {loadState.status === "failed" && (
        <div role="alert">
          <p>
            {loadState.error.reason === "seed-failed"
              ? "The Playground example could not be saved."
              : "The Playground draft could not be loaded."}
          </p>
          <button
            ref={retryButton}
            type="button"
            onClick={({ currentTarget }) => {
              if (currentTarget.ownerDocument.activeElement === currentTarget) {
                const anchor = focusAnchor.current;
                if (anchor) {
                  // Avoid capturing clicks on disabled Preview controls after retry.
                  anchor.tabIndex = -1;
                  anchor.addEventListener("blur", () => anchor.removeAttribute("tabindex"), {
                    once: true,
                  });
                  anchor.focus({ preventScroll: true });
                }
              }
              setLoad({ artifactId, state: { status: "loading" } });
              setAttempt((current) => current + 1);
            }}
          >
            Try again
          </button>
        </div>
      )}
      {loadState.status === "loaded" && (
        <ScaffoldAuthoringEntry
          uiLocale={uiLocale}
          application={scaffoldApplication}
          artifact={loadState.artifact}
          creationCapabilities={playgroundCreationCapabilities}
          services={authoringServices}
          hostHeaderActions={() => ({ utility: headerExtras })}
          agentOpen={agentOpen}
          onAgentOpenChange={setAgentOpen}
          onAgentClose={() => setAgentOpen(false)}
          createPreviewServices={async (previewContent) => {
            const { createLocalAssessmentPortFromProjection } =
              await loadLocalAssessmentPortModule();
            return {
              assessment: createLocalAssessmentPortFromProjection(() => previewContent),
              media: browserMediaPort,
            };
          }}
          className="sc-playground-authoring-app"
        />
      )}
    </div>
  );
}

function createFixtureSeed(artifactId: string) {
  switch (artifactId) {
    case INTERACTIONS_FIXTURE_ARTIFACT_ID:
      return createInteractionsFixtureArtifact();
    case ACTIVITY_FIXTURE_ARTIFACT_ID:
      return createActivityFixtureArtifact(scaffoldApplication);
    default:
      return null;
  }
}

function classifyDraftReadFailure(
  artifactId: string,
  cause: unknown,
): PlaygroundLoadFailure | undefined {
  if (!(cause instanceof DOMException)) return undefined;
  switch (cause.name) {
    case "AbortError":
    case "UnknownError":
      return { reason: "read-aborted", artifactId, cause };
    case "InvalidStateError":
    case "NotSupportedError":
    case "SecurityError":
      return { reason: "storage-unavailable", artifactId, cause };
  }
  return undefined;
}
