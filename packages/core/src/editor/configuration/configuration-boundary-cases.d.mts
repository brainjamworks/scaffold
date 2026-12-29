import type {
  ConfigurationDefinition,
  ConfigurationDirectChildCollectionDescriptor,
} from "./definition";

export function defineConfigurationWithNestedCollection(
  definition: ConfigurationDefinition & {
    collections: readonly [ConfigurationDirectChildCollectionDescriptor];
  },
): void;
