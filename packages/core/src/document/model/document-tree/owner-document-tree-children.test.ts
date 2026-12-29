import { EmbeddedNodeIdSchema, type EmbeddedNodeId } from "@scaffold/contracts";
import { Schema, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { describe, expect, it, vi } from "vite-plus/test";

import { projectCourseStructure } from "../course-structure/course-structure-projection";
import type { ExposedDocumentChild } from "./definition";
import type {
  DocumentTreeBlockDefinition,
  DocumentTreeDefinitionLookup,
} from "./definition-lookup";
import { buildDocumentTree } from "./build-document-tree";
import { DocumentTreeSnapshotBuildError } from "./document-tree-snapshot-builder";

const IDS = {
  course: id("course000001"),
  surface: id("surface00001"),
  owner: id("ownerblock01"),
  container: id("container001"),
  paragraph: id("paragraph001"),
  nestedBlock: id("nestedblock1"),
  nestedParagraph: id("nestedpara01"),
  malformed: "bad",
  duplicate: id("duplicate001"),
  invalidActivation: id("invalidact01"),
  invalidAnchor: id("invalidanc01"),
  throwingOwner: id("throwblock01"),
} as const;

const schema = new Schema({
  nodes: {
    doc: { content: "courseDocument" },
    text: { group: "inline" },
    courseDocument: {
      content: "surface+",
      attrs: { id: { default: null }, mode: { default: "page" } },
    },
    surface: {
      content: "block+",
      attrs: { id: { default: null }, variant: { default: null } },
    },
    owner_block: {
      group: "block",
      content: "block*",
      attrs: { id: { default: null } },
    },
    nested_block: {
      group: "block",
      content: "block*",
      attrs: { id: { default: null } },
    },
    throwing_block: {
      group: "block",
      content: "block*",
      attrs: { id: { default: null } },
    },
    published_container: {
      group: "block",
      content: "block*",
      selectable: false,
      attrs: { id: { default: null } },
    },
    private_wrapper: {
      group: "block",
      content: "block*",
      selectable: false,
      attrs: { id: { default: null } },
    },
    section: {
      group: "block",
      content: "block*",
      selectable: false,
      attrs: { id: { default: null } },
    },
    paragraph: {
      group: "block",
      content: "inline*",
      attrs: { id: { default: null } },
    },
  },
});

describe("owner-bounded document tree exposure", () => {
  it("describes an owner and preserves approved candidate nesting and activation", () => {
    const describeOwner = vi.fn(() => ({ label: "Card: Welcome", summary: "Safe summary" }));
    const projectChildren = vi.fn(({ owner }: { readonly owner: ProseMirrorNode }) =>
      Object.freeze([
        {
          relativePos: relativePosOf(owner, IDS.container),
          treeRole: "exposed-child" as const,
          label: "Front",
        },
        {
          relativePos: relativePosOf(owner, IDS.paragraph),
          treeRole: "rich-text" as const,
          label: "Welcome",
          activation: [{ ownerId: IDS.owner, childId: IDS.container, ownerKind: "block" as const }],
        },
        { relativePos: relativePosOf(owner, IDS.nestedBlock) },
      ]),
    );
    const doc = documentNode([
      node("owner_block", IDS.owner, [
        node("published_container", IDS.container, [paragraph(IDS.paragraph, "Welcome")]),
        node("nested_block", IDS.nestedBlock),
      ]),
    ]);

    const snapshot = project(doc, {
      blocks: [
        [
          "owner_block",
          {
            nodeType: "owner_block",
            title: "Card",
            isAssessment: false,
            documentTree: { describe: describeOwner, projectChildren },
          },
        ],
        ["nested_block", { nodeType: "nested_block", title: "Nested card", isAssessment: false }],
      ],
    });

    expect(snapshot.itemById.get(IDS.owner)).toMatchObject({
      label: "Card: Welcome",
      summary: "Safe summary",
    });
    expect(snapshot.itemById.get(IDS.owner)?.children.map(({ id }) => id)).toEqual([
      IDS.container,
      IDS.nestedBlock,
    ]);
    expect(snapshot.itemById.get(IDS.container)?.children.map(({ id }) => id)).toEqual([
      IDS.paragraph,
    ]);
    expect(snapshot.itemById.get(IDS.paragraph)?.kind).toBe("rich-text");
    expect(snapshot.itemById.get(IDS.nestedBlock)).toMatchObject({
      kind: "block",
      label: "Nested card",
    });
    expect(snapshot.locationById.get(IDS.paragraph)?.activationPath).toEqual([
      { ownerId: IDS.owner, childId: IDS.container, ownerKind: "block" },
    ]);
    expect(describeOwner).toHaveBeenCalledOnce();
    expect(projectChildren).toHaveBeenCalledOnce();
    expect(projectChildren.mock.calls[0]?.[0]).toMatchObject({
      ownerId: IDS.owner,
      definitionId: "owner_block",
      helpers: {},
    });
  });

  it("contains malformed candidates, invalid activation and duplicate publication", () => {
    const doc = documentNode([
      node("owner_block", IDS.owner, [
        paragraph(IDS.duplicate, "Public once"),
        node("nested_block", IDS.nestedBlock, [
          paragraph(IDS.nestedParagraph, "Private nested prose"),
        ]),
        paragraph(IDS.malformed, "Malformed identity"),
        paragraph(IDS.invalidActivation, "Invalid activation"),
        paragraph(IDS.invalidAnchor, "Invalid anchor"),
      ]),
    ]);
    const projectChildren = ({ owner }: { readonly owner: ProseMirrorNode }) =>
      [
        richText(owner, IDS.duplicate, "Public once"),
        richText(owner, IDS.duplicate, "Duplicate"),
        { relativePos: owner.content.size + 1, treeRole: "exposed-child" as const },
        richText(owner, IDS.malformed, "Malformed"),
        richText(owner, IDS.nestedParagraph, "Must remain private"),
        {
          ...richText(owner, IDS.invalidActivation, "Bad activation"),
          activation: [
            {
              ownerId: id("unrelated001"),
              childId: IDS.invalidActivation,
              ownerKind: "block" as const,
            },
          ],
        },
        {
          relativePos: relativePosOf(owner, IDS.invalidAnchor),
          treeRole: "exposed-child" as const,
          label: "Bad anchor",
          authoringAnchorId: IDS.container,
        },
      ] satisfies readonly ExposedDocumentChild[];

    const snapshot = project(doc, {
      blocks: [
        [
          "owner_block",
          {
            nodeType: "owner_block",
            title: "Card",
            isAssessment: false,
            documentTree: { projectChildren },
          },
        ],
        ["nested_block", { nodeType: "nested_block", title: "Nested card", isAssessment: false }],
      ],
    });

    expect(snapshot.itemById.has(IDS.duplicate)).toBe(true);
    expect([...snapshot.itemById.keys()].some((itemId) => itemId === IDS.malformed)).toBe(false);
    expect(snapshot.itemById.has(IDS.nestedBlock)).toBe(false);
    expect(snapshot.itemById.has(IDS.nestedParagraph)).toBe(false);
    expect(snapshot.itemById.has(IDS.invalidActivation)).toBe(false);
    expect(snapshot.itemById.has(IDS.invalidAnchor)).toBe(false);
    expect(snapshot.diagnostics.map(({ code }) => code)).toEqual([
      "duplicate-published-candidate",
      "invalid-published-candidate",
      "invalid-published-candidate",
      "invalid-published-candidate",
      "invalid-activation-relationship",
      "invalid-published-candidate",
    ]);
    expect(snapshot.diagnostics).not.toContainEqual(
      expect.objectContaining({ candidateNodeType: "Private nested prose" }),
    );
  });

  it("contains callback exceptions and keeps the owner navigable without fallback traversal", () => {
    const doc = documentNode([
      node("throwing_block", IDS.throwingOwner, [paragraph(IDS.paragraph, "Private answer")]),
    ]);
    const snapshot = project(doc, {
      blocks: [
        [
          "throwing_block",
          {
            nodeType: "throwing_block",
            title: "Throwing card",
            isAssessment: false,
            documentTree: {
              describe: () => {
                throw new Error("private answer payload");
              },
              projectChildren: () => {
                throw new Error("private feedback payload");
              },
            },
          },
        ],
      ],
    });

    expect(snapshot.itemById.get(IDS.throwingOwner)?.label).toBe("Throwing card");
    expect(snapshot.itemById.has(IDS.paragraph)).toBe(false);
    expect(snapshot.diagnostics).toEqual([
      {
        code: "definition-callback-failed",
        ownerId: IDS.throwingOwner,
        candidateId: null,
        ownerNodeType: "throwing_block",
        candidateNodeType: null,
      },
      {
        code: "definition-callback-failed",
        ownerId: IDS.throwingOwner,
        candidateId: null,
        ownerNodeType: "throwing_block",
        candidateNodeType: null,
      },
    ]);
    expect(JSON.stringify(snapshot.diagnostics)).not.toContain("private answer payload");
    expect(JSON.stringify(snapshot.diagnostics)).not.toContain("private feedback payload");
  });

  it("throws duplicate-item-id when distinct physical published children share an ID", () => {
    const sharedId = id("sharedchild1");
    const secondOwnerId = id("ownerblock02");
    const expectDuplicateItemId = (
      doc: ProseMirrorNode,
      blocks: readonly (readonly [string, DocumentTreeBlockDefinition])[],
    ) => {
      expect(() => project(doc, { blocks })).toThrowError(DocumentTreeSnapshotBuildError);
      expect(() => project(doc, { blocks })).toThrowError(
        expect.objectContaining({ code: "duplicate-item-id", itemId: sharedId }),
      );
    };

    const directChildrenProjector = ({
      owner,
      ownerId,
    }: {
      readonly owner: ProseMirrorNode;
      readonly ownerId: EmbeddedNodeId;
    }): readonly ExposedDocumentChild[] => {
      const result: ExposedDocumentChild[] = [];
      let offset = 0;
      owner.forEach((child) => {
        result.push({
          relativePos: offset,
          treeRole: child.type.name === "paragraph" ? "rich-text" : "exposed-child",
          label: child.type.name,
          ...(child.type.name === "published_container"
            ? {
                authoringAnchorId: ownerId,
                activation: [
                  {
                    ownerId,
                    childId: EmbeddedNodeIdSchema.parse(child.attrs["id"]),
                    ownerKind: "block" as const,
                  },
                ],
              }
            : {}),
        });
        offset += child.nodeSize;
      });
      return result;
    };
    const blocks: readonly (readonly [string, DocumentTreeBlockDefinition])[] = [
      [
        "owner_block",
        {
          nodeType: "owner_block",
          title: "Card",
          isAssessment: false,
          documentTree: { projectChildren: directChildrenProjector },
        },
      ],
    ];

    // Two distinct exposed-child nodes inside the same owner with activation paths sharing an ID.
    expectDuplicateItemId(
      documentNode([
        node("owner_block", IDS.owner, [
          node("published_container", sharedId),
          node("published_container", sharedId),
        ]),
      ]),
      blocks,
    );

    // Two distinct exposed-child nodes across different owners with activation paths sharing an ID.
    expectDuplicateItemId(
      documentNode([
        node("owner_block", IDS.owner, [node("published_container", sharedId)]),
        node("owner_block", secondOwnerId, [node("published_container", sharedId)]),
      ]),
      blocks,
    );

    // Exposed-child with activation path in first owner colliding with rich-text paragraph in second owner.
    expectDuplicateItemId(
      documentNode([
        node("owner_block", IDS.owner, [node("published_container", sharedId)]),
        node("owner_block", secondOwnerId, [paragraph(sharedId, "Colliding rich text")]),
      ]),
      blocks,
    );

    // Owner node ID colliding with one of its own published children.
    expectDuplicateItemId(
      documentNode([node("owner_block", sharedId, [paragraph(sharedId, "Same as owner")])]),
      blocks,
    );

    // Closed activating Block (e.g. Gallery) and its own published child sharing valid ID X
    // with activation { ownerId: X, childId: X, ownerKind: "block" }.
    expectDuplicateItemId(
      documentNode([node("owner_block", sharedId, [node("published_container", sharedId)])]),
      blocks,
    );

    // Closed activating Block sharing valid ID X with published container AND grandchild
    // rich-text candidate carrying activation { ownerId: X, childId: X, ownerKind: "block" }.
    expectDuplicateItemId(
      documentNode([
        node("owner_block", sharedId, [
          node("published_container", sharedId, [paragraph(IDS.paragraph, "Nested prose")]),
        ]),
      ]),
      [
        [
          "owner_block",
          {
            nodeType: "owner_block",
            title: "Gallery",
            isAssessment: false,
            documentTree: {
              projectChildren: ({ owner, ownerId }) => [
                {
                  relativePos: relativePosOf(owner, sharedId),
                  treeRole: "exposed-child" as const,
                  label: "Gallery item 1",
                  authoringAnchorId: ownerId,
                  activation: [{ ownerId, childId: sharedId, ownerKind: "block" as const }],
                },
                {
                  relativePos: relativePosOf(owner, IDS.paragraph),
                  treeRole: "rich-text" as const,
                  label: "Nested prose",
                  activation: [{ ownerId, childId: sharedId, ownerKind: "block" as const }],
                },
              ],
            },
          },
        ],
      ],
    );

    // Closed activating Block sharing valid ID X with a nested structural Block published
    // with activation { ownerId: X, childId: X, ownerKind: "block" }.
    expectDuplicateItemId(
      documentNode([node("owner_block", sharedId, [node("nested_block", sharedId)])]),
      [
        [
          "owner_block",
          {
            nodeType: "owner_block",
            title: "Card",
            isAssessment: false,
            documentTree: {
              projectChildren: ({ ownerId }) => [
                {
                  relativePos: 0,
                  activation: [{ ownerId, childId: sharedId, ownerKind: "block" as const }],
                },
              ],
            },
          },
        ],
        ["nested_block", { nodeType: "nested_block", title: "Nested card", isAssessment: false }],
      ],
    );

    // Two distinct nested structural Blocks published by a closed owner sharing an ID.
    expectDuplicateItemId(
      documentNode([
        node("owner_block", IDS.owner, [
          node("nested_block", sharedId),
          node("nested_block", sharedId),
        ]),
      ]),
      [
        [
          "owner_block",
          {
            nodeType: "owner_block",
            title: "Card",
            isAssessment: false,
            documentTree: {
              projectChildren: ({ owner }) => {
                const candidates: ExposedDocumentChild[] = [];
                let offset = 0;
                owner.forEach((child) => {
                  candidates.push({ relativePos: offset });
                  offset += child.nodeSize;
                });
                return candidates;
              },
            },
          },
        ],
        ["nested_block", { nodeType: "nested_block", title: "Nested card", isAssessment: false }],
      ],
    );
  });

  it("keeps valid activation paths intact when a private non-published node elsewhere shares an ID", () => {
    const sharedId = id("sharedpriv01");
    const doc = documentNode([
      node("owner_block", IDS.owner, [node("published_container", sharedId)]),
      node("nested_block", IDS.nestedBlock, [paragraph(sharedId, "Private descendant")]),
    ]);

    const snapshot = project(doc, {
      blocks: [
        [
          "owner_block",
          {
            nodeType: "owner_block",
            title: "Card",
            isAssessment: false,
            documentTree: {
              projectChildren: ({ owner, ownerId }) => [
                {
                  relativePos: relativePosOf(owner, sharedId),
                  treeRole: "exposed-child" as const,
                  label: "Published member",
                  authoringAnchorId: ownerId,
                  activation: [{ ownerId, childId: sharedId, ownerKind: "block" as const }],
                },
              ],
            },
          },
        ],
        ["nested_block", { nodeType: "nested_block", title: "Nested card", isAssessment: false }],
      ],
    });

    expect(snapshot.itemById.get(sharedId)?.label).toBe("Published member");
    expect(snapshot.locationById.get(sharedId)?.activationPath).toEqual([
      { ownerId: IDS.owner, childId: sharedId, ownerKind: "block" },
    ]);
    expect(snapshot.diagnostics).toEqual([]);
  });

  it("does not let a colliding private wrapper win first-match ancestry over a nested activating owner", () => {
    const collidingId = id("collidown001");
    const outerContainerId = id("outercont001");
    const innerChildId = id("innerchld001");

    // Case 1: outer private_wrapper shares ID with inner activating section.
    const singleHopDoc = documentNode([
      node("owner_block", IDS.owner, [
        node("private_wrapper", collidingId, [
          node("section", collidingId, [node("published_container", innerChildId)]),
        ]),
      ]),
    ]);
    const singleHopSnapshot = project(singleHopDoc, {
      blocks: [
        [
          "owner_block",
          {
            nodeType: "owner_block",
            title: "Card",
            isAssessment: false,
            documentTree: {
              projectChildren: ({ owner }) => [
                {
                  relativePos: relativePosOf(owner, innerChildId),
                  treeRole: "exposed-child" as const,
                  label: "Nested panel item",
                  activation: [
                    { ownerId: collidingId, childId: innerChildId, ownerKind: "section" as const },
                  ],
                },
              ],
            },
          },
        ],
      ],
    });
    expect(singleHopSnapshot.itemById.get(innerChildId)?.label).toBe("Nested panel item");
    expect(singleHopSnapshot.itemById.has(collidingId)).toBe(false);
    expect(singleHopSnapshot.locationById.get(innerChildId)?.activationPath).toEqual([
      { ownerId: collidingId, childId: innerChildId, ownerKind: "section" },
    ]);
    expect(singleHopSnapshot.diagnostics).toEqual([]);

    // Case 2: multi-hop where outer private section shares ID with inner activating section
    // nested inside hop 0's child container.
    const multiHopSameTypeDoc = documentNode([
      node("owner_block", IDS.owner, [
        node("section", collidingId, [
          node("published_container", outerContainerId, [
            node("section", collidingId, [node("published_container", innerChildId)]),
          ]),
        ]),
      ]),
    ]);
    const multiHopSameTypeSnapshot = project(multiHopSameTypeDoc, {
      blocks: [
        [
          "owner_block",
          {
            nodeType: "owner_block",
            title: "Card",
            isAssessment: false,
            documentTree: {
              projectChildren: ({ owner, ownerId }) => [
                {
                  relativePos: relativePosOf(owner, innerChildId),
                  treeRole: "exposed-child" as const,
                  label: "Deep nested item",
                  activation: [
                    { ownerId, childId: outerContainerId, ownerKind: "block" as const },
                    { ownerId: collidingId, childId: innerChildId, ownerKind: "section" as const },
                  ],
                },
              ],
            },
          },
        ],
      ],
    });
    expect(multiHopSameTypeSnapshot.itemById.get(innerChildId)?.label).toBe("Deep nested item");
    expect(multiHopSameTypeSnapshot.itemById.has(collidingId)).toBe(false);
    expect(multiHopSameTypeSnapshot.locationById.get(innerChildId)?.activationPath).toEqual([
      { ownerId: IDS.owner, childId: outerContainerId, ownerKind: "block" },
      { ownerId: collidingId, childId: innerChildId, ownerKind: "section" },
    ]);
    expect(multiHopSameTypeSnapshot.diagnostics).toEqual([]);

    // Case 3: multi-hop referencing collidingId as hop-0 child and hop-1 owner,
    // both when private_wrapper is outside section and when private_wrapper is inside section.
    for (const wrappedDoc of [
      documentNode([
        node("owner_block", IDS.owner, [
          node("private_wrapper", collidingId, [
            node("section", collidingId, [node("published_container", innerChildId)]),
          ]),
        ]),
      ]),
      documentNode([
        node("owner_block", IDS.owner, [
          node("section", collidingId, [
            node("private_wrapper", collidingId, [node("published_container", innerChildId)]),
          ]),
        ]),
      ]),
    ]) {
      const snapshot = project(wrappedDoc, {
        blocks: [
          [
            "owner_block",
            {
              nodeType: "owner_block",
              title: "Card",
              isAssessment: false,
              documentTree: {
                projectChildren: ({ owner, ownerId }) => [
                  {
                    relativePos: relativePosOf(owner, innerChildId),
                    treeRole: "exposed-child" as const,
                    label: "Two-hop item",
                    activation: [
                      { ownerId, childId: collidingId, ownerKind: "block" as const },
                      {
                        ownerId: collidingId,
                        childId: innerChildId,
                        ownerKind: "section" as const,
                      },
                    ],
                  },
                ],
              },
            },
          ],
        ],
      });
      expect(snapshot.itemById.get(innerChildId)?.label).toBe("Two-hop item");
      expect(snapshot.itemById.has(collidingId)).toBe(false);
      expect(snapshot.locationById.get(innerChildId)?.activationPath).toEqual([
        { ownerId: IDS.owner, childId: collidingId, ownerKind: "block" },
        { ownerId: collidingId, childId: innerChildId, ownerKind: "section" },
      ]);
      expect(snapshot.diagnostics).toEqual([]);
    }
  });

  it("preserves true private nodes, invalid activation relationships and same-physical revisits", () => {
    const privateWrapperId = id("privwrap0001");
    const validChildId = id("validchld001");
    const selfActChildId = id("selfactch001");
    const wrongKindChildId = id("wrongkind001");

    const doc = documentNode([
      node("owner_block", IDS.owner, [
        // True private node sharing owner ID (not published) must not throw.
        node("private_wrapper", IDS.owner, [paragraph(id("privpara0001"), "Private content")]),
        // Valid published child with activation + duplicate same-physical revisit.
        node("published_container", validChildId),
        // Distinct child carrying self-activation pointing to the single physical owner record.
        node("published_container", selfActChildId),
        // Child whose claimed activating owner is only a private_wrapper of wrong ownerKind.
        node("private_wrapper", privateWrapperId, [node("published_container", wrongKindChildId)]),
      ]),
    ]);

    const snapshot = project(doc, {
      blocks: [
        [
          "owner_block",
          {
            nodeType: "owner_block",
            title: "Card",
            isAssessment: false,
            documentTree: {
              projectChildren: ({ owner, ownerId }) => [
                {
                  relativePos: relativePosOf(owner, validChildId),
                  treeRole: "exposed-child" as const,
                  label: "Valid member",
                  authoringAnchorId: ownerId,
                  activation: [{ ownerId, childId: validChildId, ownerKind: "block" as const }],
                },
                {
                  relativePos: relativePosOf(owner, validChildId),
                  treeRole: "exposed-child" as const,
                  label: "Same physical revisit",
                  authoringAnchorId: ownerId,
                  activation: [{ ownerId, childId: validChildId, ownerKind: "block" as const }],
                },
                {
                  relativePos: relativePosOf(owner, selfActChildId),
                  treeRole: "exposed-child" as const,
                  label: "Self-activating owner",
                  authoringAnchorId: ownerId,
                  activation: [{ ownerId, childId: ownerId, ownerKind: "block" as const }],
                },
                {
                  relativePos: relativePosOf(owner, wrongKindChildId),
                  treeRole: "exposed-child" as const,
                  label: "Wrong owner kind",
                  authoringAnchorId: ownerId,
                  activation: [
                    {
                      ownerId: privateWrapperId,
                      childId: wrongKindChildId,
                      ownerKind: "section" as const,
                    },
                  ],
                },
              ],
            },
          },
        ],
      ],
    });

    expect(snapshot.itemById.get(validChildId)?.label).toBe("Valid member");
    expect(snapshot.locationById.get(validChildId)?.activationPath).toEqual([
      { ownerId: IDS.owner, childId: validChildId, ownerKind: "block" },
    ]);
    expect(snapshot.itemById.has(selfActChildId)).toBe(false);
    expect(snapshot.itemById.has(wrongKindChildId)).toBe(false);
    expect(snapshot.itemById.has(privateWrapperId)).toBe(false);
    expect(snapshot.itemById.has(id("privpara0001"))).toBe(false);
    expect(snapshot.diagnostics).toEqual([
      {
        code: "duplicate-published-candidate",
        ownerId: IDS.owner,
        candidateId: validChildId,
        ownerNodeType: "owner_block",
        candidateNodeType: "published_container",
      },
      {
        code: "invalid-activation-relationship",
        ownerId: IDS.owner,
        candidateId: selfActChildId,
        ownerNodeType: "owner_block",
        candidateNodeType: "published_container",
      },
      {
        code: "invalid-activation-relationship",
        ownerId: IDS.owner,
        candidateId: wrongKindChildId,
        ownerNodeType: "owner_block",
        candidateNodeType: "published_container",
      },
    ]);
  });
});

function project(
  doc: ProseMirrorNode,
  input: {
    readonly blocks: readonly (readonly [string, DocumentTreeBlockDefinition])[];
  },
) {
  const blocks = new Map(input.blocks);
  const definitions: DocumentTreeDefinitionLookup = Object.freeze({
    blocks: Object.freeze({ get: (nodeType: string) => blocks.get(nodeType) }),
    layouts: Object.freeze({ get: () => undefined }),
    surfaces: Object.freeze({
      get: (variant: string) =>
        variant === "page-default" ? { id: "page-default", title: "Page" } : undefined,
    }),
  });
  const courseStructure = projectCourseStructure(doc.toJSON());
  if (!courseStructure) throw new Error("Invalid test Course Structure.");
  return buildDocumentTree({ doc, courseStructure, definitions, revision: 21 });
}

function documentNode(children: readonly ProseMirrorNode[]) {
  const surface = schema.node("surface", { id: IDS.surface, variant: "page-default" }, children);
  return schema.node("doc", null, [
    schema.node("courseDocument", { id: IDS.course, mode: "page" }, [surface]),
  ]);
}

function node(
  type: string,
  nodeId: EmbeddedNodeId,
  content: readonly ProseMirrorNode[] = [],
): ProseMirrorNode {
  return schema.node(type, { id: nodeId }, content);
}

function paragraph(nodeId: string, text: string): ProseMirrorNode {
  return schema.node("paragraph", { id: nodeId }, [schema.text(text)]);
}

function richText(
  owner: ProseMirrorNode,
  candidateId: string,
  label: string,
): ExposedDocumentChild {
  return {
    relativePos: relativePosOf(owner, candidateId),
    treeRole: "rich-text",
    label,
  };
}

function relativePosOf(owner: ProseMirrorNode, candidateId: string): number {
  let result = -1;
  owner.descendants((node, pos) => {
    if (node.attrs["id"] === candidateId) {
      result = pos;
      return false;
    }
    return result === -1;
  });
  return result;
}

function id(value: string): EmbeddedNodeId {
  return EmbeddedNodeIdSchema.parse(value);
}
