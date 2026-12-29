import { useEffect, useMemo, useRef, useState } from "react";

import type { ScaffoldApplication } from "@/composition/application/create-scaffold-application";
import { createCourseDocumentAuthoringEnvironment } from "@/composition/authoring/create-authoring-composition";
import { prepareScaffoldArtifactForAuthoring } from "@/document/authoring/prepare-scaffold-artifact-for-authoring";
import { createShellLayoutStore } from "@/editor/shell/layout/shell-layout-store";
import { ShellLayoutProvider } from "@/editor/shell/layout/ShellLayoutProvider";
import { AppThemeProvider } from "@/theme/app/AppThemeProvider";
import { useAuthoringColorMode } from "@/theme/state/authoring-color-mode";
import { AppNotificationsProvider } from "@/ui/components/app/AppNotifications/AppNotifications";
import { AppShellState } from "@/ui/components/app/AppShellState/AppShellState";
import { OverlayBoundary } from "@/ui/overlays/OverlayBoundary";
import { cn } from "@/lib/cn";

import { AuthoringSession } from "./AuthoringSession";
import type {
  ScaffoldAuthoringAppProps,
  ScaffoldAuthoringAppEntryProps,
  ScaffoldAuthoringAppSessionContentProps,
} from "./scaffold-authoring-app-props";
import "./ScaffoldAuthoringApp.css";

export type {
  ScaffoldLearnerPreviewContent,
  PrepareScaffoldLearnerPreviewArgs,
  ScaffoldPreviewServicesFactory,
  ScaffoldAuthoringAppProps,
  ScaffoldAuthoringAppEntryProps,
  ScaffoldAuthoringAppSessionContentProps,
} from "./scaffold-authoring-app-props";

export function ScaffoldAuthoringApp(props: ScaffoldAuthoringAppProps) {
  return <ScaffoldAuthoringAppSession {...props} initialSavedArtifactRevision={null} />;
}

export function ScaffoldAuthoringAppForEntry(props: ScaffoldAuthoringAppEntryProps) {
  return <ScaffoldAuthoringAppSession {...props} />;
}

export function createScaffoldAuthoringAppEnvironment(application: ScaffoldApplication) {
  return createCourseDocumentAuthoringEnvironment({
    composition: application.authoring,
  });
}

function ScaffoldAuthoringAppSession(props: ScaffoldAuthoringAppEntryProps) {
  const { mode: applicationColorMode, toggleMode: toggleApplicationColorMode } =
    useAuthoringColorMode();
  const [applicationElement, setApplicationElement] = useState<HTMLDivElement | null>(null);

  return (
    <AppThemeProvider appearance={applicationColorMode}>
      <div ref={setApplicationElement} className={cn("sc-scaffold-authoring-app", props.className)}>
        <AppNotificationsProvider appearance={applicationColorMode}>
          <ScaffoldAuthoringAppSessionContent
            {...props}
            applicationColorMode={applicationColorMode}
            applicationElement={applicationElement}
            toggleApplicationColorMode={toggleApplicationColorMode}
          />
        </AppNotificationsProvider>
      </div>
    </AppThemeProvider>
  );
}

function ScaffoldAuthoringAppSessionContent(props: ScaffoldAuthoringAppSessionContentProps) {
  const { agentOpen = false, onAgentOpenChange } = props;
  const [store] = useState(() => createShellLayoutStore({ rightDock: agentOpen ? "agent" : null }));
  const agentOpenRef = useRef(agentOpen);

  useEffect(() => {
    agentOpenRef.current = agentOpen;
    if (!onAgentOpenChange) return;
    const wanted = agentOpen ? "agent" : null;
    if (store.getState().rightDock !== wanted) {
      store.getState().setRightDock(wanted);
    }
  }, [store, agentOpen, onAgentOpenChange]);
  useEffect(() => {
    if (!onAgentOpenChange) return;
    return store.subscribe((state) => {
      const open = state.rightDock === "agent";
      if (open !== agentOpenRef.current) {
        onAgentOpenChange(open);
      }
    });
  }, [store, onAgentOpenChange]);
  return (
    <ShellLayoutProvider store={store}>
      <ScaffoldAuthoringAppSessionLayout {...props} />
    </ShellLayoutProvider>
  );
}

function ScaffoldAuthoringAppSessionLayout(props: ScaffoldAuthoringAppSessionContentProps) {
  const { application, applicationElement, artifact } = props;
  const authoringEnvironment = useMemo(
    () => createScaffoldAuthoringAppEnvironment(application),
    [application],
  );
  const preparedArtifact = useMemo(
    () => prepareScaffoldArtifactForAuthoring(artifact, authoringEnvironment),
    [artifact, authoringEnvironment],
  );
  if (preparedArtifact.status === "supported" || preparedArtifact.status === "unavailable") {
    return (
      <AuthoringSession
        {...props}
        activeAuthoringMount={preparedArtifact.authoringMount}
        authoringEnvironment={authoringEnvironment}
        readyArtifact={preparedArtifact.artifact}
      />
    );
  }

  const unavailable =
    preparedArtifact.status === "unsupported-core-format"
      ? {
          title: "This document couldn’t be opened",
          description: "This document uses a Scaffold format this editor does not support.",
        }
      : {
          title: "This document couldn’t be opened",
          description:
            preparedArtifact.status === "invalid"
              ? "The saved course structure is invalid."
              : "This document does not contain Scaffold content.",
        };

  return (
    <OverlayBoundary container={applicationElement} kind="viewport">
      <ScaffoldAuthoringUnavailable {...unavailable} />
    </OverlayBoundary>
  );
}

function ScaffoldAuthoringUnavailable({
  description,
  title,
}: {
  description: string;
  title: string;
}) {
  return (
    <AppShellState
      description={description}
      kind="error"
      testId="scaffold-authoring-unavailable"
      title={title}
    />
  );
}
