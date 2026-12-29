// These built entrypoints are also the roots of the type-inclusive learner rules.
// Moodle's shared outer shell must be safe for either lane. Each outer shell
// loads its inner HTML by a host-provided URL, outside the JS dependency graph.
exports.adapterLearnerEntries = [
  {
    adapter: "moodle",
    outerKey: "moodle-ui",
    outer: "adapters/moodle/frontend/src/moodle-entry.tsx",
    frame: "adapters/moodle/frontend/src/outer/create-isolated-scaffold-frame.ts",
    innerKey: "moodle-learner-inner",
    html: "adapters/moodle/moodle-learner-inner.html",
    inner: "adapters/moodle/frontend/src/inner/moodle-learner-inner-entry.tsx",
  },
  {
    adapter: "xblock",
    outerKey: "student-ui",
    outer: "adapters/xblock/frontend/src/student-entry.ts",
    frame: "adapters/xblock/frontend/src/outer/create-isolated-scaffold-frame.ts",
    innerKey: "student-inner",
    html: "adapters/xblock/student-inner.html",
    inner: "adapters/xblock/frontend/src/inner/student-inner-entry.tsx",
  },
];
