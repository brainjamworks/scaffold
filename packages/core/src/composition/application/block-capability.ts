import { flattenExtensions, type AnyExtension } from "@tiptap/core";

import type { BlockAuthoringBinding } from "@/editor/blocks/authoring-block-extensions";
import type { BlockRuntimeBinding } from "@/editor/blocks/runtime-block-extensions";
import type { ResolvableBlockCapability } from "@/composition/model/resolved-scaffold-capabilities";
import type { ContentIdentityRewriteRegistration } from "@/document/model/identity/clone-with-new-ids";

export interface BlockCapability extends ResolvableBlockCapability {
  readonly authoringExtension: AnyExtension;
  readonly runtimeExtension: AnyExtension;
}

export function createBlockCapabilitiesFromBindings(input: {
  readonly owner: string;
  readonly registrations: readonly ResolvableBlockCapability[];
  readonly authoringBindings: readonly BlockAuthoringBinding[];
  readonly runtimeBindings: readonly BlockRuntimeBinding[];
}): readonly BlockCapability[] {
  const authoringByNodeType = indexBindings(input.owner, "authoring", input.authoringBindings);
  const runtimeByNodeType = indexBindings(input.owner, "runtime", input.runtimeBindings);
  const definitionNodeTypes = new Set(
    input.registrations.map(({ definition }) => definition.nodeType),
  );
  const capabilities = input.registrations.map((registration) => {
    const { definition } = registration;
    const authoringExtension = authoringByNodeType.get(definition.nodeType);
    if (!authoringExtension) {
      throw new Error(
        `${input.owner} Block definition "${definition.nodeType}" is missing its authoring binding.`,
      );
    }

    const runtimeExtension = runtimeByNodeType.get(definition.nodeType);
    if (!runtimeExtension) {
      throw new Error(
        `${input.owner} Block definition "${definition.nodeType}" is missing its runtime binding.`,
      );
    }

    return Object.freeze({ ...registration, authoringExtension, runtimeExtension });
  });

  rejectExtraBindings(input.owner, "authoring", input.authoringBindings, definitionNodeTypes);
  rejectExtraBindings(input.owner, "runtime", input.runtimeBindings, definitionNodeTypes);

  return Object.freeze(capabilities);
}

export function validateBlockCapability(capability: BlockCapability): void {
  if (!capability.definition) {
    throw new Error("Block capability is missing its definition.");
  }

  const nodeType = capability.definition.nodeType;
  if (!capability.authoringExtension) {
    throw new Error(`Block capability "${nodeType}" is missing its authoring extension bundle.`);
  }
  if (!capability.runtimeExtension) {
    throw new Error(`Block capability "${nodeType}" is missing its runtime extension bundle.`);
  }
  for (const registration of capability.identityRewrites ?? []) {
    validateIdentityRewriteRegistration("Block", nodeType, registration);
  }

  validateBundleRoot(nodeType, "authoring", capability.authoringExtension);
  validateBundleRoot(nodeType, "runtime", capability.runtimeExtension);
}

function validateIdentityRewriteRegistration(
  capabilityKind: "Block",
  capabilityId: string,
  registration: ContentIdentityRewriteRegistration,
): void {
  if (typeof registration.nodeType !== "string" || registration.nodeType.length === 0) {
    throw new Error(
      `${capabilityKind} capability "${capabilityId}" identity rewrite needs a node type.`,
    );
  }
  if (typeof registration.rewrite !== "function") {
    throw new Error(
      `${capabilityKind} capability "${capabilityId}" identity rewrite for "${registration.nodeType}" must be callable.`,
    );
  }
}

export function validateUniqueBlockExtensionNames(
  capabilities: readonly BlockCapability[],
  lane: "authoring" | "runtime",
): void {
  const ownersByExtensionName = new Map<string, string>();

  for (const capability of capabilities) {
    const nodeType = capability.definition.nodeType;
    const bundle =
      lane === "authoring" ? capability.authoringExtension : capability.runtimeExtension;
    for (const extension of flattenExtensions([bundle])) {
      const firstOwner = ownersByExtensionName.get(extension.name);
      if (firstOwner) {
        const laneLabel = lane === "authoring" ? "Authoring" : "Runtime";
        throw new Error(
          `${laneLabel} Block extension name "${extension.name}" is duplicated by capabilities "${firstOwner}" and "${nodeType}".`,
        );
      }
      ownersByExtensionName.set(extension.name, nodeType);
    }
  }
}

function indexBindings(
  owner: string,
  lane: "authoring" | "runtime",
  bindings: readonly (BlockAuthoringBinding | BlockRuntimeBinding)[],
): Map<string, AnyExtension> {
  const extensionsByNodeType = new Map<string, AnyExtension>();
  for (const binding of bindings) {
    if (extensionsByNodeType.has(binding.nodeType)) {
      throw new Error(
        `${owner} ${lane} Block binding node type "${binding.nodeType}" is duplicated.`,
      );
    }
    extensionsByNodeType.set(binding.nodeType, binding.extension);
  }
  return extensionsByNodeType;
}

function rejectExtraBindings(
  owner: string,
  lane: "authoring" | "runtime",
  bindings: readonly (BlockAuthoringBinding | BlockRuntimeBinding)[],
  definitionNodeTypes: ReadonlySet<string>,
): void {
  for (const binding of bindings) {
    if (!definitionNodeTypes.has(binding.nodeType)) {
      throw new Error(
        `${owner} ${lane} Block binding "${binding.nodeType}" has no matching definition.`,
      );
    }
  }
}

function validateBundleRoot(
  nodeType: string,
  lane: "authoring" | "runtime",
  bundle: AnyExtension,
): void {
  const rootCount = flattenExtensions([bundle]).filter(
    (extension) => extension.type === "node" && extension.name === nodeType,
  ).length;

  if (rootCount !== 1) {
    throw new Error(
      `Block capability "${nodeType}" ${lane} extension bundle must contain exactly one root Node named "${nodeType}"; found ${rootCount}.`,
    );
  }
}
