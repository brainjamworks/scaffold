import { adapterLearnerEntries } from "./architecture-adapter-entries.cjs";

const core = "packages/core/src/";
const publicRuntime = `${core}entrypoints/runtime.ts`;
const runtimeComposition = "composition/runtime/scaffold-runtime-composition.ts";
const runtimeExtensionFactory = "composition/runtime/create-runtime-composition.ts";

const requiredCoreDependencies = [
  [
    "extensions-entrypoint-reaches-application",
    "entrypoints/extensions.ts",
    "composition/application/create-scaffold-application.ts",
  ],
  [
    "runtime-entrypoint-reaches-learner-app",
    "entrypoints/runtime.ts",
    "runtime/app/ScaffoldLearnerApp.tsx",
  ],
  ["runtime-entrypoint-reaches-runtime-composition", "entrypoints/runtime.ts", runtimeComposition],
  [
    "runtime-composition-reaches-block-runtime-bindings",
    runtimeComposition,
    "editor/blocks/runtime-block-extensions.ts",
  ],
  [
    "renderer-factory-reaches-base-extensions",
    runtimeExtensionFactory,
    "composition/model/create-document-composition.ts",
  ],
  [
    "renderer-factory-reaches-surface-runtime-extension",
    runtimeExtensionFactory,
    "editor/surfaces/runtime/nodes/surface-runtime-node.tsx",
  ],
  [
    "renderer-factory-reaches-semantic-document-extension",
    runtimeExtensionFactory,
    "runtime/foundation/runtime-semantic-document.ts",
  ],
  [
    "application-reaches-authoring-composition",
    "composition/application/create-scaffold-application.ts",
    "composition/authoring/scaffold-authoring-composition.ts",
  ],
  [
    "application-reaches-runtime-composition",
    "composition/application/create-scaffold-application.ts",
    "composition/runtime/scaffold-runtime-composition.ts",
  ],
  [
    "learner-app-mounts-runtime-app",
    "runtime/app/ScaffoldLearnerApp.tsx",
    "runtime/app/ScaffoldRuntimeApp.tsx",
  ],
  [
    "learner-runtime-app-mounts-runtime-host",
    "runtime/app/ScaffoldRuntimeApp.tsx",
    "runtime/app/ContentRuntimeHost.tsx",
  ],
  [
    "runtime-host-reaches-page-rendering",
    "runtime/app/ContentRuntimeHost.tsx",
    "runtime/players/page/PagePlayer.tsx",
  ],
  [
    "runtime-host-reaches-slideshow-rendering",
    "runtime/app/ContentRuntimeHost.tsx",
    "runtime/players/slideshow/SlideshowPlayer.tsx",
  ],
  [
    "runtime-host-reaches-document-renderer",
    "runtime/app/ContentRuntimeHost.tsx",
    "runtime/renderer/CourseDocumentRuntimeRenderer.tsx",
  ],
  [
    "document-renderer-reaches-runtime-composition",
    "runtime/renderer/CourseDocumentRuntimeRenderer.tsx",
    "composition/runtime/create-runtime-composition.ts",
  ],
  [
    "runtime-host-installs-assessment-provider",
    "runtime/app/ContentRuntimeHost.tsx",
    "runtime/assessment/AssessmentRuntimeProvider.tsx",
  ],
  [
    "assessment-provider-reaches-assessment-lifecycle",
    "runtime/assessment/AssessmentRuntimeProvider.tsx",
    "runtime/assessment/assessment-store.ts",
  ],
  [
    "slideshow-player-binds-surface-runtime",
    "runtime/players/slideshow/SlideshowPlayer.tsx",
    "runtime/players/slideshow/use-slideshow-surface-runtime.ts",
  ],
  [
    "slideshow-surface-runtime-reaches-playback-composition",
    "runtime/players/slideshow/use-slideshow-surface-runtime.ts",
    "runtime/players/slideshow/slideshow-surface-runtime-composition.ts",
  ],
  [
    "slideshow-surface-runtime-reaches-semantic-document",
    "runtime/players/slideshow/use-slideshow-surface-runtime.ts",
    "runtime/foundation/runtime-semantic-document.ts",
  ],
  [
    "slideshow-composition-reaches-playback-session",
    "runtime/players/slideshow/slideshow-surface-runtime-composition.ts",
    "runtime/presentation/presentation-playback-session.ts",
  ],
  [
    "slideshow-session-reaches-playback-clock",
    "runtime/presentation/presentation-playback-session.ts",
    "runtime/presentation/presentation-playback-machine.ts",
  ],
  [
    "semantic-document-reaches-layer-runtime",
    "runtime/foundation/runtime-semantic-document.ts",
    "runtime/presentation/presentation-layer-runtime.ts",
  ],
];

const requiredDependencies = [
  ...requiredCoreDependencies.map(([rule, from, to]) => [rule, core + from, core + to]),
  ...adapterLearnerEntries.flatMap(({ adapter, inner, outer, frame }) => [
    [`${adapter}-learner-inner-reaches-core-runtime`, inner, publicRuntime],
    [`${adapter}-learner-outer-reaches-frame-bootstrap`, outer, frame],
  ]),
];

const workspaceSource = /^(?:packages|apps|adapters)\//;
const testSupport =
  /(?:^|\/)(?:__tests__|tests?|fixtures?|testing|test-support|__fixtures__)(?:\/|$)|\.(?:test|spec|test-harness)\.[^/]+$/;

// This is module reachability. Runtime calls, installed extension values, and
// host-provided frame URLs still require behavioral coverage.
export function checkRequiredPaths(modules) {
  const graph = new Map(
    modules
      .filter(
        ({ source, couldNotResolve }) =>
          workspaceSource.test(source) && !testSupport.test(source) && !couldNotResolve,
      )
      .map(({ source, dependencies }) => [
        source,
        dependencies
          .filter(
            ({ couldNotResolve, dependencyTypes, preCompilationOnly }) =>
              !couldNotResolve && !preCompilationOnly && !dependencyTypes.includes("type-only"),
          )
          .map(({ resolved }) => resolved),
      ]),
  );
  const reachableBySource = new Map();
  const failures = [];

  for (const [rule, from, to] of requiredDependencies) {
    const missing = [from, to].filter((source) => !graph.has(source));
    if (missing.length) {
      failures.push(`error ${rule}: missing source module(s) ${missing.join(", ")}`);
      continue;
    }

    if (!reachableBySource.has(from)) {
      const reached = new Set([from]);
      // Set iteration also visits newly added modules and terminates on cycles.
      for (const source of reached) {
        for (const target of graph.get(source)) {
          if (graph.has(target)) reached.add(target);
        }
      }
      reachableBySource.set(from, reached);
    }

    if (!reachableBySource.get(from).has(to)) {
      failures.push(`error ${rule}: no executable path from ${from} to ${to}`);
    }
  }
  return failures;
}
