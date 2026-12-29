import { useMemo } from "react";

import { ScaffoldAuthoringEntry } from "@scaffold/core/authoring";
import { createScaffoldApplication } from "@scaffold/core/extensions";
import type { LearnerPublicationStatus, ScaffoldAuthoringArtifact } from "@scaffold/core/ports";
import type { ScaffoldArtifact } from "@scaffold/core/format";

import { createMoodleAuthoringHostServices } from "./authoring-ports";
import { MoodleLearnerRoot } from "./MoodleLearnerRoot";
import { MoodleLoadHost } from "./MoodleLoadHost";
import type { MoodleApplicationConfig, MoodleArtifactAccess, MoodlePayload } from "./types";

const scaffoldApplication = createScaffoldApplication();
const moodleCreationCapabilities = Object.freeze({ activityCreation: true });

interface MoodleAppProps {
  config: MoodleApplicationConfig;
}

export function MoodleApp({ config }: MoodleAppProps) {
  if (config.surface === "learner") return <MoodleLearnerRoot config={config} />;
  return (
    <MoodleLoadHost config={config}>
      {(payload) =>
        payload.artifactAccess.status === "supported" ? (
          <LoadedMoodleAuthoringApp config={config} payload={payload} />
        ) : (
          <MoodleArtifactUnavailable access={payload.artifactAccess} />
        )
      }
    </MoodleLoadHost>
  );
}

function LoadedMoodleAuthoringApp({
  config,
  payload,
}: {
  config: Extract<MoodleApplicationConfig, { surface: "authoring" }>;
  payload: MoodlePayload;
}) {
  const { artifact, publicationStatus } = payload;
  if (!artifact || !publicationStatus) {
    throw new Error("Supported authoring payload must include an artifact and publication status.");
  }

  const authoringArtifact = useMemo(() => toAuthoringArtifact(artifact), [artifact]);
  const metadata = useMemo(
    () => ({ id: artifact.id, title: artifact.title }),
    [artifact.id, artifact.title],
  );

  return (
    <MoodleAuthoringApp
      artifact={authoringArtifact}
      cmid={config.cmid}
      metadata={metadata}
      publicationStatus={publicationStatus}
      returnUrl={config.returnUrl}
      uiLocale={config.uiLocale ?? "en"}
    />
  );
}

interface MoodleAuthoringAppProps {
  artifact: ScaffoldAuthoringArtifact | null;
  cmid: number;
  metadata: { id: string; title: string };
  publicationStatus: LearnerPublicationStatus;
  returnUrl: string;
  uiLocale: string;
}

function toAuthoringArtifact(artifact: ScaffoldArtifact): ScaffoldAuthoringArtifact | null {
  return artifact.content === null ? null : { ...artifact, content: artifact.content };
}

function MoodleAuthoringApp({
  artifact,
  cmid,
  metadata,
  publicationStatus,
  returnUrl,
  uiLocale,
}: MoodleAuthoringAppProps) {
  const artifactId = metadata.id;
  const artifactTitle = metadata.title;
  const services = useMemo(
    () =>
      createMoodleAuthoringHostServices(
        cmid,
        { id: artifactId, title: artifactTitle },
        publicationStatus,
      ),
    [artifactId, artifactTitle, cmid, publicationStatus],
  );

  const entry = (
    <ScaffoldAuthoringEntry
      uiLocale={uiLocale}
      application={scaffoldApplication}
      artifact={artifact}
      creationCapabilities={moodleCreationCapabilities}
      services={services}
      className="sc-moodle-root sc-moodle-author-shell"
      mainClassName="sc-moodle-editor-scroll"
      scrollModel="contained"
      hostHeaderActions={() => ({
        utility: <MoodleReturnLink returnUrl={returnUrl} />,
      })}
    />
  );

  if (artifact) {
    return entry;
  }

  return (
    <div className="sc-moodle-author-host">
      <nav className="sc-moodle-author-nav" aria-label="Scaffold authoring">
        <MoodleReturnLink returnUrl={returnUrl} />
      </nav>
      {entry}
    </div>
  );
}

function MoodleArtifactUnavailable({
  access,
}: {
  access: Exclude<MoodleArtifactAccess, { readonly status: "supported" }>;
}) {
  const message =
    access.status === "unsupported-core-format"
      ? access.documentVersion < access.supportedVersion
        ? "This course uses an older version of Scaffold that this runtime does not support."
        : "This course was created by a newer version of Scaffold."
      : "The Scaffold document is invalid.";

  return (
    <div className="sc-moodle-root sc-moodle-error" role="alert">
      <strong>Scaffold content could not be opened.</strong>
      <span>{message}</span>
    </div>
  );
}

function MoodleReturnLink({ returnUrl }: { returnUrl: string }) {
  return (
    <a
      className="sc-scaffold-authoring-action sc-moodle-return-link"
      href={returnUrl}
      target="_top"
    >
      <span className="sc-moodle-return-icon" aria-hidden="true">
        ←
      </span>
      Back to activity
    </a>
  );
}
