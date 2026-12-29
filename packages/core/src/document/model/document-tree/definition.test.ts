import { Schema } from "@tiptap/pm/model";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import { EmbeddedNodeIdSchema } from "@scaffold/contracts";
import "./definition";
import "./definition-lookup";
import type {
  DocumentTreeDefinition,
  ExposedDocumentChild,
  DocumentItemActivation,
  DocumentTreeChildrenInput,
  DocumentTreeOwnerInput,
  DocumentTreeItemDescription,
} from "./definition";
import type {
  DocumentTreeBlockDefinition,
  DocumentTreeDefinitionLookup,
  DocumentTreeLayoutDefinition,
  DocumentTreeSurfaceDefinition,
} from "./definition-lookup";
import { normalizeDocumentTreeDefinition } from "./normalize-document-tree-definition";

describe("document tree definition contracts", () => {
  it("owns one immutable semantic-definition shell without changing callbacks", () => {
    const actionIds = ["reveal", "emphasize"] as const;
    const reconstructableCommandTypes = ["select", "select", "expand"];
    const describe = () => ({ label: "Owned" });
    const projectChildren = () => [];
    const input = {
      describe,
      presentation: { actionIds, reconstructableCommandTypes },
      projectChildren,
    };

    const normalized = normalizeDocumentTreeDefinition(input);

    expect(normalized).not.toBe(input);
    expect(normalized).toMatchObject({ describe, projectChildren });
    expect(normalized?.presentation?.actionIds).toEqual(actionIds);
    expect(normalized?.presentation?.actionIds).not.toBe(actionIds);
    expect(normalized?.presentation?.reconstructableCommandTypes).toEqual(
      reconstructableCommandTypes,
    );
    expect(normalized?.presentation?.reconstructableCommandTypes).not.toBe(
      reconstructableCommandTypes,
    );
    expect(Object.isFrozen(normalized)).toBe(true);
    expect(Object.isFrozen(normalized?.presentation)).toBe(true);
    expect(Object.isFrozen(normalized?.presentation?.actionIds)).toBe(true);
    expect(Object.isFrozen(normalized?.presentation?.reconstructableCommandTypes)).toBe(true);
  });

  it("preserves omission of reconstructable command metadata", () => {
    const normalized = normalizeDocumentTreeDefinition({
      presentation: { actionIds: ["reveal"] as const },
    });

    expect(normalized?.presentation).not.toHaveProperty("reconstructableCommandTypes");
  });

  it("keeps description and child projection owner-bounded and owner-relative", () => {
    const schema = new Schema({ nodes: { doc: {}, text: {} } });
    const owner = schema.node("doc");
    const ownerId = EmbeddedNodeIdSchema.parse("owner-node-1");
    const activation = Object.freeze({
      ownerId,
      childId: EmbeddedNodeIdSchema.parse("child-node-1"),
      ownerKind: "block" as const,
    }) satisfies DocumentItemActivation;
    const child = Object.freeze({
      relativePos: 3,
      treeRole: "exposed-child" as const,
      label: "Front",
      summary: "Summary",
      activation: Object.freeze([activation]),
    }) satisfies ExposedDocumentChild;
    const semantics = Object.freeze({
      describe: ({
        owner: describedOwner,
        ownerId: describedOwnerId,
        definitionId,
      }: DocumentTreeOwnerInput) => {
        expect(describedOwner).toBe(owner);
        expect(describedOwnerId).toBe(ownerId);
        expect(definitionId).toBe("host-card");
        return Object.freeze({ label: "Card", summary: "Safe summary" });
      },
      projectChildren: ({
        owner: projectedOwner,
        ownerId: projectedOwnerId,
        definitionId,
      }: DocumentTreeChildrenInput) => {
        expect(projectedOwner).toBe(owner);
        expect(projectedOwnerId).toBe(ownerId);
        expect(definitionId).toBe("host-card");
        return Object.freeze([child]);
      },
    }) satisfies DocumentTreeDefinition;
    const input = Object.freeze({
      owner,
      ownerId,
      definitionId: "host-card",
      helpers: Object.freeze({
        projectDirectOwnedMembers: () => Object.freeze([]),
        projectStandardRichText: () => Object.freeze([]),
        projectStructuralChildren: () => Object.freeze([]),
      }),
    }) satisfies DocumentTreeChildrenInput;

    const description = semantics.describe(input);
    const children = semantics.projectChildren(input);

    expect(description).toEqual({ label: "Card", summary: "Safe summary" });
    expect(children).toEqual([child]);
    expect(Object.isFrozen(semantics)).toBe(true);
    expect(Object.isFrozen(children)).toBe(true);
    expect(Object.isFrozen(children[0]?.activation)).toBe(true);
    expectTypeOf(description).toMatchTypeOf<DocumentTreeItemDescription>();
    expectTypeOf(children).toMatchTypeOf<readonly ExposedDocumentChild[]>();
  });

  it("exposes only narrow mounted semantic views through get lookups", () => {
    const block = Object.freeze({
      nodeType: "host_card",
      title: "Host card",
      isAssessment: false,
    }) satisfies DocumentTreeBlockDefinition;
    const layout = Object.freeze({
      id: "host-layout",
      title: "Host layout",
      section: Object.freeze({
        label: "Panel",
        compositionSlot: Object.freeze({ kind: "direct" as const }),
      }),
    }) satisfies DocumentTreeLayoutDefinition;
    const surface = Object.freeze({
      id: "host-surface",
      title: "Host surface",
    }) satisfies DocumentTreeSurfaceDefinition;
    const lookup = Object.freeze({
      blocks: Object.freeze({
        get: (nodeType: string) => (nodeType === block.nodeType ? block : undefined),
      }),
      layouts: Object.freeze({
        get: (variant: string) => (variant === layout.id ? layout : undefined),
      }),
      surfaces: Object.freeze({
        get: (variant: string) => (variant === surface.id ? surface : undefined),
      }),
    }) satisfies DocumentTreeDefinitionLookup;

    expect(lookup.blocks.get("host_card")).toBe(block);
    expect(lookup.layouts.get("unmounted-layout")).toBeUndefined();
    expect(lookup.surfaces.get("host-surface")).toBe(surface);
    expect(Object.isFrozen(lookup)).toBe(true);
    expect(Object.isFrozen(lookup.blocks)).toBe(true);
  });
});
