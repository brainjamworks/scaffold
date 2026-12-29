import { defineConfiguration } from "./definition";

export function defineConfigurationWithNestedCollection(definition) {
  defineConfiguration({
    ...definition,
    collections: definition.collections.map((collection) => ({
      ...collection,
      fields: [{ kind: "collection", name: "children", label: "Children" }],
    })),
  });
}
