import { resolve, relative, isAbsolute } from "node:path";
import postcss from "postcss";
import stylelint from "stylelint";
import { cssPolicy, stylelintConfig } from "./guard-css-policy.mjs";
import { debtRecord } from "./guard-policy.mjs";

export const isStylesheet = (file) => /\.css$/i.test(file);

export function missingStylesheets(expected, checked) {
  return [...expected].filter((file) => isStylesheet(file) && !checked.has(file));
}

function nodeContext(node) {
  const parts = [];
  for (let current = node; current && current.type !== "root"; current = current.parent) {
    switch (current.type) {
      case "decl":
        parts.push([current.prop, current.value, !!current.important]);
        break;
      case "rule":
        parts.push([current.type, current.selector]);
        break;
      case "atrule":
        parts.push([current.name, current.params]);
        break;
      default:
        parts.push([current.type, current.toString()]);
    }
  }
  return parts;
}

async function checkStylesheet(cwd, file, source) {
  const filename = resolve(cwd, file);
  const result = await stylelint.lint({
    code: source,
    codeFilename: filename,
    config: stylelintConfig,
    cwd,
    ignoreDisables: true,
  });
  const [output] = result.results;
  if (
    result.results.length !== 1 ||
    output.ignored ||
    !isAbsolute(output.source) ||
    relative(cwd, output.source) !== file ||
    output.invalidOptionWarnings.length ||
    output.deprecations.length ||
    output.parseErrors.length
  ) {
    throw new Error(`Incomplete or invalid CSS lint result for ${file}`);
  }
  const failures = [];
  const records = [];
  const parseErrors = output.warnings.filter(({ rule }) => rule === "CssSyntaxError");
  if (parseErrors.length) {
    return {
      records,
      failures: parseErrors.map(({ line, column, text }) => `${file}:${line}:${column}: ${text}`),
    };
  }
  const root = postcss.parse(source, { from: filename });
  function report(rule, node, message, position = node.source.start) {
    records.push({
      ...debtRecord("css", rule, file, [message, nodeContext(node)]),
      detail: `${file}:${position.line}:${position.column}: ${rule}: ${message}`,
    });
  }
  const nodes = [];
  root.walk((node) => {
    nodes.push(node);
  });
  for (const { rule, text, line, column } of output.warnings) {
    const offset = root.source.input.fromLineAndColumn(line, column);
    const node = nodes.findLast(
      (item) => item.source.start.offset <= offset && offset < item.source.end.offset,
    );
    if (!node || !rule)
      throw new Error(`Unmapped CSS lint finding: ${file}:${line}:${column} ${text}`);
    report(rule, node, text, { line, column });
  }
  cssPolicy(root, file, report);
  return { records, failures };
}

export async function collectCss(cwd, files, read) {
  const checked = new Set();
  const records = [];
  const failures = [];
  for (const file of [...new Set(files)]
    .filter(isStylesheet)
    .sort((left, right) => left.localeCompare(right))) {
    const source = read(file);
    if (source === undefined) continue;
    const report = await checkStylesheet(cwd, file, source);
    checked.add(file);
    records.push(...report.records);
    failures.push(...report.failures);
  }
  for (const file of missingStylesheets(files, checked)) {
    failures.push(`${file}: missing CSS lint coverage`);
  }
  return { checked, records, failures };
}
