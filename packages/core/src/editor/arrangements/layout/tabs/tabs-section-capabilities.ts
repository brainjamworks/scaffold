import type { ControlCapabilitySetDefinition } from "@/document/control-binding/control-definition";

export const tabsSectionCapabilities = {
  events: [{ type: "selected", label: "Selected" }],
  states: [{ key: "selected", label: "Selected", valueType: { kind: "boolean" } }],
  commands: [{ type: "select", label: "Select" }],
} satisfies ControlCapabilitySetDefinition;
