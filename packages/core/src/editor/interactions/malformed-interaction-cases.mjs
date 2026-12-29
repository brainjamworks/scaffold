// JavaScript callers can submit values outside the TypeScript API contract.
export function setInvalidHorizontalAlignment(port, editor, target) {
  return port.setHorizontal(editor, target, "top");
}

export function projectInvalidAuthoringFrame(project, state) {
  return project(state, {
    definition: null,
    frameKind: "field",
    id: "block-a",
    nodeType: null,
  });
}
