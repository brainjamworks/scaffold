import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react";
import { useId, useState, type MouseEvent } from "react";

import type {
  AuthoringPublicationSnapshot,
  ScaffoldAuthoringPublishState,
} from "@/editor/shell/authoring/authoring-publication-controller";
import { iconSm } from "@/ui/tokens/icon-sizes";

import "./AuthoringPublishAction.css";

interface AuthoringPublishPresentation {
  readonly description?: string;
  readonly enabled: boolean;
  readonly label: string;
  readonly presentation: "primary" | "quiet";
}

const authoringPublishPolicy = {
  loading: {
    label: "Publish",
    enabled: false,
    description: "Loading publication status.",
    presentation: "primary",
  },
  "not-published": { label: "Publish", enabled: true, presentation: "primary" },
  published: {
    label: "Published",
    enabled: false,
    description: "This version is published.",
    presentation: "quiet",
  },
  unpublished: { label: "Publish changes", enabled: true, presentation: "primary" },
  unsaved: {
    label: "Publish",
    enabled: false,
    description: "Save changes before publishing.",
    presentation: "primary",
  },
  publishing: {
    label: "Publishing…",
    enabled: false,
    description: "Publishing is in progress.",
    presentation: "primary",
  },
  invalid: {
    label: "Publish",
    enabled: false,
    description: "Fix invalid content before publishing.",
    presentation: "primary",
  },
  "unavailable-content": {
    label: "Publish",
    enabled: false,
    description: "Unavailable content cannot be published.",
    presentation: "primary",
  },
  "unknown-destination": {
    label: "Publish",
    enabled: false,
    description: "Destination capabilities are unknown and cannot be verified for publishing.",
    presentation: "primary",
  },
  "unsupported-core-format": {
    label: "Publish",
    enabled: false,
    description: "This document format cannot be published.",
    presentation: "primary",
  },
  "projection-warning": {
    label: "Publish",
    enabled: false,
    description: "Resolve projection warnings before publishing.",
    presentation: "primary",
  },
  "payload-too-large": {
    label: "Publish",
    enabled: false,
    description: "The publication is too large.",
    presentation: "primary",
  },
  "stale-artifact-revision": {
    label: "Publish",
    enabled: false,
    description: "Save the latest revision before publishing.",
    presentation: "primary",
  },
  forbidden: {
    label: "Publish",
    enabled: false,
    description: "Publishing is not permitted.",
    presentation: "primary",
  },
  "invalid-payload": {
    label: "Publish",
    enabled: false,
    description: "The publication payload is invalid.",
    presentation: "primary",
  },
  error: {
    label: "Publish",
    enabled: true,
    description: "Publishing failed. Try again.",
    presentation: "primary",
  },
} as const satisfies Record<ScaffoldAuthoringPublishState, AuthoringPublishPresentation>;

export interface AuthoringPublishActionProps {
  readonly onPublish: () => void | Promise<boolean>;
  readonly onRetryStatus?: () => void;
  readonly publication?: AuthoringPublicationSnapshot | null | undefined;
  readonly publishOwner?: object | null | undefined;
  readonly publishState: ScaffoldAuthoringPublishState;
}

const STATUS_READ_FAILED = "Publication status could not be loaded.";
const RETRY_STATUS = "Retry publication status";
const RETRYING_STATUS = "Retrying publication status.";
const PUBLICATION_COMPLETE = "Publication complete. This version is now live for learners.";

interface PublishAnnouncement {
  readonly owner: AuthoringPublishActionProps["publishOwner"];
  readonly state: ScaffoldAuthoringPublishState;
  readonly revision:
    | NonNullable<AuthoringPublicationSnapshot["status"]>["publishedArtifactRevision"]
    | undefined;
  readonly failure: AuthoringPublicationSnapshot["lastFailure"] | undefined;
  readonly message: string;
}

function describePublicationTransition(previous: PublishAnnouncement, next: PublishAnnouncement) {
  if (next.failure?.reason === "status-load-failed") {
    return next.state === "loading" ? RETRYING_STATUS : `${STATUS_READ_FAILED} ${RETRY_STATUS}.`;
  }
  if (previous.failure?.reason === "status-load-failed" && !next.failure) {
    return "Publication status loaded.";
  }
  if (next.failure?.reason === "publication-not-activated") {
    return authoringPublishPolicy.error.description;
  }
  if (next.state === "publishing") return authoringPublishPolicy.publishing.label;
  if (
    !next.failure &&
    ((previous.revision !== undefined &&
      next.revision != null &&
      previous.revision !== next.revision) ||
      (previous.state === "publishing" && next.state === "published"))
  ) {
    return PUBLICATION_COMPLETE;
  }
  if (next.failure?.reason === "status-not-loaded") return "Publication status is still loading.";
  if (next.state === "error") return authoringPublishPolicy.error.description;
  if (next.state === "loading" || (next.state === "unsaved" && !next.failure)) return "";
  if (next.failure || previous.state === "publishing") {
    const policy: AuthoringPublishPresentation = authoringPublishPolicy[next.state];
    return policy.description ?? "";
  }
  return "";
}

export function AuthoringPublishAction({
  onPublish,
  onRetryStatus,
  publication,
  publishOwner,
  publishState,
}: AuthoringPublishActionProps) {
  const descriptionId = useId();
  const statusReadFailed = publication?.lastFailure?.reason === "status-load-failed";
  const retryingStatus = statusReadFailed && publishState === "loading";
  const policy: AuthoringPublishPresentation = statusReadFailed
    ? {
        label: retryingStatus ? "Retrying publication status…" : RETRY_STATUS,
        enabled: !retryingStatus && onRetryStatus !== undefined,
        description: retryingStatus ? RETRYING_STATUS : STATUS_READ_FAILED,
        presentation: "primary",
      }
    : authoringPublishPolicy[publishState];
  const publishing = publishState === "publishing";
  const current: PublishAnnouncement = {
    owner: publishOwner,
    state: publication?.inFlight ? "publishing" : publishState,
    revision: publication?.status?.publishedArtifactRevision,
    failure: publication?.lastFailure,
    message: "",
  };
  const [announcement, setAnnouncement] = useState(current);
  if (
    announcement.owner !== current.owner ||
    announcement.state !== current.state ||
    announcement.revision !== current.revision ||
    announcement.failure !== current.failure
  ) {
    setAnnouncement({
      ...current,
      message:
        announcement.owner === current.owner
          ? describePublicationTransition(announcement, current)
          : "",
    });
  }

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (!policy.enabled) {
      event.preventDefault();
      return;
    }
    if (statusReadFailed) {
      onRetryStatus?.();
      return;
    }
    void onPublish();
  };

  return (
    <>
      <span role="status" aria-live="polite" aria-atomic="true" className="sc-sr-only">
        {announcement.message}
      </span>
      <button
        aria-busy={publishing || retryingStatus || undefined}
        aria-describedby={policy.description ? descriptionId : undefined}
        aria-disabled={!policy.enabled}
        className="sc-app-publish-action"
        data-presentation={policy.presentation}
        data-publish-state={publishState}
        onClick={handleClick}
        type="button"
      >
        {publishing || retryingStatus ? (
          <CircleNotch
            aria-hidden
            className="sc-app-publish-action__spinner"
            size={iconSm}
            weight="bold"
          />
        ) : null}
        <span>{policy.label}</span>
      </button>
      {policy.description ? (
        <span className="sc-app-publish-action__description" id={descriptionId}>
          {policy.description}
        </span>
      ) : null}
    </>
  );
}
