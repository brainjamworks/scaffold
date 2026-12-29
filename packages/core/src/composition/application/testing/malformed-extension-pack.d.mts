import type {
  ScaffoldExtensionPack,
  ScaffoldExtensionPackInput,
} from "../create-scaffold-application";

export function defineMalformedExtensionPack(
  definePack: (input: ScaffoldExtensionPackInput) => ScaffoldExtensionPack,
  input: { id: string } & (
    | { blocks: readonly [unknown] }
    | { layouts: readonly [unknown] }
    | { surfaces: readonly [unknown] }
  ),
): ScaffoldExtensionPack;
