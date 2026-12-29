// @vitest-environment jsdom

import { generatedAuthoringTransformCases } from "./testing/generated-authoring-transforms";

generatedAuthoringTransformCases([
  { shape: "direct", seed: 19 },
  { shape: "direct", seed: 203 },
  { shape: "direct", seed: 17 },
  { shape: "child", seed: 47 },
  { shape: "child", seed: 401 },
  { shape: "child", seed: 5 },
  { shape: "direct", seed: 2 },
  { shape: "child", seed: 4 },
]);
