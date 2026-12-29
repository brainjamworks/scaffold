import { defineConfig } from "vite-plus";
import { lintRules } from "./scripts/lint-rules";

const coreSourceRestrictedImportPaths = [
  {
    name: "@tiptap/pm/state",
    importNames: ["AllSelection", "NodeSelection", "TextSelection"],
    message: "Raw ProseMirror selection classes belong to packages/core/src/editor/selection.",
  },
  {
    name: "@phosphor-icons/react",
    importNames: ["*"],
    message: "Import Phosphor icons and types by name, not as a namespace.",
  },
];

export default defineConfig({
  check: {
    fmt: false,
  },
  fmt: {
    ignorePatterns: ["adapters/moodle/scaffold/amd/build/**"],
    overrides: [
      {
        files: ["adapters/moodle/scaffold/amd/src/bootstrap.js"],
        options: { tabWidth: 4, bracketSpacing: false },
      },
      {
        files: ["adapters/moodle/scaffold/styles.css"],
        options: { tabWidth: 4 },
      },
    ],
  },
  lint: {
    plugins: ["typescript", "react"],
    jsPlugins: ["./scripts/scaffold-lint-plugin.mjs"],
    options: {
      reportUnusedDisableDirectives: "warn",
      typeAware: true,
      typeCheck: true,
    },
    rules: lintRules,
    overrides: [
      {
        files: [
          "packages/*/src/**/*.{ts,tsx}",
          "apps/*/src/**/*.{ts,tsx}",
          "adapters/*/frontend/src/**/*.{ts,tsx}",
        ],
        excludeFiles: [
          "**/*.{test,spec}.{ts,tsx}",
          "**/{__tests__,testing}/**",
          "**/*.test-harness.{ts,tsx}",
        ],
        rules: {
          "scaffold/no-placeholder-throw": "warn",
          "scaffold/no-direct-fallible-unwrap": "warn",
          "scaffold/no-fake-control-binding": "warn",
        },
      },
      {
        files: ["packages/core/src/editor/shell/**/*.{ts,tsx}"],
        excludeFiles: [
          "**/*.{test,spec}.{ts,tsx}",
          "**/{__tests__,testing}/**",
          "**/*.test-harness.{ts,tsx}",
        ],
        rules: {
          "scaffold/use-checked-structural-edit": "warn",
        },
      },
      {
        files: ["packages/core/src/**/*.{ts,tsx}"],
        excludeFiles: [
          "packages/core/src/**/*.{test,spec}.{ts,tsx}",
          "packages/core/src/**/__tests__/**",
        ],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              paths: coreSourceRestrictedImportPaths,
            },
          ],
        },
      },
      {
        files: ["packages/core/src/editor/selection/**/*.{ts,tsx}"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              paths: [
                {
                  name: "@phosphor-icons/react",
                  importNames: ["*"],
                  message: "Import Phosphor icons and types by name, not as a namespace.",
                },
              ],
            },
          ],
        },
      },
      {
        files: [
          "packages/core/src/editor/blocks/assessment/**/*.{ts,tsx}",
          "packages/core/src/editor/assessment/shared/chrome/**/*.{ts,tsx}",
        ],
        excludeFiles: [
          "packages/core/src/**/*.{test,spec}.{ts,tsx}",
          "packages/core/src/**/__tests__/**",
        ],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              paths: [
                ...coreSourceRestrictedImportPaths,
                {
                  name: "@/host/providers/ScaffoldServicesProvider",
                  importNames: ["useAssessmentPort"],
                  message:
                    "Assessment blocks access the assessment port through the runtime facade.",
                },
              ],
              patterns: [
                {
                  group: ["@/runtime/assessment", "@/runtime/assessment/**"],
                  allowTypeImports: true,
                  message:
                    "Assessment block runtime values belong behind the shared assessment runtime bridge.",
                },
              ],
            },
          ],
        },
      },
      {
        files: ["packages/core/src/ui/components/app/**/*.{ts,tsx}"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              paths: coreSourceRestrictedImportPaths,
              patterns: [
                {
                  regex:
                    "^(?:@/ui/components/course|@/theme/course|(?:\\.\\./)+course|(?:\\.\\./)+theme/course)(?:/|$)",
                  message:
                    "App components must not import Course components or Course theme configuration.",
                },
              ],
            },
          ],
        },
      },
      {
        files: ["packages/core/src/ui/components/course/**/*.{ts,tsx}"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              paths: coreSourceRestrictedImportPaths,
              patterns: [
                {
                  regex:
                    "^(?:@/ui/components/app|@/theme/app|(?:\\.\\./)+app|(?:\\.\\./)+theme/app)(?:/|$)",
                  message:
                    "Course components must not import App components or App theme configuration.",
                },
              ],
            },
          ],
        },
      },
      {
        files: [
          "packages/core/src/ui/accessibility/**/*.{ts,tsx}",
          "packages/core/src/ui/icons/**/*.{ts,tsx}",
          "packages/core/src/ui/overlays/**/*.{ts,tsx}",
        ],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              paths: coreSourceRestrictedImportPaths,
              patterns: [
                {
                  regex:
                    "^(?:@/ui/components/(?:app|course)|@/theme/(?:app|course)|(?:\\.\\./)+(?:components/(?:app|course)|theme/(?:app|course)))(?:/|$)",
                  message:
                    "Neutral UI infrastructure must not import owner components or owner-specific theme configuration.",
                },
                {
                  group: ["@radix-ui/themes", "@radix-ui/themes/**"],
                  message: "Neutral UI infrastructure must not import Radix Themes presentation.",
                },
              ],
            },
          ],
        },
      },
    ],
  },
  staged: {
    "*.{js,jsx,ts,tsx,mjs,cjs}": "vp check --fix",
  },
  run: {
    tasks: {
      doctor: {
        command: "vp exec -c 'vp --version && node --version && pnpm --version'",
        cache: false,
      },
      "verify:docs": "vp fmt '**/*.md' .github/ISSUE_TEMPLATE --check",
      "verify:fmt": "vp fmt --check",
      "verify:lint": {
        command: "vp lint",
        dependsOn: ["verify:build"],
      },
      "verify:types": {
        command:
          "mkdir -p .tmp && vp check --no-fmt --no-lint > .tmp/vp-verify-types.log && tail -n 1 .tmp/vp-verify-types.log",
        dependsOn: ["verify:build"],
      },
      "verify:static": {
        command:
          "vp run verify:fmt && vp run --ignore-depends-on verify:lint && vp run --ignore-depends-on verify:types",
        dependsOn: ["verify:build"],
      },
      "verify:architecture": {
        command:
          "vp exec node --test scripts/drag-architecture.test.mjs scripts/mounted-capability-boundary.test.mjs scripts/product-boundary.test.mjs && vp exec node scripts/verify-architecture.mjs",
        cache: false,
      },
      "check:guards": {
        command: "vp exec node scripts/check-guards.mjs",
        cache: false,
      },
      "verify:agent": "vp exec node scripts/verify-agent.mjs",
      "verify:artifacts":
        "vp exec node scripts/generate-third-party-notices.mjs --check && vp run @scaffold/contracts#check:assessment-schema && vp run @scaffold/contracts#check:learner-activity-schema && vp run @scaffold/adapter-xblock#check:assessment-artifacts && vp run @scaffold/adapter-xblock#check:learner-activity-artifact && vp run @scaffold/adapter-moodle#check:assessment-artifacts && vp run @scaffold/adapter-moodle#check:learner-activity-artifact",
      "verify:tooling":
        "vp exec node --test scripts/asset-budgets.test.mjs scripts/guard-css.test.mjs scripts/guard-policy.test.mjs scripts/dependency-cruiser.test.mjs scripts/lint-config.test.mjs scripts/repository-metadata.test.mjs scripts/capture-functional-scenario.test.mjs scripts/contracts-schema-artifacts.test.mjs scripts/generate-third-party-notices.test.mjs scripts/prepare-release-candidate.test.mjs scripts/publish-pypi-workflow.test.mjs scripts/release-workflow.behavior.test.mjs scripts/release-workflow.test.mjs scripts/ci-workflow.test.mjs scripts/verify-agent.test.mjs",
      "verify:unit": "vp run -r test",
      "verify:build": "vp run -r build",
      "verify:assets": {
        dependsOn: ["verify:build"],
        command: "vp exec node scripts/verify-asset-budgets.mjs",
        cache: false,
      },
      "verify:release": {
        command:
          "vp run verify:static && vp run verify:architecture && vp run verify:artifacts && vp run verify:tooling && vp run verify:unit && vp run verify:assets",
        cache: false,
      },
      "dev:playground": {
        command:
          "vp run --filter @scaffold/core... --filter @scaffold/grading... build && vp run -t --parallel @scaffold/playground#dev",
        cache: false,
      },
      "report:xblock:bundle": "vp exec node scripts/report-xblock-bundle.mjs",
      "report:xblock:css": "vp exec node scripts/report-xblock-css.mjs",
    },
  },
});
