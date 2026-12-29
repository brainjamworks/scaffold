import { isEmbeddedId } from "@scaffold/contracts";
import type { JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

import { projectCourseStructure } from "@/document/model/course-structure";
import {
  layerContextDiagnosticPath,
  layerNodePathToJsonPath,
  validateLayerContext,
  validateLayerIdentities,
  type LayerContextDiagnostic,
  type LayerIdentityDiagnostic,
  type LayerNodePath,
} from "@/document/model/layers/layer-validation";
import { CourseDocumentAttrsSchema } from "@/schemas/course-document";

import { inspectBoundedJson } from "./document-bounds";
import type { EstablishAuthoringDocumentInput } from "./document-capability-lookups";
import type {
  AuthoringDocumentEstablishmentResult,
  DocumentEstablishmentIssue,
  UnavailableCapabilityKind,
  UnavailableContentRef,
} from "./document-establishment";
import { establishDocumentFormat } from "./document-format";
import {
  assertMountedNodeIdentitySchema,
  assertParsedMountedNodeIdentity,
} from "./mounted-node-identity";

const COMPATIBILITY_KINDS = Object.freeze({
  unavailable_block: "block",
  unavailable_layout: "layout",
  unavailable_surface: "surface",
} as const);

type NodeRoot = Record<string, unknown> & { type: string };
type NodeVisit = {
  readonly node: unknown;
  readonly siblings: unknown[] | null;
  readonly index: number;
  readonly path: readonly (string | number)[];
};

interface ClassifiedUnavailable {
  readonly replacement: JSONContent;
  readonly reference: UnavailableContentRef;
}

export function establishAuthoringDocument({
  canonicalDocument,
  capabilities,
  authoringSchema,
}: EstablishAuthoringDocumentInput): AuthoringDocumentEstablishmentResult {
  const inspection = inspectBoundedJson(canonicalDocument);
  if (!inspection.ok) return { status: "invalid", issues: [inspection.issue] };

  const formatResult = establishDocumentFormat(inspection.ownedValue);
  if (formatResult.status === "invalid" || formatResult.status === "unsupported-core-format") {
    return formatResult;
  }

  const migratedInspection = inspectBoundedJson(formatResult.canonicalDocument);
  if (!migratedInspection.ok) return { status: "invalid", issues: [migratedInspection.issue] };

  const migratedCanonicalDocument = migratedInspection.ownedValue;
  const courseAttrs = CourseDocumentAttrsSchema.safeParse(
    migratedCanonicalDocument.content?.[0]?.attrs,
  );
  if (!courseAttrs.success) {
    return {
      status: "invalid",
      issues: [
        issue(
          "invalid_course_document_attrs",
          "Scaffold content has invalid courseDocument attrs.",
          ["content", 0, "attrs"],
        ),
      ],
    };
  }

  assertMountedNodeIdentitySchema(authoringSchema);

  if (!projectCourseStructure(migratedCanonicalDocument)) {
    return {
      status: "invalid",
      issues: [
        issue("invalid_course_structure", "Scaffold content has invalid Course Structure.", [
          "content",
          0,
          "content",
        ]),
      ],
    };
  }

  let workingDocument = migratedCanonicalDocument;
  const unavailableContent: UnavailableContentRef[] = [];
  const issues: DocumentEstablishmentIssue[] = [];
  const stack: NodeVisit[] = [{ node: workingDocument, siblings: null, index: 0, path: [] }];

  for (
    let current = stack.pop();
    current !== undefined && issues.length === 0;
    current = stack.pop()
  ) {
    const { node, path } = current;
    if (!isNode(node)) {
      issues.push(
        issue("invalid_document_node", "Document content contains a malformed node.", path),
      );
      break;
    }

    const attrs: unknown = node["attrs"];
    const envelopeNode = { type: node.type, ...(isRecord(attrs) ? { attrs } : {}) };

    if (Object.hasOwn(COMPATIBILITY_KINDS, node.type)) {
      issues.push(
        issue(
          "canonical_compatibility_node",
          "Canonical content must not contain authoring compatibility nodes.",
          path,
        ),
      );
      break;
    }

    const blockDefinition = capabilities.blocks.getByNodeType(node.type);
    if (blockDefinition !== undefined) {
      assertCapabilityNodeMounted(
        authoringSchema.nodes[node.type] !== undefined,
        "Block",
        node.type,
      );
      const semanticIssue = validateBlockAttrs(envelopeNode, blockDefinition, path);
      if (semanticIssue) issues.push(semanticIssue);
      else pushChildren(stack, node, path);
      continue;
    }

    if (node.type === "layout" || node.type === "surface") {
      const kind = node.type;
      const envelope = readCapabilityEnvelope(envelopeNode, kind, path);
      if (!envelope.ok) {
        issues.push(envelope.issue);
        continue;
      }
      const definition =
        kind === "layout"
          ? capabilities.layouts.getById(envelope.capabilityId)
          : capabilities.surfaces.get(envelope.capabilityId);
      if (definition === undefined) {
        const classified = classifyUnavailable(node, kind, envelope, path);
        if (current.siblings) current.siblings[current.index] = classified.replacement;
        else if (path.length === 0) workingDocument = classified.replacement;
        unavailableContent.push(classified.reference);
        continue;
      }

      assertCapabilityNodeMounted(
        authoringSchema.nodes[kind] !== undefined,
        capitalize(kind),
        envelope.capabilityId,
      );
      const semanticIssue = validateCapabilityAttrs(envelopeNode, definition, kind, path);
      if (semanticIssue) issues.push(semanticIssue);
      else pushChildren(stack, node, path);
      continue;
    }

    if (authoringSchema.nodes[node.type]) {
      pushChildren(stack, node, path);
      continue;
    }

    const envelope = readCapabilityEnvelope(envelopeNode, "block", path);
    if (!envelope.ok) {
      issues.push(envelope.issue);
      continue;
    }
    const classified = classifyUnavailable(node, "block", envelope, path);
    if (current.siblings) current.siblings[current.index] = classified.replacement;
    else if (path.length === 0) workingDocument = classified.replacement;
    unavailableContent.push(classified.reference);
  }

  if (issues.length > 0) return { status: "invalid", issues };

  let parsed: ProseMirrorNode;
  try {
    parsed = authoringSchema.nodeFromJSON(workingDocument);
    parsed.check();
  } catch (error) {
    return {
      status: "invalid",
      issues: [
        issue(
          "invalid_authoring_schema",
          error instanceof Error
            ? error.message
            : "Projected document does not match the authoring schema.",
          [],
        ),
      ],
    };
  }

  const layerIdentityIssues = validateLayerIdentities(parsed).map(layerIdentityIssue);
  if (layerIdentityIssues.length > 0) return { status: "invalid", issues: layerIdentityIssues };

  const identityIssues = assertParsedMountedNodeIdentity(parsed);
  if (identityIssues.length > 0) return { status: "invalid", issues: identityIssues };

  const layerContextIssues = validateLayerContext({
    document: parsed,
    blockDefinitions: capabilities.blocks,
    layoutDefinitions: capabilities.layouts,
  }).map(layerContextIssue);
  if (layerContextIssues.length > 0) return { status: "invalid", issues: layerContextIssues };

  return unavailableContent.length === 0
    ? {
        status: "supported",
        workingDocument,
        format: formatResult.format,
        unavailableContent: [],
      }
    : {
        status: "unavailable",
        workingDocument,
        format: formatResult.format,
        unavailableContent,
      };
}

function layerIdentityIssue(diagnostic: LayerIdentityDiagnostic): DocumentEstablishmentIssue {
  switch (diagnostic.reason) {
    case "node-id-missing":
      return {
        kind: "layer-identity",
        code: diagnostic.reason,
        message: `${diagnostic.nodeType} at ${formatLayerPath(diagnostic.path)} is missing its stable identity.`,
        path: [...layerNodePathToJsonPath(diagnostic.path), "attrs", "id"],
        diagnostic,
      };
    case "node-id-invalid":
      return {
        kind: "layer-identity",
        code: diagnostic.reason,
        message: `${diagnostic.nodeType} at ${formatLayerPath(diagnostic.path)} has invalid stable identity ${JSON.stringify(diagnostic.actualValue)}.`,
        path: [...layerNodePathToJsonPath(diagnostic.path), "attrs", "id"],
        diagnostic,
      };
    case "node-id-duplicated":
      return {
        kind: "layer-identity",
        code: diagnostic.reason,
        message: `Stable identity "${diagnostic.id}" is shared by ${diagnostic.firstNodeType} at ${formatLayerPath(diagnostic.firstPath)} and ${diagnostic.duplicateNodeType} at ${formatLayerPath(diagnostic.duplicatePath)}.`,
        path: [...layerNodePathToJsonPath(diagnostic.duplicatePath), "attrs", "id"],
        diagnostic,
      };
  }
}

function layerContextIssue(diagnostic: LayerContextDiagnostic): DocumentEstablishmentIssue {
  const path = layerContextDiagnosticPath(diagnostic);
  const details = {
    kind: "layer-context" as const,
    message: `Layer structure at ${formatLayerPath(path)} violates ${diagnostic.reason}.`,
    path: layerNodePathToJsonPath(path),
  };
  switch (diagnostic.reason) {
    case "layer-parent-missing":
      return { ...details, code: diagnostic.reason, diagnostic };
    case "layer-parent-not-composition-slot":
      return { ...details, code: diagnostic.reason, diagnostic };
    case "layout-definition-unavailable":
      return { ...details, code: diagnostic.reason, diagnostic };
    case "section-structure-invalid":
      return { ...details, code: diagnostic.reason, diagnostic };
    case "section-direct-composition-invalid":
      return { ...details, code: diagnostic.reason, diagnostic };
    case "section-slot-child-missing":
      return { ...details, code: diagnostic.reason, diagnostic };
    case "section-slot-child-wrong-type":
      return { ...details, code: diagnostic.reason, diagnostic };
    case "section-slot-child-nested":
      return { ...details, code: diagnostic.reason, diagnostic };
    case "section-slot-child-duplicated":
      return { ...details, code: diagnostic.reason, diagnostic };
    case "composition-slot-requires-layer":
      return { ...details, code: diagnostic.reason, diagnostic };
    case "composition-slot-child-not-layer":
      return { ...details, code: diagnostic.reason, diagnostic };
    case "layer-content-incompatible":
      return { ...details, code: diagnostic.reason, diagnostic };
  }
}

function formatLayerPath(path: LayerNodePath): string {
  return `[${path.join(", ")}]`;
}

function classifyUnavailable(
  node: NodeRoot,
  kind: UnavailableCapabilityKind,
  envelope: { readonly id: string; readonly capabilityId: string },
  path: readonly (string | number)[],
): ClassifiedUnavailable {
  return {
    replacement: {
      type: `unavailable_${kind}`,
      attrs: {
        id: envelope.id,
        capabilityId: envelope.capabilityId,
        original: node,
      },
    },
    reference: {
      kind,
      capabilityId: envelope.capabilityId,
      stableId: envelope.id,
      path,
    },
  };
}

export function readCapabilityEnvelope(
  node: Readonly<{ type: string; attrs?: Record<string, unknown> }>,
  kind: UnavailableCapabilityKind,
  path: readonly (string | number)[],
):
  | { readonly ok: true; readonly id: string; readonly capabilityId: string }
  | { readonly ok: false; readonly issue: DocumentEstablishmentIssue } {
  const id = node.attrs?.["id"];
  if (!isEmbeddedId(id)) {
    return {
      ok: false,
      issue: issue(
        id === null || id === undefined ? "missing_embedded_node_id" : "invalid_embedded_node_id",
        `Unavailable ${kind} root requires a valid attrs.id.`,
        [...path, "attrs", "id"],
      ),
    };
  }

  const capabilityId = kind === "block" ? node.type : node.attrs?.["variant"];
  if (typeof capabilityId !== "string" || capabilityId.trim().length === 0) {
    return {
      ok: false,
      issue: issue(
        "invalid_capability_identity",
        `${capitalize(kind)} root requires a non-blank capability identity.`,
        kind === "block" ? [...path, "type"] : [...path, "attrs", "variant"],
      ),
    };
  }

  return { ok: true, id, capabilityId };
}

export function validateBlockAttrs(
  node: Readonly<{ type: string; attrs?: Record<string, unknown> }>,
  definition: unknown,
  path: readonly (string | number)[],
): DocumentEstablishmentIssue | null {
  if (!isRecord(definition)) {
    throw new Error("Registered block capability must be an object.");
  }
  const schemas = definition["attrSchemas"];
  if (schemas === undefined) return null;
  if (!isRecord(schemas)) {
    throw new Error("Registered block capability has invalid attribute validators.");
  }
  for (const attr of ["data", "settings", "options"] as const) {
    const validator = schemas[attr];
    if (validator !== undefined && !parseCapabilityValue(validator, node.attrs?.[attr])) {
      return issue("invalid_capability_attrs", `Block "${node.type}" has invalid ${attr}.`, [
        ...path,
        "attrs",
        attr,
      ]);
    }
  }
  return null;
}

export function validateCapabilityAttrs(
  node: Readonly<{ type: string; attrs?: Record<string, unknown> }>,
  definition: unknown,
  kind: "layout" | "surface",
  path: readonly (string | number)[],
): DocumentEstablishmentIssue | null {
  if (!isRecord(definition)) {
    throw new Error("Registered capability must be an object.");
  }
  const configuration = definition["configuration"];
  if (configuration !== undefined && !isCapabilityConfiguration(configuration)) {
    throw new Error("Registered capability has an invalid configuration validator.");
  }
  if (
    configuration !== undefined &&
    !parseCapabilityValue(configuration.schema, node.attrs?.[configuration.attr])
  ) {
    return issue("invalid_capability_attrs", `${capitalize(kind)} has invalid configuration.`, [
      ...path,
      "attrs",
      configuration.attr,
    ]);
  }
  if (kind === "surface") {
    const settingsSchema = definition["settingsSchema"];
    if (
      settingsSchema !== undefined &&
      !parseCapabilityValue(settingsSchema, node.attrs?.["settings"] ?? {})
    ) {
      return issue("invalid_capability_attrs", "Surface has invalid settings.", [
        ...path,
        "attrs",
        "settings",
      ]);
    }
  }
  return null;
}

function parseCapabilityValue(schema: unknown, value: unknown): boolean {
  if (!isRecord(schema) || typeof schema["safeParse"] !== "function") {
    throw new Error("Registered capability has an invalid schema validator.");
  }
  const result: unknown = schema["safeParse"](value);
  if (!isRecord(result) || typeof result["success"] !== "boolean") {
    throw new Error("Registered capability schema validator returned an invalid result.");
  }
  return result["success"];
}

function isCapabilityConfiguration(value: unknown): value is {
  readonly attr: string;
  readonly schema: unknown;
} {
  return (
    isRecord(value) &&
    typeof value["attr"] === "string" &&
    value["attr"].trim().length > 0 &&
    "schema" in value
  );
}

function pushChildren(
  stack: NodeVisit[],
  node: NodeRoot,
  path: readonly (string | number)[],
): void {
  const children = node["content"];
  if (children === undefined) return;
  if (!Array.isArray(children)) {
    stack.push({ node: children, siblings: null, index: 0, path: [...path, "content"] });
    return;
  }
  for (let index = children.length - 1; index >= 0; index -= 1) {
    stack.push({
      node: children[index],
      siblings: children,
      index,
      path: [...path, "content", index],
    });
  }
}

function isNode(value: unknown): value is NodeRoot {
  return isRecord(value) && typeof value["type"] === "string";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertCapabilityNodeMounted(mounted: boolean, kind: string, identity: string): void {
  if (!mounted)
    throw new Error(
      `${kind} capability "${identity}" is registered but absent from the authoring schema.`,
    );
}

function issue(
  code: string,
  message: string,
  path: readonly (string | number)[],
): DocumentEstablishmentIssue {
  return { code, message, path };
}

function capitalize(value: string): string {
  return `${value[0]?.toUpperCase() ?? ""}${value.slice(1)}`;
}
