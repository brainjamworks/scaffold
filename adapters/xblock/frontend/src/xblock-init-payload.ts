import type {
  ScaffoldXBlockInnerInitPayload,
  ScaffoldXBlockLearnerInitialState,
  ScaffoldXBlockOuterData,
  ScaffoldXBlockView,
} from "./types";

interface BuildXBlockInnerInitPayloadOptions {
  view: ScaffoldXBlockView;
  data: ScaffoldXBlockOuterData;
  document: Document;
  defaultMediaContext: NonNullable<ScaffoldXBlockOuterData["mediaContext"]>;
}

export function buildXBlockInnerInitPayload({
  view,
  data,
  document,
  defaultMediaContext,
}: BuildXBlockInnerInitPayloadOptions): ScaffoldXBlockInnerInitPayload & {
  uiLocaleCandidates: readonly (string | undefined)[];
} {
  const navigator = document.defaultView?.navigator;
  const { learnerPublication, publicationStatus } = data;
  if (view === "student" && !learnerPublication) {
    throw new Error("XBlock student payload is missing learner publication state.");
  }
  if (view === "studio" && data.artifactAccess.status === "supported" && !publicationStatus) {
    throw new Error("XBlock Studio payload is missing publication status.");
  }
  const supported = data.artifactAccess.status === "supported";
  return {
    view,
    uiLocaleCandidates: [
      data.uiLocale,
      document.documentElement.lang,
      ...(navigator?.languages ?? []),
      navigator?.language,
    ],
    artifactAccess: data.artifactAccess,
    artifact: supported ? data.artifact : null,
    mediaContext: data.mediaContext ?? defaultMediaContext,
    ...(supported && data.resolvedMedia ? { resolvedMedia: data.resolvedMedia } : {}),
    ...(typeof data.protocolVersion === "number" ? { protocolVersion: data.protocolVersion } : {}),
    initialLearnerState: supported ? toXBlockInitialLearnerState(data, view) : {},
    learnerPublication:
      view === "student" && learnerPublication
        ? learnerPublication
        : {
            status: "invalid",
            issues: [
              {
                code: "missing_learner_publication",
                message: "Learner publication is unavailable.",
                path: [],
              },
            ],
          },
    ...(view === "studio" && publicationStatus ? { publicationStatus } : {}),
  };
}

export function toXBlockInitialLearnerState(
  data: Pick<ScaffoldXBlockOuterData, "assessmentSnapshot" | "learnerActivitySnapshot">,
  view: ScaffoldXBlockView,
): ScaffoldXBlockLearnerInitialState {
  if (view === "studio") {
    return {};
  }

  return {
    ...(data.assessmentSnapshot === undefined
      ? {}
      : { assessmentSnapshot: data.assessmentSnapshot }),
    ...(data.learnerActivitySnapshot === undefined
      ? {}
      : { learnerActivitySnapshot: data.learnerActivitySnapshot }),
  };
}
