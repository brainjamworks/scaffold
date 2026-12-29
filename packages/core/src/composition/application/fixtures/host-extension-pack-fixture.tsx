import { CircleIcon } from "@phosphor-icons/react";
import { Node, type JSONContent } from "@tiptap/core";
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { z } from "zod";

import { createHostBlockNodeView } from "@/editor/frame/shared/create-host-block-node-view";

import {
  createEmbeddedNodeId,
  defineBlock,
  defineScaffoldExtensionPack,
  type BlockCapability,
  type LayoutCapability,
  type LayoutComponentProps,
  type LayoutRuntimeViewProps,
  type ScaffoldExtensionPack,
  type SurfaceAuthoringViewProps,
  type SurfaceCapability,
  type SurfaceRuntimeViewProps,
} from "@scaffold/core/extensions";

export const HOST_EXTENSION_PACK_IDS = Object.freeze({
  packId: "host-consumer-pack",
  blockNodeType: "host_consumer_badge",
  blockInsertId: "host-consumer-badge",
  blockTitle: "Host Consumer Badge",
  blockDefaultLabel: "Host badge copy",
  layoutId: "host-consumer-stack",
  layoutTitle: "Host Consumer Stack",
  layoutDefaultText: "Host layout body",
  slideVariantId: "host-consumer-slide",
  slideTitle: "Host Consumer Slide",
  slideDefaultText: "Host slide narrative",
});

export const HOST_SECOND_SURFACE_IDS = Object.freeze({
  packId: "host-multi-surface-pack",
  slideVariantId: "host-consumer-split-slide",
  slideTitle: "Host Consumer Split Slide",
  primaryDefaultText: "Host split primary narrative",
  asideDefaultText: "Host split aside notes",
});

const hostBlockDataSchema = z
  .object({
    label: z.string().min(1),
  })
  .strict();

const hostSlideSettingsSchema = z
  .object({
    tone: z.enum(["calm", "bold"]),
  })
  .strict();

const hostSplitSlideSettingsSchema = z
  .object({
    splitRatio: z.enum(["balanced", "wide-primary"]),
  })
  .strict();

function HostBlockAuthoringView({ node }: NodeViewProps) {
  const label = readFixtureString(node.attrs["data"], "label");
  return (
    <NodeViewWrapper
      data-host-block-authoring={node.type.name}
      data-node-id={String(node.attrs["id"] ?? "")}
    >
      <span>{label ?? HOST_EXTENSION_PACK_IDS.blockDefaultLabel}</span>
    </NodeViewWrapper>
  );
}

function HostBlockRuntimeView({ node }: NodeViewProps) {
  const label = readFixtureString(node.attrs["data"], "label");
  return (
    <NodeViewWrapper
      data-host-block-runtime={node.type.name}
      data-node-id={String(node.attrs["id"] ?? "")}
    >
      <span>{label ?? HOST_EXTENSION_PACK_IDS.blockDefaultLabel}</span>
    </NodeViewWrapper>
  );
}

function HostLayoutAuthoringView({ definition, node }: LayoutComponentProps) {
  return (
    <div
      data-host-layout-authoring={definition?.id ?? String(node.attrs["variant"] ?? "")}
      data-node-id={String(node.attrs["id"] ?? "")}
    >
      <NodeViewContent />
    </div>
  );
}

function HostLayoutRuntimeView({ node, runtimeView }: LayoutRuntimeViewProps) {
  return (
    <div
      data-host-layout-runtime={runtimeView?.id ?? String(node.attrs["variant"] ?? "")}
      data-node-id={String(node.attrs["id"] ?? "")}
    >
      <NodeViewContent />
    </div>
  );
}

function HostSlideAuthoringView(props: SurfaceAuthoringViewProps) {
  const tone = readFixtureString(props.node.attrs["settings"], "tone");
  return (
    <NodeViewWrapper
      className="sc-surface-authoring-node__content"
      data-course-surface-node-view="authoring"
      data-definition={props.variant}
      data-host-slide-authoring={props.definition.id}
      data-host-slide-tone={tone ?? "calm"}
      data-id={String(props.node.attrs["id"] ?? "")}
      data-node="surface"
      data-surface=""
      data-surface-variant={props.variant}
    >
      <NodeViewContent data-surface-content="" />
    </NodeViewWrapper>
  );
}

function HostSlideRuntimeView(props: SurfaceRuntimeViewProps) {
  const tone = readFixtureString(props.node.attrs["settings"], "tone");
  return (
    <NodeViewWrapper
      className="sc-surface-runtime-node__content"
      data-host-slide-runtime={props.definition.id}
      data-host-slide-tone={tone ?? "calm"}
      data-node-id={String(props.node.attrs["id"] ?? "")}
      data-surface-variant={props.variant}
    >
      <NodeViewContent data-surface-content="" />
    </NodeViewWrapper>
  );
}

function HostSplitSlideAuthoringView(props: SurfaceAuthoringViewProps) {
  const splitRatio = readFixtureString(props.node.attrs["settings"], "splitRatio");
  return (
    <NodeViewWrapper
      className="sc-surface-authoring-node__content"
      data-course-surface-node-view="authoring"
      data-definition={props.variant}
      data-host-split-slide-authoring={props.definition.id}
      data-host-split-ratio={splitRatio ?? "balanced"}
      data-id={String(props.node.attrs["id"] ?? "")}
      data-node="surface"
      data-surface=""
      data-surface-variant={props.variant}
    >
      <NodeViewContent data-surface-content="" />
    </NodeViewWrapper>
  );
}

function HostSplitSlideRuntimeView(props: SurfaceRuntimeViewProps) {
  const splitRatio = readFixtureString(props.node.attrs["settings"], "splitRatio");
  return (
    <NodeViewWrapper
      className="sc-surface-runtime-node__content"
      data-host-split-slide-runtime={props.definition.id}
      data-host-split-ratio={splitRatio ?? "balanced"}
      data-node-id={String(props.node.attrs["id"] ?? "")}
      data-surface-variant={props.variant}
    >
      <NodeViewContent data-surface-content="" />
    </NodeViewWrapper>
  );
}

export function createHostBlockCapability(options?: {
  readonly nodeType?: string;
  readonly insertId?: string;
  readonly title?: string;
  readonly defaultLabel?: string;
  readonly beforeRuntimeRender?: () => void;
}): BlockCapability {
  const nodeType = options?.nodeType ?? HOST_EXTENSION_PACK_IDS.blockNodeType;
  const insertId = options?.insertId ?? HOST_EXTENSION_PACK_IDS.blockInsertId;
  const title = options?.title ?? HOST_EXTENSION_PACK_IDS.blockTitle;
  const defaultLabel = options?.defaultLabel ?? HOST_EXTENSION_PACK_IDS.blockDefaultLabel;

  const createBlockNode = (lane: "authoring" | "runtime") =>
    Node.create({
      name: nodeType,
      group: "block",
      atom: true,
      selectable: lane === "authoring",
      addAttributes() {
        return {
          data: {
            default: { label: defaultLabel },
            rendered: false,
          },
        };
      },
      renderHTML({ HTMLAttributes }) {
        return [
          "div",
          {
            ...HTMLAttributes,
            [`data-host-block-${lane}`]: nodeType,
          },
          defaultLabel,
        ];
      },
      addNodeView() {
        return createHostBlockNodeView(
          lane === "authoring"
            ? HostBlockAuthoringView
            : (props) => {
                options?.beforeRuntimeRender?.();
                return <HostBlockRuntimeView {...props} />;
              },
        );
      },
    });

  return {
    definition: defineBlock({
      nodeType,
      title,
      configuration: {
        attr: "data",
        schema: hostBlockDataSchema,
        controls: [],
      },
      documentTree: {
        describe: ({ owner }) => {
          const label = readFixtureString(owner.attrs["data"], "label");
          return { label: label ?? title };
        },
      },
      insert: {
        id: insertId,
        title,
        description: `Insert ${title}`,
        icon: CircleIcon,
        category: "content",
        content: () => ({
          type: nodeType,
          attrs: {
            id: createEmbeddedNodeId(),
            data: { label: defaultLabel },
          },
        }),
      },
    }),
    authoringExtension: createBlockNode("authoring"),
    runtimeExtension: createBlockNode("runtime"),
  };
}

export function createHostLayoutCapability(options?: {
  readonly id?: string;
  readonly title?: string;
  readonly defaultText?: string;
}): LayoutCapability {
  const id = options?.id ?? HOST_EXTENSION_PACK_IDS.layoutId;
  const title = options?.title ?? HOST_EXTENSION_PACK_IDS.layoutTitle;
  const defaultText = options?.defaultText ?? HOST_EXTENSION_PACK_IDS.layoutDefaultText;

  const createSectionJson = (label: string, text: string): JSONContent => ({
    type: "section",
    attrs: {
      id: createEmbeddedNodeId(),
      role: "host-panel",
      label,
      options: {},
    },
    content: [
      {
        type: "layer",
        attrs: {
          id: createEmbeddedNodeId(),
        },
        content: [
          {
            type: "paragraph",
            attrs: {
              id: createEmbeddedNodeId(),
            },
            content: [{ type: "text", text }],
          },
        ],
      },
    ],
  });

  return {
    definition: {
      id,
      title,
      description: `Insert ${title}`,
      icon: CircleIcon,
      category: "layout",
      documentTree: {
        describe: () => ({ label: title }),
      },
      createContent: () => ({
        type: "layout",
        attrs: { id: createEmbeddedNodeId(), variant: id, options: {} },
        content: [createSectionJson("Panel 1", defaultText)],
      }),
      section: {
        label: "Host panel",
        addLabel: "Add host panel",
        compositionSlot: { kind: "direct" },
        create: ({ index }) =>
          createSectionJson(`Panel ${index + 1}`, `${defaultText} ${index + 1}`),
      },
    },
    authoringView: {
      id,
      layout: HostLayoutAuthoringView,
    },
    runtimeView: {
      id,
      component: HostLayoutRuntimeView,
    },
  };
}

export function createHostSlideCapability(options?: {
  readonly id?: string;
  readonly title?: string;
  readonly defaultText?: string;
  readonly catalogueOrder?: number;
}): SurfaceCapability {
  const id = options?.id ?? HOST_EXTENSION_PACK_IDS.slideVariantId;
  const title = options?.title ?? HOST_EXTENSION_PACK_IDS.slideTitle;
  const defaultText = options?.defaultText ?? HOST_EXTENSION_PACK_IDS.slideDefaultText;
  const catalogueOrder = options?.catalogueOrder ?? 9_901;

  return {
    definition: {
      id,
      modes: ["slideshow"],
      title,
      description: `Host-contributed slideshow surface (${title}).`,
      catalogue: {
        section: "content",
        order: catalogueOrder,
        preview: { kind: "slot", role: "content" },
      },
      settingsSchema: hostSlideSettingsSchema,
      structurePolicy: {
        fixedChildren: [{ type: "region", attrs: { role: "main" } }],
        allowRootInsertion: false,
      },
      documentTree: {
        describe: () => ({ label: title }),
      },
      createSurface: ({ surfaceId }) => ({
        type: "surface",
        attrs: {
          id: surfaceId,
          variant: id,
          settings: { tone: "calm" },
        },
        content: [
          {
            type: "region",
            attrs: { role: "main" },
            content: [
              {
                type: "layer",
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: defaultText }],
                  },
                ],
              },
            ],
          },
        ],
      }),
    },
    authoringView: {
      variantId: id,
      component: HostSlideAuthoringView,
    },
    runtimeView: {
      variantId: id,
      component: HostSlideRuntimeView,
    },
  };
}

export function createHostSplitSlideCapability(options?: {
  readonly id?: string;
  readonly title?: string;
  readonly primaryDefaultText?: string;
  readonly asideDefaultText?: string;
  readonly catalogueOrder?: number;
}): SurfaceCapability {
  const id = options?.id ?? HOST_SECOND_SURFACE_IDS.slideVariantId;
  const title = options?.title ?? HOST_SECOND_SURFACE_IDS.slideTitle;
  const primaryDefaultText =
    options?.primaryDefaultText ?? HOST_SECOND_SURFACE_IDS.primaryDefaultText;
  const asideDefaultText = options?.asideDefaultText ?? HOST_SECOND_SURFACE_IDS.asideDefaultText;
  const catalogueOrder = options?.catalogueOrder ?? 9_902;

  return {
    definition: {
      id,
      modes: ["slideshow"],
      title,
      description: `Host-contributed two-region split slideshow surface (${title}).`,
      catalogue: {
        section: "image",
        order: catalogueOrder,
        preview: {
          kind: "row",
          children: [
            { kind: "slot", role: "content" },
            { kind: "slot", role: "panel", emphasis: "quiet" },
          ],
          proportions: [3, 2],
          gap: "small",
        },
      },
      settingsSchema: hostSplitSlideSettingsSchema,
      structurePolicy: {
        fixedChildren: [
          { type: "region", attrs: { role: "primary" } },
          { type: "region", attrs: { role: "aside" } },
        ],
        allowRootInsertion: false,
      },
      documentTree: {
        describe: () => ({ label: title }),
      },
      createSurface: ({ surfaceId }) => ({
        type: "surface",
        attrs: {
          id: surfaceId,
          variant: id,
          settings: { splitRatio: "balanced" },
        },
        content: [
          {
            type: "region",
            attrs: { id: createEmbeddedNodeId(), role: "primary" },
            content: [
              {
                type: "layer",
                attrs: { id: createEmbeddedNodeId() },
                content: [
                  {
                    type: "paragraph",
                    attrs: { id: createEmbeddedNodeId() },
                    content: [{ type: "text", text: primaryDefaultText }],
                  },
                ],
              },
            ],
          },
          {
            type: "region",
            attrs: { id: createEmbeddedNodeId(), role: "aside" },
            content: [
              {
                type: "layer",
                attrs: { id: createEmbeddedNodeId() },
                content: [
                  {
                    type: "paragraph",
                    attrs: { id: createEmbeddedNodeId() },
                    content: [{ type: "text", text: asideDefaultText }],
                  },
                ],
              },
            ],
          },
        ],
      }),
    },
    authoringView: {
      variantId: id,
      component: HostSplitSlideAuthoringView,
    },
    runtimeView: {
      variantId: id,
      component: HostSplitSlideRuntimeView,
    },
  };
}

export function createTestHostExtensionPack(options?: {
  readonly id?: string;
  readonly block?: BlockCapability;
  readonly layout?: LayoutCapability;
  readonly slide?: SurfaceCapability;
  readonly surfaces?: readonly SurfaceCapability[];
}): ScaffoldExtensionPack {
  return defineScaffoldExtensionPack({
    id: options?.id ?? HOST_EXTENSION_PACK_IDS.packId,
    blocks: [options?.block ?? createHostBlockCapability()],
    layouts: [options?.layout ?? createHostLayoutCapability()],
    surfaces: options?.surfaces ?? [options?.slide ?? createHostSlideCapability()],
  });
}

export function createMultiSurfaceHostExtensionPack(options?: {
  readonly id?: string;
}): ScaffoldExtensionPack {
  return createTestHostExtensionPack({
    id: options?.id ?? HOST_SECOND_SURFACE_IDS.packId,
    surfaces: [createHostSlideCapability(), createHostSplitSlideCapability()],
  });
}

export type BrokenSurfaceFactoryKind =
  | "invalid-settings"
  | "fixed-children-mismatch"
  | "wrong-variant";

export function createBrokenSurfaceFactoryHostPack(
  kind: BrokenSurfaceFactoryKind,
): ScaffoldExtensionPack {
  const id = `broken-surface-${kind}`;
  const base = createHostSplitSlideCapability({
    id,
    title: `Broken Surface (${kind})`,
    catalogueOrder: 9_950,
  });

  return defineScaffoldExtensionPack({
    id: `broken-pack-${kind}`,
    surfaces: [
      {
        ...base,
        definition: {
          ...base.definition,
          createSurface: ({ surfaceId }) => {
            const valid = base.definition.createSurface({ surfaceId });
            if (kind === "invalid-settings") {
              return {
                ...valid,
                attrs: { ...valid.attrs, settings: { splitRatio: "unsupported-ratio" } },
              };
            }
            if (kind === "fixed-children-mismatch") {
              return {
                ...valid,
                content: valid.content?.slice(0, 1) ?? [],
              };
            }
            return {
              ...valid,
              attrs: { ...valid.attrs, variant: "some-other-variant" },
            };
          },
        },
      },
    ],
  });
}

export function createBrokenCatalogueCollisionHostPack(): ScaffoldExtensionPack {
  return defineScaffoldExtensionPack({
    id: "broken-catalogue-collision-pack",
    surfaces: [
      createHostSlideCapability({
        id: "host-collision-first",
        title: "Host Collision First",
        catalogueOrder: 9_960,
      }),
      createHostSlideCapability({
        id: "host-collision-second",
        title: "Host Collision Second",
        catalogueOrder: 9_960,
      }),
    ],
  });
}

export function createBrokenReservedNameHostPack(): ScaffoldExtensionPack {
  return defineScaffoldExtensionPack({
    id: "broken-reserved-name-pack",
    blocks: [
      createHostBlockCapability({
        nodeType: "unavailable_block",
        insertId: "host-reserved-unavailable",
        title: "Illegal Reserved Block",
      }),
    ],
  });
}

/**
 * Composes cleanly (Block insert.content() stays dormant during createScaffoldApplication),
 * but produces invalid attrs.data failing configuration.schema when checked creation runs.
 */
export function createBrokenBlockPayloadHostPack(): ScaffoldExtensionPack {
  const base = createHostBlockCapability({
    nodeType: "broken_payload_badge",
    insertId: "broken-payload-badge",
    title: "Broken Payload Badge",
  });

  return defineScaffoldExtensionPack({
    id: "broken-block-payload-pack",
    blocks: [
      {
        ...base,
        definition: defineBlock({
          nodeType: base.definition.nodeType,
          title: base.definition.title,
          ...(base.definition.configuration
            ? { configuration: base.definition.configuration }
            : {}),
          ...(base.definition.documentTree ? { documentTree: base.definition.documentTree } : {}),
          insert: {
            ...requirePresent(base.definition.insert),
            content: () => ({
              type: base.definition.nodeType,
              attrs: {
                id: createEmbeddedNodeId(),
                data: { label: "" },
              },
            }),
          },
        }),
      },
    ],
  });
}

/**
 * Composes cleanly (Layout createContent() stays dormant during createScaffoldApplication),
 * but emits a mismatched layout.attrs.variant when checked creation runs.
 */
export function createBrokenLayoutVariantHostPack(): ScaffoldExtensionPack {
  const base = createHostLayoutCapability({
    id: "broken-variant-layout",
    title: "Broken Variant Layout",
  });

  return defineScaffoldExtensionPack({
    id: "broken-layout-variant-pack",
    layouts: [
      {
        ...base,
        definition: {
          ...base.definition,
          createContent: () => ({
            ...base.definition.createContent(),
            attrs: { id: createEmbeddedNodeId(), variant: "wrong-layout-variant", options: {} },
          }),
        },
      },
    ],
  });
}

export function findJsonNode(
  root: JSONContent | undefined,
  predicate: (node: JSONContent) => boolean,
): JSONContent | undefined {
  if (!root) return undefined;
  const stack: JSONContent[] = [root];
  while (stack.length > 0) {
    const current = requirePresent(stack.pop());
    if (predicate(current)) return current;
    const children = current.content ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(requirePresent(children[index]));
    }
  }
  return undefined;
}

export function collectJsonNodes(
  root: JSONContent | undefined,
  predicate: (node: JSONContent) => boolean,
): JSONContent[] {
  if (!root) return [];
  const matches: JSONContent[] = [];
  const stack: JSONContent[] = [root];
  while (stack.length > 0) {
    const current = requirePresent(stack.pop());
    if (predicate(current)) matches.push(current);
    const children = current.content ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(requirePresent(children[index]));
    }
  }
  return matches;
}

function requirePresent<T>(value: T): NonNullable<T> {
  if (value == null) throw new Error("Expected a fixture value.");
  return value;
}

function readFixtureString(value: unknown, key: string): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const field: unknown = Reflect.get(value, key);
  return typeof field === "string" ? field : undefined;
}
