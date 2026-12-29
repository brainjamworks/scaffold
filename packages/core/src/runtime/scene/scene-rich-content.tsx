import { Fragment, type ReactNode } from "react";

import type {
  PortableSceneRichBlockNodeV1,
  PortableSceneRichDocumentV1,
  PortableSceneRichInlineNodeV1,
  PortableSceneRichMarkV1,
} from "@scaffold/contracts";

import { isSafeExternalMediaUrl } from "@/host/media-policy";

export interface SceneRichContentProps {
  readonly document: PortableSceneRichDocumentV1;
  readonly className?: string;
}

function wrapWithMarks(
  content: ReactNode,
  marks: readonly PortableSceneRichMarkV1[] | undefined,
  keyPrefix: string,
): ReactNode {
  if (!marks || marks.length === 0) return content;

  let node: ReactNode = content;
  for (let index = marks.length - 1; index >= 0; index -= 1) {
    const mark = marks[index];
    if (mark === undefined) throw new Error("Missing mark in validated scene text.");
    const key = `${keyPrefix}-m${index}`;
    switch (mark.type) {
      case "bold":
        node = <strong key={key}>{node}</strong>;
        break;
      case "italic":
        node = <em key={key}>{node}</em>;
        break;
      case "underline":
        node = <u key={key}>{node}</u>;
        break;
      case "code":
        node = <code key={key}>{node}</code>;
        break;
      case "link":
        node = isSafeExternalMediaUrl(mark.attrs.href) ? (
          <a key={key} href={mark.attrs.href} target="_blank" rel="noopener noreferrer">
            {node}
          </a>
        ) : (
          <Fragment key={key}>{node}</Fragment>
        );
        break;
    }
  }
  return node;
}

function renderInlineNodes(
  nodes: readonly PortableSceneRichInlineNodeV1[] | undefined,
  keyPrefix: string,
): ReactNode {
  if (!nodes || nodes.length === 0) return null;
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-i${index}`;
    if (node.type === "hardBreak") {
      return <br key={key} />;
    }
    return <Fragment key={key}>{wrapWithMarks(node.text, node.marks, key)}</Fragment>;
  });
}

function renderBlockNode(node: PortableSceneRichBlockNodeV1, key: string): ReactNode {
  switch (node.type) {
    case "paragraph":
      return <p key={key}>{renderInlineNodes(node.content, key)}</p>;
    case "heading": {
      const children = renderInlineNodes(node.content, key);
      switch (node.attrs.level) {
        case 1:
          return <h1 key={key}>{children}</h1>;
        case 2:
          return <h2 key={key}>{children}</h2>;
        case 3:
          return <h3 key={key}>{children}</h3>;
        case 4:
          return <h4 key={key}>{children}</h4>;
        case 5:
          return <h5 key={key}>{children}</h5>;
        case 6:
          return <h6 key={key}>{children}</h6>;
      }
      break;
    }
    case "bulletList":
      return (
        <ul key={key}>
          {node.content.map((item, itemIndex) => (
            <li key={`${key}-li${itemIndex}`}>
              {item.content.map((child, childIndex) =>
                renderBlockNode(child, `${key}-li${itemIndex}-b${childIndex}`),
              )}
            </li>
          ))}
        </ul>
      );
    case "orderedList":
      return (
        <ol key={key} start={node.attrs?.start}>
          {node.content.map((item, itemIndex) => (
            <li key={`${key}-li${itemIndex}`}>
              {item.content.map((child, childIndex) =>
                renderBlockNode(child, `${key}-li${itemIndex}-b${childIndex}`),
              )}
            </li>
          ))}
        </ol>
      );
    case "blockquote":
      return (
        <blockquote key={key}>
          {node.content.map((child, childIndex) => renderBlockNode(child, `${key}-q${childIndex}`))}
        </blockquote>
      );
  }
}

export function SceneRichContent({ document, className }: SceneRichContentProps) {
  return (
    <div className={className ? `sc-scene__rich-content ${className}` : "sc-scene__rich-content"}>
      {document.content.map((block, index) => renderBlockNode(block, `b${index}`))}
    </div>
  );
}
