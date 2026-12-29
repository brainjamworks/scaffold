import type { Ref } from "react";
import type { JSONContent } from "@tiptap/core";
import type { AssessmentGroupContract, AssessmentTargetContract } from "@scaffold/contracts";
import type { ScaffoldApplication } from "@/composition/application/create-scaffold-application";
import type { EditorShellScrollModel } from "@/editor/shell/chrome/EditorShell";
import type { ScaffoldAuthoringArtifact, ScaffoldAuthoringHostServices } from "@/host/contracts";
import type { ScaffoldColorMode } from "@/theme/state/color-mode";
import type { AuthorPreviewHostServices } from "./author-preview-preparation";
import type {
  ScaffoldAuthoringHostActionSlots,
  ScaffoldAuthoringHostActionsContext,
} from "./AuthoringHeaderActions";
import type { ArtifactRevision } from "@/host/ports";

export interface ScaffoldLearnerPreviewContent {
  assessmentGroups: AssessmentGroupContract[];
  assessmentTargets: AssessmentTargetContract[];
  learnerContent: JSONContent;
}

export interface PrepareScaffoldLearnerPreviewArgs {
  artifactId: string | null;
  authorContent: JSONContent;
  title: string;
}

type ScaffoldPreviewHostServices = AuthorPreviewHostServices;

export type ScaffoldPreviewServicesFactory = (
  content: ScaffoldLearnerPreviewContent,
) => ScaffoldPreviewHostServices | Promise<ScaffoldPreviewHostServices>;

export interface ScaffoldAuthoringAppProps {
  application: ScaffoldApplication;
  artifact: ScaffoldAuthoringArtifact;
  services: ScaffoldAuthoringHostServices;
  /**
   * Host-owned utility and publication-adjacent actions. Publication state and
   * commands intentionally remain private to the Core app shell.
   */
  hostHeaderActions?: (
    context: ScaffoldAuthoringHostActionsContext,
  ) => ScaffoldAuthoringHostActionSlots;
  agentOpen?: boolean;
  onAgentOpenChange?: (open: boolean) => void;
  onAgentClose?: () => void;
  enablePreview?: boolean;
  onPreviewChange?: (preview: boolean) => void;
  onPreviewContentChange?: (content: ScaffoldLearnerPreviewContent | null) => void;
  createPreviewServices?: ScaffoldPreviewServicesFactory;
  /**
   * `page` for window/document scrolling, `contained` when this authoring app
   * owns an internal scrollport below its header.
   */
  scrollModel?: EditorShellScrollModel;
  className?: string;
  mainClassName?: string;
  workspaceClassName?: string;
}

export interface ScaffoldAuthoringAppEntryProps extends ScaffoldAuthoringAppProps {
  readonly initialSavedArtifactRevision: ArtifactRevision | null;
  readonly titleInputRef?: Ref<HTMLInputElement> | undefined;
}

export interface ScaffoldAuthoringAppSessionContentProps extends ScaffoldAuthoringAppEntryProps {
  readonly applicationColorMode: ScaffoldColorMode;
  readonly applicationElement: HTMLDivElement | null;
  readonly toggleApplicationColorMode: () => void;
}
