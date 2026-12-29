import { normalizeControlDefinition } from "./control-definition";

// Exercise the runtime validation that protects callers outside TypeScript.
export function normalizeMalformedControlDefinition(definition) {
  normalizeControlDefinition(definition);
}
