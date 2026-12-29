import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  createSizeReader,
  encodings,
  identicalAssets,
  measureConsumer,
  verifyLmsStyles,
} from "./measure-asset-budgets.mjs";

const repo = fileURLToPath(new URL("../", import.meta.url));
const moodleHost = [
  "adapters/moodle/scaffold/amd/build/bootstrap.min.js",
  "adapters/moodle/scaffold/styles.css",
];
const xblockHost = "adapters/xblock/scaffold_xblock/static";
const consumers = {
  playground: {
    directory: "apps/playground/dist",
    entries: { playground: { html: "index.html" } },
  },
  moodle: {
    directory: "adapters/moodle/scaffold/public",
    entries: {
      learner: { html: "moodle-learner-inner.html", outer: "moodle-ui.js", host: moodleHost },
      author: { html: "moodle-inner.html", outer: "moodle-ui.js", host: moodleHost },
    },
  },
  xblock: {
    directory: "adapters/xblock/scaffold_xblock/public",
    entries: {
      student: {
        html: "student-inner.html",
        outer: "student-ui.js",
        host: [`${xblockHost}/student.js`],
      },
      studio: {
        html: "studio-inner.html",
        outer: "studio-ui.js",
        host: [`${xblockHost}/studio.js`, `${xblockHost}/studio-host.css`],
      },
    },
  },
};

// Each tuple is [raw, gzip, Brotli] bytes. See documentation/engineering/asset-budgets.md.
const limits = {
  playground: {
    publicPackage: [15_400_000, 6_750_000, 6_150_000],
    hostPackage: [0, 0, 0],
    entries: {
      playground: {
        eagerJs: [3_900_000, 1_065_000, 840_000],
        lazyJs: [4_000_000, 1_150_000, 960_000],
        eagerCss: [1_750_000, 210_000, 142_000],
        lazyCss: [197_000, 37_000, 32_000],
      },
    },
  },
  moodle: {
    publicPackage: [15_400_000, 6_750_000, 6_150_000],
    hostPackage: [3_400, 1_700, 1_350],
    entries: {
      learner: {
        eagerJs: [3_300_000, 915_000, 735_000],
        lazyJs: [1_840_000, 541_000, 446_000],
        eagerCss: [1_570_000, 171_000, 114_000],
        lazyCss: [0, 0, 0],
      },
      author: {
        eagerJs: [4_200_000, 1_155_000, 930_000],
        lazyJs: [3_700_000, 1_065_000, 885_000],
        eagerCss: [1_765_000, 195_000, 134_000],
        lazyCss: [150_000, 26_000, 22_000],
      },
    },
  },
  xblock: {
    publicPackage: [15_400_000, 6_750_000, 6_175_000],
    hostPackage: [6_100, 2_200, 1_750],
    entries: {
      student: {
        eagerJs: [3_300_000, 922_000, 749_000],
        lazyJs: [1_840_000, 541_000, 446_000],
        eagerCss: [1_570_000, 173_000, 116_000],
        lazyCss: [0, 0, 0],
      },
      studio: {
        eagerJs: [3_915_000, 1_075_000, 866_000],
        lazyJs: [4_000_000, 1_152_000, 962_000],
        eagerCss: [1_720_000, 190_000, 130_000],
        lazyCss: [192_000, 33_000, 29_000],
      },
    },
  },
};

function combined(left, right) {
  return Object.fromEntries(
    encodings.map((encoding) => [encoding, left[encoding] + right[encoding]]),
  );
}

export function checkBudgets(reports) {
  const results = [];
  function check(scope, category, actual, budget) {
    for (const [index, encoding] of encodings.entries()) {
      const bytes = actual[encoding];
      const limit = budget[index];
      results.push({ scope, category, encoding, bytes, limit, pass: bytes <= limit });
    }
  }
  for (const [consumer, report] of Object.entries(reports)) {
    const budget = limits[consumer];
    check(consumer, "publicPackage", report.publicPackage, budget.publicPackage);
    check(consumer, "hostPackage", report.hostPackage, budget.hostPackage);
    for (const [view, entry] of Object.entries(report.entries)) {
      const scope = `${consumer}/${view}`;
      const { eager, lazy } = entry;
      const entryBudget = budget.entries[view];
      check(scope, "eagerJs", eager.js, entryBudget.eagerJs);
      check(scope, "lazyJs", lazy.js, entryBudget.lazyJs);
      check(scope, "eagerCss", eager.css, entryBudget.eagerCss);
      check(scope, "lazyCss", lazy.css, entryBudget.lazyCss);
      // Preserve the original aggregate ceilings when styles move between phases.
      check(
        scope,
        "totalCss",
        combined(eager.css, lazy.css),
        consumer === "playground" ? [1_945_000, 243_000, 169_000] : [1_945_000, 228_000, 157_000],
      );
      check(scope, "fonts", combined(eager.fonts, lazy.fonts), [4_040_000, 3_830_000, 3_800_000]);
      check(
        scope,
        "resources",
        combined(eager.resources, lazy.resources),
        [1_550_000, 492_000, 406_000],
      );
    }
  }
  return results;
}

function main() {
  const { values } = parseArgs({
    options: {
      playground: { type: "string" },
      moodle: { type: "string" },
      xblock: { type: "string" },
    },
  });
  const measure = createSizeReader();
  const reports = {};
  for (const [name, { directory, entries }] of Object.entries(consumers)) {
    const root = values[name] === undefined ? resolve(repo, directory) : resolve(values[name]);
    try {
      reports[name] = measureConsumer(root, entries, { repo, measure });
      if (name !== "playground") verifyLmsStyles(root, reports[name].entries);
    } catch (cause) {
      const detail =
        cause.code === "ENOENT" && cause.path === resolve(root, ".vite/manifest.json")
          ? " Run a production build with vp build --manifest."
          : "";
      throw new Error(`${name} (${root}): ${cause.message}.${detail}`, { cause });
    }
  }
  const checks = checkBudgets(reports);
  process.stdout.write(
    JSON.stringify(
      { consumers: reports, identicalAssets: identicalAssets(reports), checks },
      null,
      2,
    ) + "\n",
  );
  for (const { scope, category, encoding, bytes, limit } of checks.filter((check) => !check.pass)) {
    console.error(
      `${scope} ${category} ${encoding}: ${bytes} bytes exceeds ${limit} by ${bytes - limit}`,
    );
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`Asset budgets: ${error.message}`);
    process.exitCode = 1;
  }
}
