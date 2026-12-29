import { ScaffoldAuthoringEntry, type AuthoringSaveResult } from "@scaffold/core/authoring";
import type { ScaffoldAuthoringArtifact } from "@scaffold/core/ports";
import { createScaffoldApplication } from "@scaffold/core/extensions";
import { useMemo, useRef } from "react";

import type { ScaffoldXBlockInnerInitPayload } from "../types";
import type { XBlockInnerBridge } from "./xblock-inner-bridge";
import {
  createXBlockAuthoringHostServices,
  createXBlockPreviewLearnerServices,
} from "./authoring-ports";
import { notifyXBlockDone, notifyXBlockSaveEnd, notifyXBlockSaveStart } from "./xblock-host";

const scaffoldApplication = createScaffoldApplication();
const xblockCreationCapabilities = Object.freeze({ activityCreation: true });

interface XBlockStudioAppProps {
  data: ScaffoldXBlockInnerInitPayload;
  bridge: XBlockInnerBridge;
}

export function XBlockStudioApp({ data, bridge }: XBlockStudioAppProps) {
  if (data.artifactAccess.status !== "supported" || !data.artifact || !data.publicationStatus) {
    throw new Error(
      "Supported XBlock Studio payload must include an artifact and publication status.",
    );
  }
  const { publicationStatus } = data;
  const artifact: ScaffoldAuthoringArtifact | null =
    data.artifact.content === null ? null : { ...data.artifact, content: data.artifact.content };
  const authoringServices = useMemo(
    () =>
      createXBlockAuthoringHostServices(bridge, {
        publicationStatus,
        resolvedMedia: data.resolvedMedia,
      }),
    [bridge, publicationStatus, data.resolvedMedia],
  );
  const previewServices = useMemo(
    () =>
      createXBlockPreviewLearnerServices(bridge, {
        resolvedMedia: data.resolvedMedia,
      }),
    [bridge, data.resolvedMedia],
  );
  const manualSaveInFlightRef = useRef(false);

  return (
    <div className="sc-xblock-root sc-xblock-studio-shell">
      <ScaffoldAuthoringEntry
        uiLocale={data.uiLocale ?? "en"}
        application={scaffoldApplication}
        artifact={artifact}
        creationCapabilities={xblockCreationCapabilities}
        services={authoringServices}
        createPreviewServices={() => previewServices}
        className="sc-xblock-authoring-app"
        hostHeaderActions={(context) => {
          const activate = (action: "save" | "done") => {
            void saveWithHostNotification(
              bridge,
              context.saveNow,
              manualSaveInFlightRef,
              action,
            ).catch((error: unknown) => console.error("Scaffold Studio action failed", error));
          };
          return {
            beforePublish: (
              <XBlockStudioAction
                action="save"
                busy={context.saveState === "saving"}
                onActivate={() => {
                  activate("save");
                }}
              />
            ),
            afterPublish: (
              <XBlockStudioAction
                action="done"
                busy={context.saveState === "saving"}
                onActivate={() => {
                  activate("done");
                }}
              />
            ),
          };
        }}
        scrollModel="contained"
        mainClassName="sc-xblock-editor-scroll"
      />
    </div>
  );
}

async function saveWithHostNotification(
  bridge: XBlockInnerBridge,
  saveNow: () => Promise<AuthoringSaveResult>,
  inFlightRef: { current: boolean },
  action: "save" | "done",
): Promise<void> {
  if (inFlightRef.current) return;
  inFlightRef.current = true;
  try {
    await notifyXBlockSaveStart(bridge);
    let saved: AuthoringSaveResult;
    try {
      saved = await saveNow();
    } catch (saveError) {
      try {
        await notifyXBlockSaveEnd(bridge);
      } catch (notificationError) {
        throw new AggregateError(
          [saveError, notificationError],
          "Scaffold Save and save-end notification failed",
        );
      }
      throw saveError;
    }
    await notifyXBlockSaveEnd(bridge);
    if (action === "done" && saved.isOk()) await notifyXBlockDone(bridge);
  } finally {
    inFlightRef.current = false;
  }
}

function XBlockStudioAction({
  action,
  busy,
  onActivate,
}: {
  action: "save" | "done";
  busy: boolean;
  onActivate: () => void;
}) {
  const label = action === "save" ? "Save" : "Done";
  return (
    <button
      type="button"
      className={`sc-xblock-header-action sc-xblock-header-action--${
        action === "save" ? "secondary" : "primary"
      }`}
      disabled={busy}
      onClick={onActivate}
    >
      {label}
    </button>
  );
}
