export function addItemWithMalformedIdentity(builder, input) {
  builder.addItem({
    ...input,
    item: { ...input.item, id: "invalid" },
    location: { ...input.location, id: "invalid" },
  });
}

export function appendDuplicateRoot(snapshot) {
  snapshot.roots.push(snapshot.roots[0]);
}
