// @vitest-environment happy-dom

import "@testing-library/jest-dom/vitest";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Node } from "@tiptap/core";
import { EditorContent, NodeViewContent, NodeViewWrapper, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, expect, it } from "vite-plus/test";

import { createHostBlockNodeView } from "./create-host-block-node-view";

afterEach(cleanup);

it("keeps the authored child DOM mounted in a failed Block and returns it on retry", async () => {
  const defect = new Error("Private host defect");
  const caught: unknown[] = [];
  let fail = true;
  const HostBlock = Node.create({
    name: "hostBlock",
    group: "block",
    content: "paragraph+",
    renderHTML: () => ["div", 0],
    addNodeView: () =>
      createHostBlockNodeView(function HostView() {
        if (fail) throw defect;
        return (
          <NodeViewWrapper data-testid="host-view">
            <NodeViewContent />
          </NodeViewWrapper>
        );
      }),
  });

  function AuthoringEditor() {
    const editor = useEditor({
      extensions: [StarterKit, HostBlock],
      content: {
        type: "doc",
        content: [
          {
            type: "hostBlock",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Authored child" }] }],
          },
          { type: "paragraph", content: [{ type: "text", text: "Authored sibling" }] },
        ],
      },
    });
    return <EditorContent editor={editor} />;
  }

  render(<AuthoringEditor />, {
    onCaughtError: (error) => {
      caught.push(error);
    },
  });
  expect(await screen.findByRole("alert")).toHaveTextContent("This block could not be displayed.");
  expect(caught).toContain(defect);
  const child = screen.getByText("Authored child");
  expect(child.closest("[data-node-view-content]")).toBeInTheDocument();
  expect(screen.getByText("Authored sibling")).toBeInTheDocument();

  fail = false;
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByTestId("host-view")).toContainElement(child);
  expect(screen.queryByRole("alert")).toBeNull();
});
