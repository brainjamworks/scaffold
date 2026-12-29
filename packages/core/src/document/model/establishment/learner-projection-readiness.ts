import type { JSONContent } from "@tiptap/core";

import {
  CourseDocumentAttrsSchema,
  CourseModeSchema,
  type CourseMode,
} from "@/schemas/course-document";

import type {
  CheckLearnerProjectionReadinessInput,
  DocumentCapabilityLookups,
  KnownLearnerProjectionDestination,
  LearnerProjectionDestination,
} from "./document-capability-lookups";
import type {
  DocumentEstablishmentIssue,
  LearnerProjectionReadinessResult,
  UnavailableContentRef,
} from "./document-establishment";
import { canonicalizeAuthoringDocument } from "./canonicalize-authoring-document";
import {
  readCapabilityEnvelope,
  validateBlockAttrs,
  validateCapabilityAttrs,
} from "./establish-authoring-document";

export function checkLearnerProjectionReadiness(
  input: CheckLearnerProjectionReadinessInput,
): LearnerProjectionReadinessResult {
  assertValidDestination(input.destination);

  const canonicalized = canonicalizeAuthoringDocument(input);
  if (canonicalized.status === "invalid" || canonicalized.status === "unsupported-core-format") {
    return canonicalized;
  }
  if (input.destination === undefined) {
    if (canonicalized.unavailableContent.length > 0) {
      return {
        status: "unavailable-content",
        unavailableContent: canonicalized.unavailableContent,
      };
    }
    return { status: "supported", canonicalDocument: canonicalized.canonicalDocument };
  }

  if (input.destination.status === "unknown") {
    if (canonicalized.unavailableContent.length > 0) {
      return {
        status: "unavailable-content",
        unavailableContent: canonicalized.unavailableContent,
      };
    }
    return {
      status: "unknown-destination",
      destinationId: input.destination.destinationId?.trim() ?? null,
    };
  }

  const courseAttrs = CourseDocumentAttrsSchema.parse(
    canonicalized.canonicalDocument.content?.[0]?.attrs,
  );

  return checkCanonicalDocumentAgainstDestination({
    canonicalDocument: canonicalized.canonicalDocument,
    mode: courseAttrs.mode,
    sourceCapabilities: input.capabilities,
    destinationCapabilities: input.destination.capabilities,
    authoringUnavailableContent: canonicalized.unavailableContent,
  });
}

function checkCanonicalDocumentAgainstDestination({
  canonicalDocument,
  mode,
  sourceCapabilities,
  destinationCapabilities,
  authoringUnavailableContent,
}: {
  readonly canonicalDocument: JSONContent;
  readonly mode: CourseMode;
  readonly sourceCapabilities: DocumentCapabilityLookups;
  readonly destinationCapabilities: KnownLearnerProjectionDestination["capabilities"];
  readonly authoringUnavailableContent: readonly UnavailableContentRef[];
}): LearnerProjectionReadinessResult {
  const authoringUnavailableByPath = new Map(
    authoringUnavailableContent.map((ref) => [pathKey(ref.path), ref]),
  );
  const unavailableContent: UnavailableContentRef[] = [];
  const issues: DocumentEstablishmentIssue[] = [];
  const stack: Array<{
    readonly node: JSONContent;
    readonly path: readonly (string | number)[];
  }> = [{ node: canonicalDocument, path: [] }];

  for (let current = stack.pop(); current !== undefined; current = stack.pop()) {
    const { node, path } = current;
    const authoringUnavailable = authoringUnavailableByPath.get(pathKey(path));
    if (authoringUnavailable) {
      unavailableContent.push(authoringUnavailable);
      continue;
    }

    const nodeType = node.type;
    if (typeof nodeType !== "string") {
      throw new Error("Canonicalized document node is missing its type.");
    }

    const envelopeNode = {
      type: nodeType,
      ...(node.attrs ? { attrs: node.attrs as Record<string, unknown> } : {}),
    };

    if (nodeType === "surface" || nodeType === "layout") {
      const envelope = readCapabilityEnvelope(envelopeNode, nodeType, path);
      if (!envelope.ok) {
        throw new Error(
          `Canonicalized ${nodeType} at [${path.join(", ")}] lost its capability envelope.`,
        );
      }

      if (nodeType === "surface") {
        const destinationSurface = destinationCapabilities.surfaces.get(envelope.capabilityId);
        const modeSupported =
          destinationSurface !== undefined && supportsSurfaceMode(destinationSurface, mode);
        if (!modeSupported) {
          unavailableContent.push({
            kind: "surface",
            capabilityId: envelope.capabilityId,
            stableId: envelope.id,
            path,
          });
        } else {
          const semanticIssue = validateCapabilityAttrs(
            envelopeNode,
            destinationSurface,
            "surface",
            path,
          );
          if (semanticIssue) issues.push(semanticIssue);
        }
      } else {
        const destinationLayout = destinationCapabilities.layouts.getById(envelope.capabilityId);
        if (destinationLayout === undefined) {
          unavailableContent.push({
            kind: "layout",
            capabilityId: envelope.capabilityId,
            stableId: envelope.id,
            path,
          });
        } else {
          const semanticIssue = validateCapabilityAttrs(
            envelopeNode,
            destinationLayout,
            "layout",
            path,
          );
          if (semanticIssue) issues.push(semanticIssue);
        }
      }

      pushChildren(stack, node, path);
      continue;
    }

    if (sourceCapabilities.blocks.getByNodeType(nodeType) !== undefined) {
      const envelope = readCapabilityEnvelope(envelopeNode, "block", path);
      if (!envelope.ok) {
        throw new Error(
          `Canonicalized block "${nodeType}" at [${path.join(", ")}] lost its capability envelope.`,
        );
      }

      const destinationBlock = destinationCapabilities.blocks.getByNodeType(envelope.capabilityId);
      if (destinationBlock === undefined) {
        unavailableContent.push({
          kind: "block",
          capabilityId: envelope.capabilityId,
          stableId: envelope.id,
          path,
        });
      } else {
        const semanticIssue = validateBlockAttrs(envelopeNode, destinationBlock, path);
        if (semanticIssue) issues.push(semanticIssue);
      }
    }

    pushChildren(stack, node, path);
  }

  if (unavailableContent.length > 0) {
    return {
      status: "unavailable-content",
      unavailableContent,
    };
  }
  if (issues.length > 0) {
    return {
      status: "invalid",
      issues,
    };
  }
  return { status: "supported", canonicalDocument };
}

function supportsSurfaceMode(definition: unknown, mode: CourseMode): boolean {
  if (!definition || typeof definition !== "object" || Array.isArray(definition)) {
    throw new Error("Registered surface capability must be an object.");
  }
  const modes = "modes" in definition ? definition.modes : undefined;
  if (modes === undefined) return true;
  if (!Array.isArray(modes)) {
    throw new Error("Registered surface capability has invalid modes.");
  }
  for (const declaredMode of modes) {
    if (!CourseModeSchema.safeParse(declaredMode).success) {
      throw new Error("Registered surface capability has invalid modes.");
    }
  }
  return modes.includes(mode);
}

function pushChildren(
  stack: Array<{ readonly node: JSONContent; readonly path: readonly (string | number)[] }>,
  node: JSONContent,
  path: readonly (string | number)[],
): void {
  const children = node.content;
  if (!Array.isArray(children)) return;
  for (let index = children.length - 1; index >= 0; index -= 1) {
    const child = children[index];
    if (child) {
      stack.push({ node: child, path: [...path, "content", index] });
    }
  }
}

function pathKey(path: readonly (string | number)[]): string {
  return JSON.stringify(path);
}

function assertValidDestination(destination: LearnerProjectionDestination | undefined): void {
  if (destination === undefined) return;
  if (!destination || typeof destination !== "object" || Array.isArray(destination)) {
    throw new Error("Learner projection destination must be an object when supplied.");
  }
  if (
    destination.destinationId !== undefined &&
    (typeof destination.destinationId !== "string" || destination.destinationId.trim().length === 0)
  ) {
    throw new Error("Learner projection destinationId must be a non-empty string when supplied.");
  }
  if (destination.status === "unknown") return;
  if (destination.status !== "known") {
    throw new Error(
      `Learner projection destination has unsupported status "${String((destination as { status?: unknown }).status)}".`,
    );
  }
  if (
    !destination.capabilities ||
    typeof destination.capabilities !== "object" ||
    typeof destination.capabilities.blocks?.getByNodeType !== "function" ||
    typeof destination.capabilities.layouts?.getById !== "function" ||
    typeof destination.capabilities.layouts?.getForNode !== "function" ||
    typeof destination.capabilities.surfaces?.get !== "function"
  ) {
    throw new Error(
      "Known learner projection destination must provide block, layout, and surface capability lookups.",
    );
  }
}
