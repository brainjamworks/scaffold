import type { JSONContent } from "@tiptap/core";

import {
  getCourseDocumentAuthoringEnvironmentState,
  type CourseDocumentAuthoringEnvironment,
} from "@/composition/authoring/create-authoring-composition";
import {
  establishAuthoringDocument,
  type AuthoringDocumentEstablishmentResult,
  type EstablishedDocumentFormat,
  type UnavailableContentRef,
} from "@/document/model/establishment";

const courseDocumentAuthoringMountBrand: unique symbol = Symbol("CourseDocumentAuthoringMount");

export interface CourseDocumentAuthoringMount {
  readonly [courseDocumentAuthoringMountBrand]: true;
}

export interface CourseDocumentAuthoringMountState {
  readonly environment: CourseDocumentAuthoringEnvironment;
  readonly unavailableContent: readonly UnavailableContentRef[];
  readonly workingDocument: JSONContent;
}

const mountStates = new WeakMap<CourseDocumentAuthoringMount, CourseDocumentAuthoringMountState>();

function createCourseDocumentAuthoringMount(
  state: CourseDocumentAuthoringMountState,
): CourseDocumentAuthoringMount {
  const mount: CourseDocumentAuthoringMount = Object.freeze<CourseDocumentAuthoringMount>({
    [courseDocumentAuthoringMountBrand]: true,
  });
  mountStates.set(mount, Object.freeze({ ...state }));
  return mount;
}

export type PreparedCourseDocumentAuthoringMount =
  | {
      readonly status: "supported" | "unavailable";
      readonly mount: CourseDocumentAuthoringMount;
      readonly format: EstablishedDocumentFormat;
      readonly unavailableContent: readonly UnavailableContentRef[];
    }
  | Extract<
      AuthoringDocumentEstablishmentResult,
      { readonly status: "invalid" | "unsupported-core-format" }
    >;

export function prepareCourseDocumentAuthoringMount(
  canonicalDocument: unknown,
  environment: CourseDocumentAuthoringEnvironment,
): PreparedCourseDocumentAuthoringMount {
  const environmentState = getCourseDocumentAuthoringEnvironmentState(environment);
  const establishment = establishAuthoringDocument({
    canonicalDocument,
    capabilities: environmentState.capabilities,
    authoringSchema: environmentState.schema,
  });
  if (establishment.status === "invalid" || establishment.status === "unsupported-core-format") {
    return establishment;
  }
  return {
    status: establishment.status,
    mount: createCourseDocumentAuthoringMount({
      environment,
      unavailableContent: establishment.unavailableContent,
      workingDocument: establishment.workingDocument,
    }),
    format: establishment.format,
    unavailableContent: establishment.unavailableContent,
  };
}

export function getCourseDocumentAuthoringMountState(
  mount: CourseDocumentAuthoringMount,
): CourseDocumentAuthoringMountState {
  const state = mountStates.get(mount);
  if (!state) throw new Error("Course Document authoring mount was not prepared by Core.");
  return state;
}
