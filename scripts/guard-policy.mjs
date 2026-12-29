import { createHash } from "node:crypto";
import { matchesGlob, posix } from "node:path";
import ts from "typescript";

export const ledgerPath = "documentation/engineering/guard-debt.json";

const scripts =
  /^(?:scripts\/(?:guard-[^/]+|check-guards|(?:check|measure|verify)-asset-budgets|lint-rules|scaffold-lint-plugin|verify-architecture|architecture-[^/]+)\.[^/]+)$/;
const configuration =
  /(?:^|\/)(?:vite\.config(?:\.[^.]+)?\.[^.]+|vitest\.config\.[^.]+|tsconfig[^/]*\.json|\.?(?:oxlint|eslint)[^/]*|\.(?:gitignore|ignore|npmrc|stylelintignore|stylelintrc[^/]*)|pnpm-workspace\.yaml|\.dependency-cruiser\.[^/]+|stylelint\.config\.[^/]+|CODEOWNERS)$/;

function manifest(file) {
  return file === "package.json" || file.endsWith("/package.json");
}

export function isPolicyPath(file) {
  return (
    manifest(file) ||
    file === "documentation/engineering/css-policy.md" ||
    /(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|bun\.lockb?)$/.test(
      file,
    ) ||
    file.endsWith(".patch") ||
    file.startsWith("patches/") ||
    configuration.test(file) ||
    scripts.test(file) ||
    file.startsWith(".github/workflows/") ||
    file.startsWith(".github/actions/")
  );
}

export function policyInput(file, source) {
  if (source === undefined) return undefined;
  if (manifest(file)) {
    const metadata = new Set([
      "description",
      "keywords",
      "author",
      "contributors",
      "homepage",
      "bugs",
      "license",
      "repository",
    ]);
    return JSON.stringify(
      Object.fromEntries(
        Object.entries(JSON.parse(source)).filter(([name]) => !metadata.has(name)),
      ),
    );
  }
  return source.replaceAll("\r\n", "\n");
}

const suppression =
  /(?:oxlint|eslint|biome|deno-lint)-(?:disable(?:-next-line|-line)?|ignore)\b|@ts-(?:ignore|expect-error|nocheck)\b/g;
const runnerModules = new Set(["vitest", "vite-plus/test", "node:test"]);
const runnerGlobals = /^[xf]?(?:test|it|describe|suite)$/;
const selectionMembers = new Set(["skip", "skipIf", "runIf", "only", "todo"]);

const testFile = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const testRoot = /^(?:packages|apps|adapters)\/[^/]+\//;

function runsVitest(source) {
  const commands = source === undefined ? {} : (JSON.parse(source).scripts ?? {});
  let found = false;
  for (const [name, command] of Object.entries(commands)) {
    if (!/^test(?:$|:)/.test(name) || name === "test:watch") continue;
    if (!/\b(?:vp\s+test|vitest)\b/.test(command)) continue;
    // The discovery probe lists every file. Only model an unfiltered run.
    // The historical baseline used --passWithNoTests, which does not select files.
    const selector = command.split("&&", 1)[0];
    if (
      !/^[ \t]*(?:vp[ \t]+test|vitest)[ \t]+run(?:[ \t]+--passWithNoTests)?[ \t]*$/.test(selector)
    ) {
      throw new Error(`Guard cannot evaluate test selector for ${name}`);
    }
    found = true;
  }
  return found;
}

const rootNodeTest = /^scripts\/[\w.-]+\.test\.mjs$/;

function rootTestProjects(source) {
  const projects = new Map();
  if (source === undefined) return projects;
  const root = configurationObject(source, "vite.config.ts");
  const tasks = property(property(root, "run"), "tasks");
  for (const name of ["architecture", "tooling"]) {
    const taskName = `verify:${name}`;
    const task = property(tasks, taskName);
    if (!task) continue;
    const command = ts.isObjectLiteralExpression(task) ? property(task, "command") : task;
    if (!command || !ts.isStringLiteralLike(command)) {
      throw new Error(`Guard cannot evaluate test selector for ${taskName}`);
    }
    const [testCommand] = command.text.split("&&", 1);
    const [vp, exec, node, testFlag, ...files] = testCommand.trim().split(/[ \t]+/);
    if (
      /[^\S \t]/u.test(testCommand) ||
      vp !== "vp" ||
      exec !== "exec" ||
      node !== "node" ||
      testFlag !== "--test" ||
      !files.length ||
      !files.every((file) => rootNodeTest.test(file))
    ) {
      throw new Error(`Guard cannot evaluate test selector for ${taskName}`);
    }
    for (const file of new Set(files)) {
      const memberships = projects.get(file) ?? [];
      memberships.push(name);
      projects.set(file, memberships);
    }
  }
  return projects;
}

export function testProjects(read) {
  const configs = new Map();
  const rootProjects = rootTestProjects(read("vite.config.ts"));
  return (file) => {
    if (rootNodeTest.test(file)) return rootProjects.get(file) ?? [];
    if (!testFile.test(file)) return [];
    const root = testRoot.exec(file)?.[0];
    if (!root) return [];
    if (!configs.has(root)) {
      configs.set(root, workspaceTestProjects(read, `${root}package.json`) ?? []);
    }
    const relative = file.slice(root.length);
    return configs
      .get(root)
      .filter(
        ({ include, exclude }) =>
          include.some((glob) => matchesGlob(relative, glob)) &&
          !exclude.some((glob) => matchesGlob(relative, glob)),
      )
      .flatMap(({ names }) => names.map((name) => `${root}${name}`));
  };
}

export function workspaceTestProjects(read, manifest) {
  if (!runsVitest(read(manifest))) return undefined;
  const root = manifest.slice(0, -"package.json".length);
  const candidates = ["vitest", "vite"].flatMap((runner) =>
    ["js", "mjs", "ts", "cjs", "mts", "cts"].map(
      (extension) => `${root}${runner}.config.${extension}`,
    ),
  );
  const source = candidates.map(read).find((entry) => entry !== undefined);
  return source === undefined ? [project()] : configuredProjects(source, root);
}

export function missingTestDiscovery(workspace, declared, discovered) {
  if (discovered.size === 0) return [`${workspace}: no Vitest files discovered`];
  return [...new Set(declared.flatMap(({ names }) => names))]
    .filter((name) => !discovered.has(name))
    .map((name) => `${workspace}: no Vitest files discovered for project ${name}`);
}

function project(node, inherited, allProjects = false) {
  const fields = [
    "root",
    "dir",
    "includeSource",
    "excludeSource",
    "workspace",
    "testNamePattern",
    "includeTaskLocation",
    "tags",
    "typecheck",
    "projects",
  ];
  for (const field of fields) {
    if ((field !== "projects" || !allProjects) && property(node, field))
      throw new Error(`Guard cannot evaluate test selector ${field}`);
  }
  const name = property(node, "name");
  if (name && !ts.isStringLiteral(name)) throw new Error("Guard cannot evaluate test project name");
  const include = property(node, "include");
  const exclude = property(node, "exclude");
  const browser = property(node, "browser");
  const enabled = property(browser, "enabled");
  if (enabled && ![ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword].includes(enabled.kind)) {
    throw new Error("Guard cannot evaluate test browser enabled selector");
  }
  let names = [name?.text ?? "unit"];
  if (enabled?.kind === ts.SyntaxKind.TrueKeyword) {
    const instances = property(browser, "instances");
    if (!instances || !ts.isArrayLiteralExpression(instances)) {
      throw new Error("Guard cannot evaluate test browser instances");
    }
    names = instances.elements.map((instance) => {
      const browserName = property(instance, "browser");
      const projectName = property(instance, "name");
      if (
        !browserName ||
        !ts.isStringLiteral(browserName) ||
        (projectName && !ts.isStringLiteral(projectName))
      ) {
        throw new Error("Guard cannot evaluate test browser project name");
      }
      return projectName?.text ?? (name ? `${name.text} (${browserName.text})` : browserName.text);
    });
  }
  return {
    names,
    include: include
      ? literalPatterns(include, "include")
      : (inherited?.include ?? ["**/*.{test,spec}.?(c|m)[jt]s?(x)"]),
    exclude: exclude
      ? literalPatterns(exclude, "exclude")
      : (inherited?.exclude ?? ["**/node_modules/**", "**/.git/**"]),
  };
}

function configuredProjects(source, root) {
  const config = configurationObject(source, `${root}vite.config.ts`);
  if (property(config, "root")) throw new Error("Guard cannot evaluate a custom test root");
  const settings = property(config, "test");
  const projects = property(settings, "projects");
  if (!projects) return [project(settings)];
  if (!ts.isArrayLiteralExpression(projects))
    throw new Error("Guard cannot evaluate test projects");
  return projects.elements.map((entry) => {
    const extend = property(entry, "extends");
    if (extend && extend.kind !== ts.SyntaxKind.TrueKeyword) {
      throw new Error("Guard cannot evaluate test project extends");
    }
    if (property(entry, "root")) throw new Error("Guard cannot evaluate a custom project root");
    const inherited = extend && project(settings, undefined, true);
    return project(property(entry, "test"), inherited);
  });
}

function unwrapExpression(node) {
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isTypeAssertionExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isSatisfiesExpression(node)
  ) {
    node = node.expression;
  }
  return node;
}

function staticName(node) {
  if (ts.isComputedPropertyName(node)) {
    node = unwrapExpression(node.expression);
    return ts.isStringLiteralLike(node) ? node.text : undefined;
  }
  return ts.isIdentifier(node) || ts.isStringLiteralLike(node) ? node.text : undefined;
}

function runnerCallee(parsed) {
  // Bind the single source file, including .mjs tests, without loading project code.
  // The first path segment records runner provenance and is omitted from markers.
  const options = { allowJs: true, noLib: true, noResolve: true };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (file) => (file === parsed.fileName ? parsed : undefined);
  const checker = ts.createProgram([parsed.fileName], options, host).getTypeChecker();

  function member(owner, name) {
    if (!owner || name === undefined || (owner.length === 1 && !runnerGlobals.test(name))) {
      return undefined;
    }
    if (owner[1] === "context") {
      if (owner.length !== 2) return undefined;
      const supported = owner[0] === "node:test" ? ["skip", "todo", "test"] : ["skip"];
      if (!supported.includes(name)) return undefined;
    }
    return [...owner, name];
  }

  function callbackContext(parameter, seen) {
    const callback = parameter.parent;
    if (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback)) return undefined;
    let argument = callback;
    while (unwrapExpression(argument.parent) === callback) {
      argument = argument.parent;
    }
    const call = argument.parent;
    if (!ts.isCallExpression(call) || !call.arguments.some((entry) => entry === argument)) {
      return undefined;
    }
    const path = fromExpression(call.expression, seen);
    if (!path) return undefined;
    const [runner, name, ...members] = path;
    if (runner === "node:test") {
      const isTest =
        (/^(?:test|it)$/.test(name) &&
          (members.length === 0 ||
            (members.length === 1 && ["skip", "only", "todo"].includes(members[0])))) ||
        (name === "context" && members.length === 1 && members[0] === "test");
      if (isTest && parameter === callback.parameters[0]) return [runner, "context"];
      return undefined;
    }
    // Vitest each supplies only row values. Vitest for supplies the context after the row.
    if (!/^[xf]?(?:test|it)$/.test(name) || members.includes("each")) return undefined;
    const contextIndex = members.some(
      (part, index) =>
        part === "for" && index + 1 < members.length && members[index + 1] === undefined,
    )
      ? 1
      : 0;
    if (
      members.every(
        (part) =>
          part === undefined ||
          selectionMembers.has(part) ||
          ["extend", "for", "concurrent", "sequential", "fails", "scoped"].includes(part),
      ) &&
      parameter === callback.parameters[contextIndex]
    ) {
      return [runner, "context"];
    }
    return undefined;
  }

  function bindingPath(pattern, seen) {
    const owner = pattern.parent;
    if (ts.isBindingElement(owner)) return fromBinding(owner, seen);
    if (ts.isParameter(owner)) return callbackContext(owner, seen);
    return ts.isVariableDeclaration(owner) && owner.initializer
      ? fromExpression(owner.initializer, seen)
      : undefined;
  }

  function fromBinding(declaration, seen) {
    if (declaration.dotDotDotToken || !ts.isObjectBindingPattern(declaration.parent)) {
      return undefined;
    }
    return member(
      bindingPath(declaration.parent, seen),
      staticName(declaration.propertyName ?? declaration.name),
    );
  }

  function fromIdentifier(node, seen) {
    const symbol = checker.getSymbolAtLocation(node);
    if (!symbol) return runnerGlobals.test(node.text) ? ["vitest", node.text] : undefined;
    if (seen.has(symbol)) return undefined;
    const [declaration] = symbol.declarations ?? [];
    if (!declaration) return undefined;
    seen.add(symbol);
    try {
      if (ts.isVariableDeclaration(declaration) && declaration.initializer) {
        return fromExpression(declaration.initializer, seen);
      }
      if (ts.isBindingElement(declaration)) return fromBinding(declaration, seen);
      if (ts.isParameter(declaration)) return callbackContext(declaration, seen);

      if (ts.isImportSpecifier(declaration)) {
        const { moduleSpecifier, importClause } = declaration.parent.parent.parent;
        const name = (declaration.propertyName ?? declaration.name).text;
        if (
          !declaration.isTypeOnly &&
          !importClause.isTypeOnly &&
          runnerModules.has(moduleSpecifier.text) &&
          runnerGlobals.test(name)
        )
          return [moduleSpecifier.text, name];
      }
      if (ts.isNamespaceImport(declaration)) {
        const { moduleSpecifier } = declaration.parent.parent;
        if (!declaration.parent.isTypeOnly && runnerModules.has(moduleSpecifier.text))
          return [moduleSpecifier.text];
      }
      if (
        ts.isImportClause(declaration) &&
        !declaration.isTypeOnly &&
        declaration.parent.moduleSpecifier.text === "node:test"
      )
        return ["node:test", "test"];
      return undefined;
    } finally {
      seen.delete(symbol);
    }
  }

  function fromExpression(expression, seen = new Set()) {
    const node = unwrapExpression(expression);
    if (ts.isIdentifier(node)) return fromIdentifier(node, seen);
    if (ts.isPropertyAccessExpression(node)) {
      return member(fromExpression(node.expression, seen), node.name.text);
    }
    if (ts.isElementAccessExpression(node)) {
      const index = unwrapExpression(node.argumentExpression);
      if (ts.isStringLiteralLike(index))
        return member(fromExpression(node.expression, seen), index.text);
    }
    if (ts.isCallExpression(node) || ts.isTaggedTemplateExpression(node)) {
      const path = fromExpression(ts.isCallExpression(node) ? node.expression : node.tag, seen);
      if (path?.length > 1) return [...path, undefined];
    }
    return undefined;
  }

  return (expression) => {
    const path = fromExpression(expression)?.slice(1);
    return path?.length === 1 && path[0] === "context" ? undefined : path;
  };
}

function literalBoolean(expression) {
  const node = unwrapExpression(expression);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
    const operand = literalBoolean(node.operand);
    if (operand !== undefined) return !operand;
  }
  return undefined;
}

function unreachable(node) {
  for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isIfStatement(parent)) {
      const condition = literalBoolean(parent.expression);
      if (condition === false && parent.thenStatement === child) return true;
      if (condition === true && parent.elseStatement === child) return true;
    }
    if (ts.isConditionalExpression(parent)) {
      const condition = literalBoolean(parent.condition);
      if (condition === false && parent.whenTrue === child) return true;
      if (condition === true && parent.whenFalse === child) return true;
    }
    if (ts.isBinaryExpression(parent) && parent.right === child) {
      const left = literalBoolean(parent.left);
      if (left === false && parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)
        return true;
      if (left === true && parent.operatorToken.kind === ts.SyntaxKind.BarBarToken) return true;
    }
  }
  return false;
}

export function markers(file, source, isTest = testFile.test(file)) {
  if (!/\.[cm]?[jt]sx?$/.test(file) || source === undefined) return [];
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const found = [];
  const comments = new Set();
  const titles = [];
  const siblingCounts = [new Map()];
  const resolveCallee = isTest ? runnerCallee(parsed) : undefined;
  function visit(node) {
    for (const range of ts.getLeadingCommentRanges(source, node.pos) ?? []) comments.add(range.pos);
    for (const range of ts.getTrailingCommentRanges(source, node.end) ?? [])
      comments.add(range.pos);
    if (resolveCallee && ts.isCallExpression(node)) {
      const path = resolveCallee(node.expression);
      const excludedByOptions = node.arguments.some((arg) =>
        ["skip", "only", "todo"].some((key) => {
          const value =
            ts.isObjectLiteralExpression(arg) &&
            arg.properties.find(
              (entry) => ts.isPropertyAssignment(entry) && staticName(entry.name) === key,
            )?.initializer;
          return value && literalBoolean(value) !== false;
        }),
      );
      if (path?.length) {
        const dead = unreachable(node);
        const label = node.arguments[0]?.getText(parsed) ?? "";
        // Distinguish repeated registrations without tying markers to source lines.
        const siblings = siblingCounts.at(-1);
        const registration = path[0] !== "context" || path[1] === "test";
        const occurrence = registration ? (siblings.get(label) ?? 0) + 1 : 1;
        if (registration) siblings.set(label, occurrence);
        const title = occurrence === 1 ? label : `${label} #${occurrence}`;
        if (
          /^[xf]/.test(path[0]) ||
          path.some((part) => selectionMembers.has(part)) ||
          excludedByOptions ||
          dead
        ) {
          const callee = path
            .map((part, index) => (part === undefined ? "()" : index === 0 ? part : `.${part}`))
            .join("");
          const owner = titles.length ? ` in ${titles.join(" > ")}` : "";
          found.push(
            `test selection ${callee} ${title}${dead ? " (unreachable)" : ""}`.trimEnd() + owner,
          );
        }
        titles.push(title);
        siblingCounts.push(new Map());
        ts.forEachChild(node, visit);
        siblingCounts.pop();
        titles.pop();
        return;
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  for (const position of comments) {
    const text = /^\/\/[^\r\n]*|^\/\*[\s\S]*?\*\//.exec(source.slice(position))?.[0];
    if (text && [...text.matchAll(suppression)].length) found.push(text.trim());
  }
  return found;
}

export function sourceScope(file) {
  if (!/\.[cm]?[jt]sx?$/.test(file)) return undefined;
  const root = /^(?:packages\/[^/]+\/src|apps\/[^/]+\/src|adapters\/[^/]+\/frontend\/src)\//.exec(
    file,
  );
  if (!root) return undefined;
  if (testFile.test(file) || /(?:^|\/)(?:__tests__|testing)\/|\.test-harness\./.test(file)) {
    return undefined;
  }
  return file.startsWith("packages/core/src/editor/shell/") ? "editor shell" : "production";
}

export function lostScope(
  { from, to },
  lintFiles,
  modules,
  selectors = [],
  beforeProjects = () => [],
  afterProjects = beforeProjects,
) {
  if (beforeProjects(from).some((name) => !afterProjects(to).includes(name))) return "test project";
  const previous = sourceScope(from);
  const next = sourceScope(to);
  if (previous && (!next || (previous === "editor shell" && next !== previous))) return previous;
  if (previous && !lintFiles.has(to)) return "lint discovery";
  if (previous && !modules.has(to)) return "architecture discovery";
  for (const { files, excludes } of selectors) {
    const matches = (file) =>
      files.some((glob) => matchesGlob(file, glob)) &&
      !excludes.some((glob) => matchesGlob(file, glob));
    if (matches(from) && !matches(to)) return `lint override (${files.join(", ")})`;
  }
}

function policyClosure(files, read) {
  const inputs = new Set(files.filter(isPolicyPath));
  const available = new Set(files);
  function add(owner, request) {
    if (!request.startsWith(".")) return;
    const path = posix.normalize(posix.join(posix.dirname(owner), request));
    const candidates = [
      path,
      ...["ts", "tsx", "js", "mjs", "cjs", "json"].flatMap((extension) => [
        `${path}.${extension}`,
        `${path}/index.${extension}`,
      ]),
    ];
    const known = candidates.find((candidate) => available.has(candidate));
    if (known) inputs.add(known);
  }
  for (const file of inputs) {
    const source = read(file);
    if (source === undefined) continue;
    if (/(?:^|\/)tsconfig[^/]*\.json$/.test(file)) {
      const { config } = ts.parseConfigFileTextToJson(file, source);
      const extensions = config?.extends ?? [];
      for (const request of [extensions].flat()) {
        if (typeof request === "string") add(file, request);
      }
      for (const { path } of config?.references ?? []) {
        if (typeof path === "string") {
          add(file, path);
          add(file, `${path}/tsconfig.json`);
        }
      }
    }
    if (/\.[cm]?[jt]sx?$/.test(file)) {
      const imports = ts.preProcessFile(source, true, true).importedFiles;
      for (const { fileName } of imports) add(file, fileName);
      const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
      function visit(node) {
        if (
          ts.isPropertyAssignment(node) &&
          /^(setupFiles|globalSetup|jsPlugins|extends)$/.test(node.name.getText())
        ) {
          const values = ts.isArrayLiteralExpression(node.initializer)
            ? node.initializer.elements
            : [node.initializer];
          for (const value of values) if (ts.isStringLiteral(value)) add(file, value.text);
        }
        ts.forEachChild(node, visit);
      }
      visit(parsed);
    }
  }
  return inputs;
}

export function policyDifferences(files, before, after, universe = files) {
  const inputs = new Set([...policyClosure(universe, before), ...policyClosure(universe, after)]);
  return files.filter(
    (file) =>
      inputs.has(file) && policyInput(file, before(file)) !== policyInput(file, after(file)),
  );
}

export function remainingRecords(candidate, trusted) {
  const allowance = new Map();
  for (const { key } of trusted) allowance.set(key, (allowance.get(key) ?? 0) + 1);
  return candidate.filter(({ key }) => {
    const count = allowance.get(key) ?? 0;
    if (!count) return true;
    allowance.set(key, count - 1);
    return false;
  });
}

export function debtRecord(area, rule, file, facts) {
  const key = createHash("sha256")
    .update(JSON.stringify([area, rule, file, facts]))
    .digest("hex");
  return { key, area, rule, file };
}

export function parseLedger(source) {
  const ledger = JSON.parse(source);
  if (
    ledger?.version !== 1 ||
    !Array.isArray(ledger.records) ||
    ledger.records.some((key) => typeof key !== "string" || !/^[a-f0-9]{64}$/.test(key))
  ) {
    throw new Error("Invalid guard debt ledger");
  }
  return ledger.records.map((key) => ({ key }));
}

export function reviewFailures(changed, approved) {
  return approved ? [] : changed.map((file) => `${file}: independent policy review required`);
}

function property(node, name) {
  if (!node) return undefined;
  if (!ts.isObjectLiteralExpression(node))
    throw new Error(`Guard cannot evaluate config field ${name}`);
  let value;
  for (const entry of node.properties) {
    if (!ts.isPropertyAssignment(entry) || ts.isComputedPropertyName(entry.name)) {
      // Moodle has an existing build-only conditional that supplies only Vite defines.
      let spread = ts.isSpreadAssignment(entry) && entry.expression;
      while (spread && ts.isParenthesizedExpression(spread)) spread = spread.expression;
      if (
        spread &&
        ts.isConditionalExpression(spread) &&
        spread.condition.getText() === 'command === "build"' &&
        [spread.whenTrue, spread.whenFalse].every(
          (branch) =>
            ts.isObjectLiteralExpression(branch) &&
            branch.properties.every(
              (field) => ts.isPropertyAssignment(field) && field.name.getText() === "define",
            ),
        )
      )
        continue;
      throw new Error(`Guard cannot evaluate config spread or dynamic property for ${name}`);
    }
    if (entry.name.text !== name) continue;
    if (value !== undefined)
      throw new Error(`Guard cannot evaluate duplicate config field ${name}`);
    value = entry.initializer;
  }
  return value;
}

function literalPatterns(node, field) {
  if (!node && field === "excludeFiles") return [];
  if (!node || !ts.isArrayLiteralExpression(node) || !node.elements.every(ts.isStringLiteral)) {
    throw new Error(
      `Guard cannot evaluate selector ${field}; update its scope reader with the config`,
    );
  }
  return node.elements.map(({ text }) => text);
}

function configurationObject(source, file) {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const call = parsed.statements.find(ts.isExportAssignment)?.expression;
  const config =
    call &&
    ts.isCallExpression(call) &&
    /^(defineConfig|defineProject)$/.test(call.expression.getText()) &&
    call.arguments[0];
  let root = config;
  if (root && ts.isArrowFunction(root)) root = root.body;
  while (root && ts.isParenthesizedExpression(root)) root = root.expression;
  if (!root || !ts.isObjectLiteralExpression(root)) {
    throw new Error(`Guard cannot evaluate config object in ${file}`);
  }
  return root;
}

export function lintOverrideSelectors(source) {
  if (source === undefined) throw new Error("Missing root Vite config for lint scope comparison");
  const root = configurationObject(source, "vite.config.ts");
  const lint = property(root, "lint");
  const ignorePatterns = property(lint, "ignorePatterns");
  if (ignorePatterns) literalPatterns(ignorePatterns, "ignorePatterns");
  const overrides = property(lint, "overrides");
  if (!lint || !overrides || !ts.isArrayLiteralExpression(overrides)) {
    throw new Error("Guard cannot evaluate root lint override order");
  }
  return overrides.elements.map((entry) => ({
    files: literalPatterns(property(entry, "files"), "files"),
    excludes: literalPatterns(property(entry, "excludeFiles"), "excludeFiles"),
  }));
}
