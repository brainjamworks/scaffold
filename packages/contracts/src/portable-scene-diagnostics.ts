import type {
  PortableSceneActionKind,
  PortableSceneCompletionRuleKind,
  PortableSceneConditionKind,
  PortableSceneMotionProperty,
  PortableSceneObjectKind,
  PortableScenePathCommandKind,
  PortableSceneStateVariableKind,
  PortableSceneTriggerEventKind,
} from "./portable-scene-schema";

export type PortableScenePathSegment = string | number;

export type ExecutableContentReason =
  | "script-tag"
  | "event-handler-attribute"
  | "unsafe-url-scheme"
  | "raw-html-markup"
  | "raw-svg-markup"
  | "disallowed-content-node"
  | "disallowed-content-mark";

export type UnboundedGeometryAxis =
  | "stage-width"
  | "stage-height"
  | "x"
  | "y"
  | "width"
  | "height"
  | "radius"
  | "stroke-width"
  | "opacity"
  | "scale"
  | "points"
  | "commands";

export type DuplicateIdScope =
  | "scene"
  | "object"
  | "content-node"
  | "state-variable"
  | "trigger"
  | "motion-track"
  | "reading-order"
  | "group-child"
  | "emphasized-object";

export type OrphanTargetKind = "scene" | "object" | "content-node" | "state-variable";

export type MissingAlternativeSubjectKind =
  | "scene"
  | "image"
  | "audio"
  | "object"
  | "interactive-object";

export type MissingAlternativeKind =
  | "accessible-name"
  | "accessible-description"
  | "image-alt"
  | "audio-transcript"
  | "reading-order-entry"
  | "non-decorative-interactive";

export type PortableSceneDiagnostic =
  | {
      readonly code: "invalid-input-type";
      readonly path: readonly PortableScenePathSegment[];
      readonly expected: string;
      readonly actual: string;
    }
  | {
      readonly code: "unsupported-schema-version";
      readonly path: readonly PortableScenePathSegment[];
      readonly expectedVersion: number;
      readonly actualVersion: unknown;
    }
  | {
      readonly code: "unknown-property";
      readonly path: readonly PortableScenePathSegment[];
      readonly property: string;
    }
  | {
      readonly code: "unknown-object-kind";
      readonly path: readonly PortableScenePathSegment[];
      readonly objectId: string | null;
      readonly objectKind: string;
      readonly allowedObjectKinds: readonly PortableSceneObjectKind[];
    }
  | {
      readonly code: "unknown-path-command";
      readonly path: readonly PortableScenePathSegment[];
      readonly objectId: string | null;
      readonly commandKind: string;
      readonly allowedCommandKinds: readonly PortableScenePathCommandKind[];
    }
  | {
      readonly code: "unknown-trigger-event";
      readonly path: readonly PortableScenePathSegment[];
      readonly triggerId: string | null;
      readonly eventKind: string;
      readonly allowedEventKinds: readonly PortableSceneTriggerEventKind[];
    }
  | {
      readonly code: "unknown-condition";
      readonly path: readonly PortableScenePathSegment[];
      readonly triggerId: string | null;
      readonly conditionKind: string;
      readonly allowedConditionKinds: readonly PortableSceneConditionKind[];
    }
  | {
      readonly code: "unknown-action";
      readonly path: readonly PortableScenePathSegment[];
      readonly triggerId: string | null;
      readonly actionKind: string;
      readonly allowedActionKinds: readonly PortableSceneActionKind[];
    }
  | {
      readonly code: "unknown-completion-rule";
      readonly path: readonly PortableScenePathSegment[];
      readonly ruleKind: string;
      readonly allowedRuleKinds: readonly PortableSceneCompletionRuleKind[];
    }
  | {
      readonly code: "unknown-motion-property";
      readonly path: readonly PortableScenePathSegment[];
      readonly trackId: string | null;
      readonly property: string;
      readonly allowedProperties: readonly PortableSceneMotionProperty[];
    }
  | {
      readonly code: "executable-content";
      readonly path: readonly PortableScenePathSegment[];
      readonly reason: ExecutableContentReason;
      readonly snippet: string;
    }
  | {
      readonly code: "unbounded-geometry";
      readonly path: readonly PortableScenePathSegment[];
      readonly objectId: string | null;
      readonly axis: UnboundedGeometryAxis;
      readonly value: number;
      readonly min: number;
      readonly max: number;
    }
  | {
      readonly code: "group-cycle";
      readonly path: readonly PortableScenePathSegment[];
      readonly cycleObjectIds: readonly string[];
    }
  | {
      readonly code: "multiple-group-parents";
      readonly path: readonly PortableScenePathSegment[];
      readonly objectId: string;
      readonly parentGroupIds: readonly [string, string];
    }
  | {
      readonly code: "duplicate-id";
      readonly path: readonly PortableScenePathSegment[];
      readonly id: string;
      readonly scope: DuplicateIdScope;
      readonly firstPath: readonly PortableScenePathSegment[];
    }
  | {
      readonly code: "orphan-target";
      readonly path: readonly PortableScenePathSegment[];
      readonly targetKind: OrphanTargetKind;
      readonly targetId: string;
      readonly referencedBy: string;
    }
  | {
      readonly code: "missing-alternative";
      readonly path: readonly PortableScenePathSegment[];
      readonly subjectKind: MissingAlternativeSubjectKind;
      readonly subjectId: string;
      readonly missing: MissingAlternativeKind;
    }
  | {
      readonly code: "state-type-mismatch";
      readonly path: readonly PortableScenePathSegment[];
      readonly variableId: string;
      readonly expectedKind: PortableSceneStateVariableKind;
      readonly actualValue: unknown;
    }
  | {
      readonly code: "invalid-value";
      readonly path: readonly PortableScenePathSegment[];
      readonly expected: string;
      readonly detail: string;
    };

export type PortableSceneValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly diagnostics: readonly PortableSceneDiagnostic[] };

const SCRIPT_TAG_PATTERN = /<\/?script(?:\s+[^<>]*)?\/?>/i;
const RAW_SVG_TAG_PATTERN =
  /<\/?(?:svg|path|g|circle|ellipse|rect|polygon|polyline|line|defs|use|symbol|foreignObject|animate|animateTransform|set|filter|fe[A-Za-z]+)(?:\s+[^<>]*)?\/?>/i;
const EVENT_HANDLER_ATTR_PATTERN =
  /\bon(?:abort|blur|change|click|dblclick|error|focus|input|keydown|keypress|keyup|load|mousedown|mouseenter|mouseleave|mousemove|mouseout|mouseover|mouseup|pointerdown|pointerup|reset|scroll|select|submit|toggle|touchstart|wheel)\s*=/i;
const RAW_HTML_TAG_PATTERN = /<!--[\s\S]*?-->|<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s+[^<>]*)?\/?>/;
export const UNSAFE_URL_SCHEME_PATTERN = /^(?:javascript|vbscript|data|file|blob):/i;

const SCRIPT_PROPERTY_KEYS = new Set([
  "script",
  "scripts",
  "code",
  "eval",
  "expression",
  "javascript",
  "js",
]);
const EVENT_HANDLER_PROPERTY_KEYS = new Set([
  "handler",
  "onclick",
  "onClick",
  "onload",
  "onLoad",
  "onerror",
  "onError",
  "onmouseover",
  "onMouseOver",
  "onfocus",
  "onFocus",
]);
const HTML_PROPERTY_KEYS = new Set([
  "html",
  "rawHtml",
  "rawHTML",
  "innerHTML",
  "outerHTML",
  "dangerouslySetInnerHTML",
  "markup",
]);
const SVG_PROPERTY_KEYS = new Set(["svg", "rawSvg", "rawSVG", "svgMarkup", "pathD", "d"]);
export const PROTO_POLLUTION_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function describeRuntimeType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "object") {
    const constructorName = (value as { constructor?: { name?: string } }).constructor?.name;
    return constructorName ? `object(${constructorName})` : "object";
  }
  return typeof value;
}

export function snippetOf(value: string): string {
  return value.length <= 80 ? value : `${value.slice(0, 77)}...`;
}

export function detectExecutableTextReason(text: string): ExecutableContentReason | null {
  if (SCRIPT_TAG_PATTERN.test(text)) return "script-tag";
  if (RAW_SVG_TAG_PATTERN.test(text)) return "raw-svg-markup";
  if (EVENT_HANDLER_ATTR_PATTERN.test(text)) return "event-handler-attribute";
  if (RAW_HTML_TAG_PATTERN.test(text)) return "raw-html-markup";
  if (UNSAFE_URL_SCHEME_PATTERN.test(text.trim())) return "unsafe-url-scheme";
  return null;
}

export function classifyExecutablePropertyKey(key: string): ExecutableContentReason | null {
  if (SCRIPT_PROPERTY_KEYS.has(key)) return "script-tag";
  if (EVENT_HANDLER_PROPERTY_KEYS.has(key)) return "event-handler-attribute";
  if (HTML_PROPERTY_KEYS.has(key)) return "raw-html-markup";
  if (SVG_PROPERTY_KEYS.has(key)) return "raw-svg-markup";
  return null;
}

export function getAtPath(root: unknown, path: readonly PortableScenePathSegment[]): unknown {
  let current: unknown = root;
  for (const segment of path) {
    if (current === null || typeof current !== "object") {
      return undefined;
    }
    if (Array.isArray(current)) {
      if (typeof segment !== "number") return undefined;
      current = current[segment];
    } else if (Object.hasOwn(current, segment)) {
      current = Reflect.get(current, segment);
    } else {
      return undefined;
    }
  }
  return current;
}

export function pathKey(path: readonly PortableScenePathSegment[]): string {
  return JSON.stringify(path);
}

export function formatPortableSceneDiagnostic(diagnostic: PortableSceneDiagnostic): string {
  switch (diagnostic.code) {
    case "invalid-input-type":
      return `Expected ${diagnostic.expected}, received ${diagnostic.actual}.`;
    case "unsupported-schema-version":
      return `Unsupported portable scene schemaVersion "${String(diagnostic.actualVersion)}" (expected ${diagnostic.expectedVersion}).`;
    case "unknown-property":
      return `Unknown property "${diagnostic.property}" is not allowed in the closed portable scene schema.`;
    case "unknown-object-kind":
      return `Unknown scene object kind "${diagnostic.objectKind}".`;
    case "unknown-path-command":
      return `Unknown path command kind "${diagnostic.commandKind}".`;
    case "unknown-trigger-event":
      return `Unknown trigger event kind "${diagnostic.eventKind}".`;
    case "unknown-condition":
      return `Unknown trigger condition kind "${diagnostic.conditionKind}".`;
    case "unknown-action":
      return `Unknown trigger action kind "${diagnostic.actionKind}".`;
    case "unknown-completion-rule":
      return `Unknown completion rule kind "${diagnostic.ruleKind}".`;
    case "unknown-motion-property":
      return `Unknown motion track property "${diagnostic.property}".`;
    case "executable-content":
      return `Disallowed executable or markup content (${diagnostic.reason}): "${diagnostic.snippet}".`;
    case "unbounded-geometry":
      return `Unbounded geometry on ${diagnostic.axis}: ${diagnostic.value} outside [${diagnostic.min}, ${diagnostic.max}].`;
    case "group-cycle":
      return `Group hierarchy cycle detected: ${diagnostic.cycleObjectIds.join(" -> ")}.`;
    case "multiple-group-parents":
      return `Object "${diagnostic.objectId}" belongs to multiple parent groups (${diagnostic.parentGroupIds.join(", ")}).`;
    case "duplicate-id":
      return `Duplicate ${diagnostic.scope} ID "${diagnostic.id}".`;
    case "orphan-target":
      return `Orphan ${diagnostic.targetKind} target "${diagnostic.targetId}" referenced by ${diagnostic.referencedBy}.`;
    case "missing-alternative":
      return `Missing accessibility alternative (${diagnostic.missing}) for ${diagnostic.subjectKind} "${diagnostic.subjectId}".`;
    case "state-type-mismatch":
      return `State variable "${diagnostic.variableId}" expects ${diagnostic.expectedKind} value.`;
    case "invalid-value":
      return diagnostic.detail;
  }
}
