import { isEmbeddedId } from "@scaffold/contracts";
import type { JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode, Schema } from "@tiptap/pm/model";
import { Result, type Result as ResultType } from "better-result";
import { getCourseDocumentDefaultsForMode } from "@/document/model/course-document-defaults";
import {
  establishAuthoringDocument,
  type DocumentCapabilityLookups,
} from "@/document/model/establishment";
import { assertParsedMountedNodeIdentity } from "@/document/model/establishment/mounted-node-identity";
import { readUnavailableContentCompatibilityRoot } from "@/document/model/establishment/unavailable-content-compatibility-root";
import { createEmbeddedNodeId } from "@/document/model/identity/stable-ids";
import { validateLayerContext } from "@/document/model/layers/layer-validation";
import { LAYER_NODE_TYPE, SURFACE_NODE_TYPE } from "@/document/model/nodes/structural-node-types";
import { getBlockAttrSchema } from "@/editor/blocks/block-definition";
import {
  isSurfaceAssessmentQuestionNodeType,
  validateAssessmentAuthoredReferences,
} from "@/editor/blocks/assessment/shared/publication/assessment-target";
import { PAGE_ACTIVITY_SURFACE_VARIANT } from "@/editor/surfaces/model/templates/page-activity";
import {
  CourseDocumentAttrsSchema,
  SCAFFOLD_DOCUMENT_FORMAT_VERSION,
} from "@/schemas/course-document";
import type { CopyActivitySource, CopyActivityDiagnostic } from "./activity-copy-types";

interface ValidatedActivitySource {
  readonly sourceJsonNodes: readonly JSONContent[];
  readonly sourceParsedNodes: readonly ProseMirrorNode[];
}

export function resolveAndValidateActivitySource(input: {
  readonly source: CopyActivitySource;
  readonly schema: Schema;
  readonly capabilities: DocumentCapabilityLookups;
}): ResultType<ValidatedActivitySource, CopyActivityDiagnostic> {
  const { capabilities, schema, source } = input;

  if (source.kind === "activity-document") {
    const established = establishAuthoringDocument({
      canonicalDocument: source.document,
      capabilities,
      authoringSchema: schema,
    });
    return extractActivityNodesFromEstablished(established, schema);
  }

  if (source.kind === "activity-surface") {
    const surface = source.surface;
    if (
      !surface ||
      typeof surface !== "object" ||
      surface.type !== SURFACE_NODE_TYPE ||
      surface.attrs?.["variant"] !== PAGE_ACTIVITY_SURFACE_VARIANT
    ) {
      return Result.err(
        Object.freeze({
          reason: "invalid-source" as const,
          issues: Object.freeze([
            Object.freeze({
              code: "invalid_activity_surface",
              message: `Expected a "${PAGE_ACTIVITY_SURFACE_VARIANT}" Surface.`,
              path: Object.freeze([]),
            }),
          ]),
          message: `Expected a "${PAGE_ACTIVITY_SURFACE_VARIANT}" Surface.`,
        }),
      );
    }

    const defaults = getCourseDocumentDefaultsForMode("page");
    const wrappedDocument: JSONContent = {
      type: "doc",
      content: [
        {
          type: "courseDocument",
          attrs: {
            id: createEmbeddedNodeId(),
            ...CourseDocumentAttrsSchema.parse({
              schemaVersion: SCAFFOLD_DOCUMENT_FORMAT_VERSION,
              mode: "page",
              surfaceSize: "fluid",
              overflowMode: "grow",
              theme: defaults.theme,
            }),
          },
          content: [surface],
        },
      ],
    };

    const established = establishAuthoringDocument({
      canonicalDocument: wrappedDocument,
      capabilities,
      authoringSchema: schema,
    });
    return extractActivityNodesFromEstablished(established, schema);
  }

  const rawNodes = source.kind === "selected-activity" ? [source.node] : source.nodes;
  if (rawNodes.length === 0) {
    return Result.err(
      Object.freeze({
        reason: "empty-activity" as const,
        message: "Selected activity has no content to copy.",
      }),
    );
  }

  const seenIds = new Set<string>();
  const parsedNodes: ProseMirrorNode[] = [];
  for (let index = 0; index < rawNodes.length; index += 1) {
    const rawNode = rawNodes[index];
    if (!rawNode || typeof rawNode !== "object" || typeof rawNode.type !== "string") {
      return Result.err(
        Object.freeze({
          reason: "invalid-source" as const,
          issues: Object.freeze([
            Object.freeze({
              code: "invalid_document_node",
              message: "Selected activity contains a malformed node.",
              path: Object.freeze([index]),
            }),
          ]),
          message: "Selected activity contains a malformed node.",
        }),
      );
    }

    const treeFailure = validateSelectedActivityTree(
      rawNode,
      [index],
      schema,
      capabilities,
      seenIds,
    );
    if (treeFailure) return Result.err(treeFailure);

    let parsed: ProseMirrorNode;
    try {
      parsed = schema.nodeFromJSON(rawNode);
      parsed.check();
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      return Result.err(
        Object.freeze({
          reason: "invalid-source" as const,
          issues: Object.freeze([
            Object.freeze({
              code: "invalid_authoring_schema",
              message: error.message,
              path: Object.freeze([index]),
            }),
          ]),
          message: "Selected activity does not match the authoring schema.",
        }),
      );
    }

    const identityIssues = assertParsedMountedNodeIdentity(parsed);
    if (identityIssues.length > 0) {
      return Result.err(
        Object.freeze({
          reason: "invalid-source" as const,
          issues: Object.freeze(identityIssues),
          message: identityIssues[0]?.message ?? "Selected activity has invalid node identity.",
        }),
      );
    }

    const layerDiagnostics = validateLayerContext({
      document: parsed,
      blockDefinitions: capabilities.blocks,
      layoutDefinitions: capabilities.layouts,
    });
    const [firstLayerDiagnostic] = layerDiagnostics;
    if (firstLayerDiagnostic) {
      return Result.err(
        Object.freeze({
          reason: "invalid-source" as const,
          issues: Object.freeze([
            Object.freeze({
              code: firstLayerDiagnostic.reason,
              message: `Selected activity violates Layer invariant "${firstLayerDiagnostic.reason}".`,
              path: Object.freeze([index]),
            }),
          ]),
          message: `Selected activity violates Layer invariant "${firstLayerDiagnostic.reason}".`,
        }),
      );
    }

    parsedNodes.push(parsed);
  }

  return Result.ok(
    Object.freeze({
      sourceJsonNodes: Object.freeze([...rawNodes]),
      sourceParsedNodes: Object.freeze(parsedNodes),
    }),
  );
}

function extractActivityNodesFromEstablished(
  established: ReturnType<typeof establishAuthoringDocument>,
  schema: Schema,
): ResultType<ValidatedActivitySource, CopyActivityDiagnostic> {
  switch (established.status) {
    case "unsupported-core-format":
      return Result.err(
        Object.freeze({
          reason: "unsupported-core-format" as const,
          documentVersion: established.documentVersion,
          supportedVersion: established.supportedVersion,
          message: established.message,
        }),
      );
    case "unavailable":
      return Result.err(
        Object.freeze({
          reason: "unavailable-content" as const,
          unavailableContent: Object.freeze([...established.unavailableContent]),
          message: "Activity contains capabilities that are not mounted in this editor.",
        }),
      );
    case "invalid":
      return Result.err(
        Object.freeze({
          reason: "invalid-source" as const,
          issues: Object.freeze([...established.issues]),
          message: established.issues[0]?.message ?? "Source activity document is invalid.",
        }),
      );
    case "supported":
      break;
  }

  const courseDocument = established.workingDocument.content?.[0];
  const surface = courseDocument?.content?.[0];
  if (
    courseDocument?.type !== "courseDocument" ||
    courseDocument.attrs?.["mode"] !== "page" ||
    courseDocument.content?.length !== 1 ||
    surface?.type !== SURFACE_NODE_TYPE ||
    surface.attrs?.["variant"] !== PAGE_ACTIVITY_SURFACE_VARIANT
  ) {
    return Result.err(
      Object.freeze({
        reason: "invalid-source" as const,
        issues: Object.freeze([
          Object.freeze({
            code: "invalid_activity_surface",
            message: `Activity source must be a single "${PAGE_ACTIVITY_SURFACE_VARIANT}" Surface in page mode.`,
            path: Object.freeze(["content", 0, "content", 0]),
          }),
        ]),
        message: `Activity source must be a single "${PAGE_ACTIVITY_SURFACE_VARIANT}" Surface in page mode.`,
      }),
    );
  }

  const children = surface.content ?? [];
  if (children.length === 0) {
    return Result.err(
      Object.freeze({
        reason: "empty-activity" as const,
        message: "Activity surface has no blocks to copy.",
      }),
    );
  }

  const parsedNodes = children.map((child) => {
    const parsed = schema.nodeFromJSON(child);
    parsed.check();
    return parsed;
  });

  return Result.ok(
    Object.freeze({
      sourceJsonNodes: Object.freeze([...children]),
      sourceParsedNodes: Object.freeze(parsedNodes),
    }),
  );
}

function validateSelectedActivityTree(
  root: JSONContent,
  rootPath: readonly (string | number)[],
  schema: Schema,
  capabilities: DocumentCapabilityLookups,
  seenIds: Set<string>,
): CopyActivityDiagnostic | null {
  const stack: Array<{ node: JSONContent | undefined; path: readonly (string | number)[] }> = [
    { node: root, path: rootPath },
  ];

  for (let current = stack.pop(); current !== undefined; current = stack.pop()) {
    const { node, path } = current;
    if (!node || typeof node !== "object" || typeof node.type !== "string") {
      return Object.freeze({
        reason: "invalid-source" as const,
        issues: Object.freeze([
          Object.freeze({
            code: "invalid_document_node",
            message: "Selected activity contains a malformed node.",
            path: Object.freeze([...path]),
          }),
        ]),
        message: "Selected activity contains a malformed node.",
      });
    }

    const compat = readUnavailableContentCompatibilityRoot(node.type, node.attrs ?? {});
    if (compat) {
      return Object.freeze({
        reason: "unavailable-content" as const,
        unavailableContent: Object.freeze([
          Object.freeze({
            kind: compat.kind,
            capabilityId: compat.capabilityId ?? node.type,
            stableId: typeof node.attrs?.["id"] === "string" ? node.attrs["id"] : "",
            path: Object.freeze([...path]),
          }),
        ]),
        message: `Selected activity contains unavailable ${compat.kind} "${compat.capabilityId ?? node.type}".`,
      });
    }

    if (node.type === SURFACE_NODE_TYPE || node.type === LAYER_NODE_TYPE) {
      if (path.length === rootPath.length) {
        return Object.freeze({
          reason: "invalid-source" as const,
          issues: Object.freeze([
            Object.freeze({
              code: "unsupported_activity_root",
              message: `Node "${node.type}" cannot be copied as a selected activity root.`,
              path: Object.freeze([...path]),
            }),
          ]),
          message: `Node "${node.type}" cannot be copied as a selected activity root.`,
        });
      }
    }

    if (node.type !== "doc" && node.type !== "text") {
      const id = node.attrs?.["id"];
      if (!isEmbeddedId(id)) {
        return Object.freeze({
          reason: "invalid-source" as const,
          issues: Object.freeze([
            Object.freeze({
              code: id == null ? "missing_embedded_node_id" : "invalid_embedded_node_id",
              message: `Node "${node.type}" is missing a valid stable ID.`,
              path: Object.freeze([...path, "attrs", "id"]),
            }),
          ]),
          message: `Node "${node.type}" is missing a valid stable ID.`,
        });
      }
      if (seenIds.has(id)) {
        return Object.freeze({
          reason: "invalid-source" as const,
          issues: Object.freeze([
            Object.freeze({
              code: "duplicate_embedded_node_id",
              message: `Duplicate stable ID "${id}" inside selected activity.`,
              path: Object.freeze([...path, "attrs", "id"]),
            }),
          ]),
          message: `Duplicate stable ID "${id}" inside selected activity.`,
        });
      }
      seenIds.add(id);
    }

    const blockDefinition = capabilities.blocks.getByNodeType(node.type);
    if (blockDefinition) {
      if (!schema.nodes[node.type]) {
        return Object.freeze({
          reason: "unavailable-content" as const,
          unavailableContent: Object.freeze([
            Object.freeze({
              kind: "block" as const,
              capabilityId: node.type,
              stableId: String(node.attrs?.["id"] ?? ""),
              path: Object.freeze([...path]),
            }),
          ]),
          message: `Block "${node.type}" is not mounted in the destination schema.`,
        });
      }
      for (const attr of ["data", "settings", "options"] as const) {
        const attrSchema = getBlockAttrSchema(blockDefinition, attr);
        if (attrSchema && !attrSchema.safeParse(node.attrs?.[attr]).success) {
          return Object.freeze({
            reason: "invalid-source" as const,
            issues: Object.freeze([
              Object.freeze({
                code: "invalid_capability_attrs",
                message: `Block "${node.type}" has invalid ${attr}.`,
                path: Object.freeze([...path, "attrs", attr]),
              }),
            ]),
            message: `Block "${node.type}" has invalid ${attr}.`,
          });
        }
      }
    } else if (node.type === "layout") {
      const variant = node.attrs?.["variant"];
      const layoutDefinition =
        typeof variant === "string" ? capabilities.layouts.getById(variant) : undefined;
      if (!layoutDefinition) {
        return Object.freeze({
          reason: "unavailable-content" as const,
          unavailableContent: Object.freeze([
            Object.freeze({
              kind: "layout" as const,
              capabilityId: typeof variant === "string" ? variant : "unknown",
              stableId: String(node.attrs?.["id"] ?? ""),
              path: Object.freeze([...path]),
            }),
          ]),
          message: `Layout "${String(variant ?? "unknown")}" is not mounted in this editor.`,
        });
      }
      const configuration = layoutDefinition.configuration;
      if (
        configuration &&
        !configuration.schema.safeParse(node.attrs?.[configuration.attr]).success
      ) {
        return Object.freeze({
          reason: "invalid-source" as const,
          issues: Object.freeze([
            Object.freeze({
              code: "invalid_capability_attrs",
              message: `Layout "${layoutDefinition.id}" has invalid configuration.`,
              path: Object.freeze([...path, "attrs", configuration.attr]),
            }),
          ]),
          message: `Layout "${layoutDefinition.id}" has invalid configuration.`,
        });
      }
    } else if (!schema.nodes[node.type]) {
      return Object.freeze({
        reason: "unavailable-content" as const,
        unavailableContent: Object.freeze([
          Object.freeze({
            kind: "block" as const,
            capabilityId: node.type,
            stableId: String(node.attrs?.["id"] ?? ""),
            path: Object.freeze([...path]),
          }),
        ]),
        message: `Block "${node.type}" is not mounted in this editor.`,
      });
    }

    const children = node.content;
    if (children !== undefined) {
      if (!Array.isArray(children)) {
        return Object.freeze({
          reason: "invalid-source" as const,
          issues: Object.freeze([
            Object.freeze({
              code: "invalid_document_node",
              message: `Node "${node.type}" has non-array content.`,
              path: Object.freeze([...path, "content"]),
            }),
          ]),
          message: `Node "${node.type}" has non-array content.`,
        });
      }
      for (let childIndex = children.length - 1; childIndex >= 0; childIndex -= 1) {
        const child = children[childIndex];
        stack.push({
          node: child,
          path: [...path, "content", childIndex],
        });
      }
    }
  }

  return null;
}

export function validateActivityInternalReferences(
  nodes: readonly JSONContent[],
  capabilities: DocumentCapabilityLookups,
): ResultType<void, CopyActivityDiagnostic> {
  const stack: Array<{ node: JSONContent; path: readonly (string | number)[] }> = nodes
    .map((node, index) => ({ node, path: [index] as readonly (string | number)[] }))
    .reverse();

  for (let current = stack.pop(); current !== undefined; current = stack.pop()) {
    const { node, path } = current;
    if (node.type) {
      const definition = capabilities.blocks.getByNodeType(node.type);
      const blockId = node.attrs?.["id"];
      if (
        isEmbeddedId(blockId) &&
        (definition?.capabilities?.assessment || isSurfaceAssessmentQuestionNodeType(node.type))
      ) {
        const validation = validateAssessmentAuthoredReferences({
          blockId,
          ...(definition ? { definition } : {}),
          node,
        });
        if (validation.status === "dangling-reference") {
          return Result.err(
            Object.freeze({
              reason: "dangling-target" as const,
              targetKind: "internal-reference" as const,
              nodeType: validation.nodeType,
              nodeId: validation.nodeId,
              referencePath: Object.freeze([...path, ...validation.referencePath]),
              message: validation.message,
            }),
          );
        }
        if (validation.status === "invalid-contract") {
          return Result.err(
            Object.freeze({
              reason: "invalid-source" as const,
              issues: Object.freeze(
                validation.issues.map((issue) =>
                  Object.freeze({
                    code: "invalid_assessment_contract",
                    message: issue.message,
                    path: Object.freeze([...path, ...issue.path]),
                  }),
                ),
              ),
              message: validation.message,
            }),
          );
        }
      }
    }

    const children = node.content ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      const child = children[index];
      if (child === undefined) throw new Error("Activity child is missing.");
      stack.push({
        node: child,
        path: [...path, "content", index],
      });
    }
  }

  return Result.ok(undefined);
}
