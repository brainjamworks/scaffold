import selectorParser from "postcss-selector-parser";

export const stylelintConfig = {
  rules: {
    "color-named": "never",
    "color-no-invalid-hex": true,
    "declaration-block-no-duplicate-properties": true,
    "declaration-block-no-duplicate-custom-properties": true,
    "declaration-block-no-shorthand-property-overrides": true,
    "declaration-no-important": true,
    "selector-max-specificity": "0,3,1",
  },
};

const globalStyles = "packages/core/src/styles/globals.css";
const paletteOwners = new Set([
  globalStyles,
  "packages/core/src/theme/app/AppThemeProvider.css",
  "packages/core/src/theme/course/designs/pocket-atlas/v1/theme.css",
]);

const iframeDocument = "adapters/xblock/frontend/src/inner/styles.css";
const nativeStudio = "adapters/xblock/scaffold_xblock/static/studio-host.css";
const layers = ["sc-reset", "sc-base", "sc-components", "sc-overlays", "sc-adapters"];

function isAnchor(node, file, nested) {
  if (node.type === "nesting") return nested;
  if (node.type === "class") {
    return (
      /^(?:sc-|scaffold-)/.test(node.value) ||
      (file === nativeStudio && node.value === "modal-type-scaffold")
    );
  }
  if (node.type === "attribute") {
    return /^data-scaffold-/.test(node.attribute) && node.operator === "=";
  }
  return (
    node.type === "pseudo" &&
    [":is", ":where"].includes(node.value.toLowerCase()) &&
    node.nodes.length > 0 &&
    node.nodes.every((branch) => isScoped(branch, file, nested, false))
  );
}

function isScoped(selector, file, nested, implicitNesting = nested) {
  let explicitNesting = false;
  selector.walkNesting(() => {
    explicitNesting = true;
  });
  const leading = selector.first;
  const relativeSibling = leading.type === "combinator" && /^[+~]$/.test(leading.value.trim());
  let ancestor = implicitNesting && !explicitNesting && !relativeSibling;
  let subject = false;
  for (const node of selector.nodes) {
    if (node.type === "combinator") {
      const combinator = node.value.trim();
      if (!combinator || combinator === ">") ancestor ||= subject;
      else if (combinator !== "+" && combinator !== "~") ancestor = false;
      subject = false;
    }
    if (isAnchor(node, file, nested)) subject = true;
  }
  return ancestor || subject;
}

function enclosingRule(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === "rule") return parent;
    if (parent.type === "atrule" && /^(?:-\w+-)?keyframes$/i.test(parent.name)) return undefined;
  }
  return undefined;
}

function isKeyframe(rule) {
  return rule.parent.type === "atrule" && /^(?:-\w+-)?keyframes$/i.test(rule.parent.name);
}

const cssEscape = String.raw`\\(?:[\da-f]{1,6}(?:\r\n|[\t\n\f\r ])?|[^\n\f\r])`;
const identifier = String.raw`(?:[\w\u0080-\uFFFF-]|${cssEscape})+`;
const quoted = String.raw`"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'`;
const comment = String.raw`/\*[\s\S]*?\*/`;
const urlBody = String.raw`(?:${quoted}|\\[\s\S]|[^"'\\)])*\)`;
const valueTokens = new RegExp(String.raw`${quoted}|${comment}|(#?${identifier})(\()?`, "gi");
const literalFunction = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|device-cmyk)$/i;
const literalHex = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i;

function unescapeCss(value) {
  return value.replace(new RegExp(cssEscape, "gi"), (escape) => {
    const hex = /^[\da-f]{1,6}/i.exec(escape.slice(1));
    if (!hex) return escape.slice(1);
    const code = Number.parseInt(hex[0], 16);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code)
      : "\uFFFD";
  });
}

function hasLiteralColor(value) {
  const tokens = new RegExp(valueTokens);
  for (let match; (match = tokens.exec(value));) {
    if (!match[1]) continue;
    const name = unescapeCss(match[1]);
    if (match[2] && name.toLowerCase() === "url") {
      const body = new RegExp(urlBody, "y");
      body.lastIndex = tokens.lastIndex;
      if (body.test(value)) tokens.lastIndex = body.lastIndex;
    } else if (literalHex.test(name) || (match[2] && literalFunction.test(name))) {
      return true;
    }
  }
  return false;
}

const trivia = String.raw`(?:\s|${comment})*`;
const importSource = new RegExp(
  String.raw`^${trivia}(?:${quoted}|(${identifier})\(${urlBody})${trivia}(${identifier})(?:\(([^)]*)\))?`,
  "i",
);

function importLayer(params) {
  const match = importSource.exec(params);
  if (!match || (match[1] && unescapeCss(match[1]).toLowerCase() !== "url")) return undefined;
  if (unescapeCss(match[2]).toLowerCase() !== "layer") return undefined;
  return match[3]?.replace(new RegExp(comment, "g"), " ").trim() ?? "";
}

function checkLayers(root, report) {
  const introduced = new Set();
  let highest = -1;
  root.walkAtRules((rule) => {
    const type = unescapeCss(rule.name).toLowerCase();
    if (type !== "layer" && type !== "import") return;
    const imported = type === "import";
    const params = imported ? importLayer(rule.params) : rule.params;
    if (params === undefined) return;
    const names = params.split(",").map((name) => unescapeCss(name.trim()));
    const statement = !imported && !rule.nodes;
    const nested = (() => {
      for (let parent = rule.parent; parent; parent = parent.parent) {
        if (parent.type === "atrule" && unescapeCss(parent.name).toLowerCase() === "layer")
          return true;
      }
      return false;
    })();
    const valid = statement
      ? names.length === layers.length && names.every((name, index) => name === layers[index])
      : names.length === 1 && layers.includes(names[0]);
    if (nested || !valid) {
      report("scaffold/layer-order", rule, "Use the shared cascade layers and order");
      return;
    }
    let outOfOrder = false;
    for (const name of names) {
      if (introduced.has(name)) continue;
      introduced.add(name);
      const index = layers.indexOf(name);
      outOfOrder ||= index < highest;
      highest = Math.max(index, highest);
    }
    if (outOfOrder) {
      report(
        "scaffold/layer-order",
        rule,
        "First appearances must follow the shared cascade layer order",
      );
    }
  });
}

export function cssPolicy(root, file, report) {
  const scopes = new Map();
  root.walkRules((rule) => {
    if (isKeyframe(rule)) return;
    const selectors = selectorParser().astSync(rule.selector);
    const parent = enclosingRule(rule);
    const nested = scopes.get(parent) === true;
    const declarations = rule.nodes.filter((node) => node.type !== "comment");
    const rootTokens =
      file === globalStyles &&
      declarations.every((node) => node.type === "decl" && node.prop.startsWith("--"));
    const iframeMarginReset =
      file === iframeDocument &&
      declarations.length === 1 &&
      declarations[0].prop === "margin" &&
      declarations[0].value === "0" &&
      !declarations[0].important;
    const global = selectors.nodes.filter(
      (selector) =>
        !isScoped(selector, file, nested) &&
        !(rootTokens && [":root", ":host"].includes(selector.toString().trim())) &&
        !(iframeMarginReset && selector.toString().trim() === "body"),
    );
    scopes.set(rule, global.length === 0);
    for (const selector of global) {
      const { line, col } = root.source.input.fromOffset(
        rule.source.start.offset + selector.sourceIndex,
      );
      report(
        "scaffold/selector-scope",
        rule,
        `Selector needs an ownership anchor: ${selector.toString().trim()}`,
        { line, column: col },
      );
    }
  });
  root.walkDecls((decl) => {
    if (!hasLiteralColor(decl.value)) return;
    const ownerToken =
      paletteOwners.has(file) &&
      decl.prop.startsWith("--") &&
      scopes.get(enclosingRule(decl)) === true;
    if (!ownerToken) {
      report("scaffold/color-token", decl, "Use a semantic token for literal colour");
    }
  });
  checkLayers(root, report);
  root.walkComments((comment) => {
    if (/^\s*stylelint-(?:disable|enable)\b/.test(comment.text)) {
      report(
        "scaffold/no-inline-suppression",
        comment,
        "Use the independently reviewed guard process",
      );
    }
  });
}
