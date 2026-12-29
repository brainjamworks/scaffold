import ts from "typescript";

function tokens(node, parsed) {
  const children = node.getChildren(parsed);
  return children.length
    ? children.flatMap((child) => tokens(child, parsed))
    : [node.getText(parsed)];
}

export function sourceTokens(file, source) {
  if (source === undefined) return undefined;
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  return JSON.stringify(tokens(parsed, parsed));
}

export function lintContext(file, source) {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const bytes = Buffer.from(source);
  return ({ offset, length }) => {
    if (
      !Number.isInteger(offset) ||
      !Number.isInteger(length) ||
      offset < 0 ||
      length < 0 ||
      offset + length > bytes.length
    ) {
      throw new Error(`Invalid lint span: ${file}`);
    }
    const start = bytes.subarray(0, offset).toString().length;
    const end = start + bytes.subarray(offset, offset + length).toString().length;
    let node = parsed;
    for (;;) {
      const child = node
        .getChildren(parsed)
        .find((entry) => entry.getStart(parsed) <= start && entry.end >= end);
      if (!child) break;
      node = child;
    }
    const path = [];
    let statement;
    for (
      let current = node, child;
      current && current !== parsed;
      child = current, current = current.parent
    ) {
      if (
        !statement &&
        (ts.isStatement(current) || ts.isJsxAttribute(current) || ts.isPropertyAssignment(current))
      )
        statement = current;
      if (ts.isCallExpression(current) && current.arguments.some(ts.isArrowFunction)) {
        path.push([
          tokens(current.expression, parsed),
          current.arguments.filter(ts.isStringLiteral).map(({ text }) => text),
        ]);
      }
      if (
        current.name &&
        (ts.isDeclarationStatement(current) ||
          ts.isVariableDeclaration(current) ||
          ts.isMethodDeclaration(current) ||
          ts.isPropertyAssignment(current))
      )
        path.push(tokens(current.name, parsed));
      if (ts.isIfStatement(current)) {
        path.push(["if", child === current.thenStatement, tokens(current.expression, parsed)]);
      }
      if (ts.isCaseClause(current)) path.push(["case", tokens(current.expression, parsed)]);
      if (ts.isDefaultClause(current)) path.push(["default"]);
      if (ts.isForOfStatement(current) || ts.isForInStatement(current)) {
        path.push([
          "loop",
          tokens(current.initializer, parsed),
          tokens(current.expression, parsed),
        ]);
      }
      if (ts.isWhileStatement(current) || ts.isDoStatement(current)) {
        path.push(["loop", tokens(current.expression, parsed)]);
      }
    }
    if (!statement) {
      // Directive diagnostics are anchored to the text they point at.
      return [
        path,
        bytes
          .subarray(offset, offset + length)
          .toString()
          .trim(),
      ];
    }
    const leaves = [];
    function visit(current) {
      const children = current.getChildren(parsed);
      if (children.length) children.forEach(visit);
      else leaves.push(current);
    }
    visit(statement);
    return [
      path,
      leaves.map((leaf) => leaf.getText(parsed)),
      leaves.findIndex((leaf) => leaf.end > start),
      leaves.findIndex((leaf) => leaf.end >= end),
    ];
  };
}
