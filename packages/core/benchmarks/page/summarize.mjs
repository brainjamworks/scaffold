import { readFileSync } from "node:fs";

const path = process.argv[2];
if (!path) throw new Error("Usage: node summarize.mjs <profile log>");

const lines = readFileSync(path, "utf8").split(/\r?\n/);
function records(marker) {
  return lines
    .filter((line) => line.startsWith(marker + " "))
    .map((line) => JSON.parse(line.slice(marker.length + 1)));
}

function nearestRank(values, percentile) {
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.ceil(percentile * ordered.length) - 1].toFixed(2);
}

function histogram(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts]
    .sort(([a], [b]) => a - b)
    .map(([value, count]) => (counts.size === 1 ? String(value) : `${value}×${count}`))
    .join(", ");
}

const environments = records("PAGE_ENV");
if (environments.length !== 1) throw new Error("Expected one browser environment");
const [environment] = environments;
const fixtures = records("PAGE_FIXTURE");
const samples = records("PAGE_SAMPLE");
const steps = ["startup", "outlineOpen", "typing", "selection", "insertion", "outlineClose"];
if (
  fixtures.length !== 3 ||
  new Set(fixtures.map((fixture) => fixture.paragraphs)).size !== fixtures.length ||
  !Number.isInteger(environment.samples) ||
  environment.samples < 1 ||
  !Number.isInteger(environment.warmups) ||
  environment.warmups < 0 ||
  samples.length !== fixtures.length * (environment.samples + environment.warmups)
) {
  throw new Error("Incomplete profile");
}

console.log(
  "| Paragraphs | Operation | Elapsed p50 / p95 (ms) | Action p50 / p95 (ms) | Editor render p50 / p95 (ms) | Shell / editor commits | Doc-changing dispatched / appended | Host elements / DOM records / Outline rows |",
);
console.log("| ---: | --- | ---: | ---: | ---: | --- | --- | --- |");
for (const { paragraphs } of fixtures) {
  const all = samples.filter((sample) => sample.paragraphs === paragraphs);
  const kept = all.filter((sample) => !sample.warmup);
  if (
    all.length !== environment.samples + environment.warmups ||
    all.some(
      (sample) =>
        !Number.isInteger(sample.round) ||
        sample.round < 0 ||
        sample.round >= all.length ||
        sample.warmup !== Boolean(sample.round < environment.warmups),
    ) ||
    kept.length !== environment.samples ||
    new Set(all.map((sample) => sample.round)).size !== all.length
  ) {
    throw new Error(`Unexpected sample rounds for ${paragraphs} paragraphs`);
  }
  for (const name of steps) {
    const measurements = kept.map((sample) => {
      const matches = sample.steps.filter((item) => item.name === name);
      if (matches.length !== 1) throw new Error(`Expected one ${name} per sample`);
      const [step] = matches;
      const where = `${paragraphs} paragraphs, round ${sample.round}, ${name}`;
      if (step.readyCalls !== (name === "startup" ? 1 : 0)) {
        throw new Error(`Unexpected editor initialization at ${where}`);
      }
      if (name !== "startup" && step.entryAttempts !== 0) {
        throw new Error(`Editor entry rerendered at ${where}`);
      }
      if (
        name === "insertion" &&
        (step.dom.pageOverview !== 0 || step.dom.outlineRows !== paragraphs + 1)
      ) {
        throw new Error(`Missing expanded Outline at ${where}`);
      }
      const writes = name === "typing" || name === "insertion" ? 1 : 0;
      const { docChanged, appendedDocChanged } = step.transactions;
      if (docChanged !== writes || appendedDocChanged > (name === "insertion" ? 1 : 0)) {
        throw new Error(`Unexpected document writes at ${where}`);
      }
      return step;
    });
    const percentiles = (getValue) => {
      const values = measurements.map(getValue);
      return `${nearestRank(values, 0.5)} / ${nearestRank(values, 0.95)}`;
    };
    const distributions = (...getters) =>
      getters.map((getValue) => histogram(measurements.map(getValue))).join(" / ");
    console.log(
      `| ${paragraphs} | ${name} | ${percentiles((step) => step.elapsedMs)} | ${percentiles((step) => step.actionMs)} | ${percentiles((step) => step.editorCommits.reduce((sum, commit) => sum + commit.actualMs, 0))} | ${distributions(
        (step) => step.shellCommits.length,
        (step) => step.editorCommits.length,
      )} | ${distributions(
        (step) => step.transactions.docChanged,
        (step) => step.transactions.appendedDocChanged,
      )} | ${distributions(
        (step) => step.dom.hostElements,
        (step) => step.dom.childList + step.dom.attributes + step.dom.characterData,
        (step) => step.dom.outlineRows,
      )} |`,
    );
  }
}
