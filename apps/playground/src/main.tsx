import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { INTERACTIONS_FIXTURE_ARTIFACT_ID } from "@scaffold/core/format";

import { ACTIVITY_FIXTURE_ARTIFACT_ID } from "./activityFixture";
import { PlaygroundApp } from "./PlaygroundApp";
import { PlaygroundResetButton } from "./PlaygroundResetButton";
import { LOCAL_ARTIFACT_ID } from "./ports/local-artifact-id";
import "./styles.css";
import "katex/dist/katex.min.css";

const root = document.getElementById("root");
if (!root) throw new Error("#root not found");

const fixture = new URLSearchParams(window.location.search).get("fixture");
const artifactId =
  fixture === "interactions"
    ? INTERACTIONS_FIXTURE_ARTIFACT_ID
    : fixture === "activity"
      ? ACTIVITY_FIXTURE_ARTIFACT_ID
      : LOCAL_ARTIFACT_ID;

createRoot(root).render(
  <StrictMode>
    <PlaygroundApp
      artifactId={artifactId}
      headerExtras={<PlaygroundResetButton artifactId={artifactId} />}
    />
  </StrictMode>,
);
