import { Schema } from "@tiptap/pm/model";

export function movementNodeFixture(name: string, id?: string, childCount = 0) {
  const schema = new Schema({
    nodes: {
      doc: { content: "fixture_child*" },
      text: {},
      fixture_child: {},
      [name]: { attrs: { id: { default: null } }, content: "fixture_child*" },
    },
  });
  const children = Array.from({ length: childCount }, () => schema.node("fixture_child"));
  return schema.node(name, { id: id ?? null }, children);
}
