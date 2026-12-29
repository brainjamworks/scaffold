import { isBlockNodeType } from "@/lib/code-defined-identifiers";

import type { BlockDefinition } from "./block-definition";

export interface BlockDefinitionLookup {
  readonly getByNodeType: (nodeType: string) => BlockDefinition | undefined;
}

export interface BlockRegistry extends BlockDefinitionLookup {
  readonly definitions: readonly BlockDefinition[];
  readonly assessmentNodeTypes: readonly string[];
  readonly resizableNodeTypes: readonly string[];
}

export function createBlockRegistry(input: readonly BlockDefinition[]): BlockRegistry {
  const normalizedDefinitions: BlockDefinition[] = [];
  const definitionsByNodeType = new Map<string, BlockDefinition>();

  for (const inputDefinition of input) {
    const definition = normalizeBlockDefinitionTitle(inputDefinition);
    if (!isBlockNodeType(definition.nodeType)) {
      throw new Error(`Block node type "${definition.nodeType}" must be a stable snake_case name.`);
    }
    if (definitionsByNodeType.has(definition.nodeType)) {
      throw new Error(`Duplicate block node type "${definition.nodeType}".`);
    }
    definitionsByNodeType.set(definition.nodeType, definition);
    normalizedDefinitions.push(definition);
  }

  const definitions: readonly BlockDefinition[] = Object.freeze(normalizedDefinitions);

  return Object.freeze({
    definitions,
    getByNodeType: (nodeType: string) => definitionsByNodeType.get(nodeType),
    assessmentNodeTypes: Object.freeze(
      definitions
        .filter((definition) => definition.capabilities?.assessment)
        .map((definition) => definition.nodeType),
    ),
    resizableNodeTypes: Object.freeze(
      definitions
        .filter((definition) => definition.frame?.resizable)
        .map((definition) => definition.nodeType),
    ),
  });
}

function normalizeBlockDefinitionTitle(definition: BlockDefinition): BlockDefinition {
  const title = requireBlockRegistryTitle(definition.nodeType, definition.title);
  return title === definition.title ? definition : Object.freeze({ ...definition, title });
}

function requireBlockRegistryTitle(nodeType: string, value: unknown): string {
  const title = typeof value === "string" ? value.trim() : "";
  if (!title) {
    throw new Error(`Block definition "${nodeType}" must have a non-empty author-facing title.`);
  }

  return title;
}
