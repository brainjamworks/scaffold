import { MoodleLearnerApp } from "./MoodleLearnerApp";
import { MoodleLoadHost } from "./MoodleLoadHost";
import type { MoodleApplicationConfig } from "./types";

export function MoodleLearnerRoot({
  config,
}: {
  readonly config: Extract<MoodleApplicationConfig, { surface: "learner" }>;
}) {
  return (
    <MoodleLoadHost config={config}>
      {(payload) =>
        payload.learnerPublication ? (
          <MoodleLearnerApp
            artifact={payload.artifactAccess.artifact}
            uiLocale={config.uiLocale}
            cmid={config.cmid}
            publication={payload.learnerPublication}
            wwwroot={config.wwwroot}
            {...(payload.assessmentSnapshot === undefined
              ? {}
              : { assessmentSnapshot: payload.assessmentSnapshot })}
            {...(payload.learnerActivitySnapshot === undefined
              ? {}
              : { learnerActivitySnapshot: payload.learnerActivitySnapshot })}
          />
        ) : (
          <div className="sc-moodle-root sc-moodle-error" role="alert">
            <strong>Scaffold document could not be loaded.</strong>
            <span>Learner publication is unavailable.</span>
          </div>
        )
      }
    </MoodleLoadHost>
  );
}
