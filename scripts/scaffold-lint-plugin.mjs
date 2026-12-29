function member(node, property) {
  return (
    node?.type === "MemberExpression" &&
    (node.computed ? node.property.value : node.property.name) === property
  );
}

function identifierBinding(sourceCode, node) {
  if (node?.type !== "Identifier") return undefined;
  for (let scope = sourceCode.getScope(node); scope; scope = scope.upper) {
    const binding = scope.set.get(node.name);
    if (binding) return binding;
  }
}

function importedIdentifier(sourceCode, node, module, name) {
  return identifierBinding(sourceCode, node)?.defs.some(
    ({ node: definition, parent }) =>
      definition.type === "ImportSpecifier" &&
      (definition.imported.name ?? definition.imported.value) === name &&
      parent?.source.value === module,
  );
}

function globalIdentifier(sourceCode, node, name) {
  return (
    node?.type === "Identifier" &&
    node.name === name &&
    !identifierBinding(sourceCode, node)?.defs.length
  );
}

function singleDefinition(sourceCode, node) {
  const definitions = identifierBinding(sourceCode, node)?.defs;
  return definitions?.length === 1 ? definitions[0] : undefined;
}

function constInitializer(definition) {
  return definition?.type === "Variable" &&
    definition.parent?.kind === "const" &&
    definition.node.id.type === "Identifier"
    ? definition.node.init
    : undefined;
}

function explicitType(node) {
  return node?.typeAnnotation?.typeAnnotation;
}

function resultCall(sourceCode, node, names) {
  return (
    node?.type === "CallExpression" &&
    names.some((name) => member(node.callee, name)) &&
    importedIdentifier(sourceCode, node.callee.object, "better-result", "Result")
  );
}

function returnedExpression(fn) {
  const body = fn?.body;
  if (body?.type !== "BlockStatement") return body;
  if (body.body.length !== 1 || body.body[0].type !== "ReturnStatement") return undefined;
  return body.body[0].argument;
}

function undefinedValue(sourceCode, node) {
  return (
    globalIdentifier(sourceCode, node, "undefined") ||
    (node?.type === "UnaryExpression" &&
      node.operator === "void" &&
      (node.argument.type === "Literal" ||
        globalIdentifier(sourceCode, node.argument, "undefined")))
  );
}

function functionExpression(node) {
  return node?.type === "ArrowFunctionExpression" || node?.type === "FunctionExpression";
}

function undefinedReturn(sourceCode, statement) {
  return (
    statement?.type === "ReturnStatement" &&
    (!statement.argument || undefinedValue(sourceCode, statement.argument))
  );
}

function executableStatements(block) {
  return block.body.filter((statement) => statement.type !== "EmptyStatement");
}

function noOpFunction(sourceCode, fn) {
  if (!functionExpression(fn)) return false;
  if (fn.body.type !== "BlockStatement") return undefinedValue(sourceCode, fn.body);
  const statements = executableStatements(fn.body);
  return (
    statements.length === 0 ||
    (statements.length === 1 && undefinedReturn(sourceCode, statements[0]))
  );
}

function promiseType(sourceCode, type) {
  return (
    type?.type === "TSTypeReference" &&
    ["Promise", "PromiseLike"].some((name) => globalIdentifier(sourceCode, type.typeName, name))
  );
}

function promiseMapLookup(sourceCode, callee) {
  if (!member(callee, "get")) return false;
  const definition = singleDefinition(sourceCode, callee.object);
  const map = constInitializer(definition);
  return (
    map?.type === "NewExpression" &&
    globalIdentifier(sourceCode, map.callee, "Map") &&
    promiseType(sourceCode, map.typeArguments?.params[1])
  );
}

function promiseReceiver(sourceCode, node, seen = new Set()) {
  if (!node || seen.has(node)) return false;
  seen.add(node);
  switch (node.type) {
    case "Identifier": {
      const definition = singleDefinition(sourceCode, node);
      return (
        promiseType(sourceCode, explicitType(definition?.name)) ||
        promiseReceiver(sourceCode, constInitializer(definition), seen)
      );
    }
    case "NewExpression":
      return globalIdentifier(sourceCode, node.callee, "Promise");
    case "CallExpression": {
      const { callee } = node;
      if (callee.type === "MemberExpression") {
        if (globalIdentifier(sourceCode, callee.object, "Promise")) {
          return ["resolve", "reject", "all", "allSettled", "any", "race"].some((name) =>
            member(callee, name),
          );
        }
        return (
          ["then", "catch", "finally"].some((name) => member(callee, name)) &&
          promiseReceiver(sourceCode, callee.object, seen)
        );
      }
      const definition = singleDefinition(sourceCode, callee);
      const fn =
        definition?.type === "FunctionName" ? definition.node : constInitializer(definition);
      return fn?.async === true || promiseType(sourceCode, fn?.returnType?.typeAnnotation);
    }
    case "LogicalExpression":
      return (
        node.operator === "??" &&
        ((node.left.type === "CallExpression" && promiseMapLookup(sourceCode, node.left.callee)) ||
          promiseReceiver(sourceCode, node.left, seen)) &&
        promiseReceiver(sourceCode, node.right)
      );
    case "ChainExpression":
      return promiseReceiver(sourceCode, node.expression, seen);
    default:
      return false;
  }
}

function field(object, name) {
  if (object?.type !== "ObjectExpression") return undefined;
  return object.properties.find(
    (property) =>
      property.type === "Property" &&
      !property.computed &&
      (property.key.name ?? property.key.value) === name,
  )?.value;
}

function tiptapImport(sourceCode, node, name) {
  return ["@tiptap/core", "@tiptap/react"].some((module) =>
    importedIdentifier(sourceCode, node, module, name),
  );
}

function editorType(sourceCode, type) {
  if (type?.type === "TSUnionType") {
    const concrete = type.types.filter(
      (part) => part.type !== "TSNullKeyword" && part.type !== "TSUndefinedKeyword",
    );
    return concrete.length === 1 && editorType(sourceCode, concrete[0]);
  }
  return type?.type === "TSTypeReference" && tiptapImport(sourceCode, type.typeName, "Editor");
}

function tiptapEditor(sourceCode, node, seen) {
  if (!node || seen.has(node)) return false;
  seen.add(node);
  switch (node.type) {
    case "Identifier": {
      const definition = singleDefinition(sourceCode, node);
      return (
        editorType(sourceCode, explicitType(definition?.name)) ||
        tiptapEditor(sourceCode, constInitializer(definition), seen)
      );
    }
    case "NewExpression":
      return tiptapImport(sourceCode, node.callee, "Editor");
    case "CallExpression":
      return importedIdentifier(sourceCode, node.callee, "@tiptap/react", "useEditor");
    case "TSNonNullExpression":
      return tiptapEditor(sourceCode, node.expression, seen);
    default:
      return false;
  }
}

function editorCommandReceiver(sourceCode, node, seen = new Set()) {
  if (!node || seen.has(node)) return false;
  seen.add(node);
  if (node.type === "Identifier") {
    return editorCommandReceiver(
      sourceCode,
      constInitializer(singleDefinition(sourceCode, node)),
      seen,
    );
  }
  if (member(node, "commands")) return tiptapEditor(sourceCode, node.object, seen);
  if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression") return false;
  const { callee } = node;
  if (member(callee, "chain")) return tiptapEditor(sourceCode, callee.object, seen);
  return editorCommandReceiver(sourceCode, callee.object, seen);
}

function structuralCommand(sourceCode, callee, seen = new Set()) {
  if (!callee || seen.has(callee)) return false;
  seen.add(callee);
  if (callee.type === "Identifier") {
    return structuralCommand(
      sourceCode,
      constInitializer(singleDefinition(sourceCode, callee)),
      seen,
    );
  }
  return (
    (member(callee, "insertContentAt") || member(callee, "deleteRange")) &&
    editorCommandReceiver(sourceCode, callee.object)
  );
}

export default {
  meta: { name: "scaffold" },
  rules: {
    "explain-lint-disable": {
      create(context) {
        return {
          Program() {
            for (const comment of context.sourceCode.getAllComments()) {
              const directive = comment.value.trim();
              if (!/^(?:eslint|oxlint)-disable(?:-next-line|-line)?(?=\s|$)/u.test(directive)) {
                continue;
              }
              if (/\s--\s+\S/u.test(directive)) continue;
              context.report({
                loc: comment.loc,
                message: "Remove the lint disable or add a `--` explanation for this site.",
              });
            }
          },
        };
      },
    },
    "no-placeholder-throw": {
      create(context) {
        return {
          ThrowStatement(node) {
            const error = node.argument;
            if (
              error.type === "NewExpression" &&
              globalIdentifier(context.sourceCode, error.callee, "Error") &&
              /^(?:not (?:yet )?implemented|todo|stub)[.!]?$/iu.test(
                String(error.arguments[0]?.value ?? "").trim(),
              )
            ) {
              context.report({
                node,
                message:
                  "Implement this path or model its actual unavailability at the owning boundary.",
              });
            }
          },
        };
      },
    },
    "no-discarded-catch": {
      create(context) {
        const message =
          "Handle the expected failure explicitly and preserve unexpected failures for the caller or error observer.";

        return {
          CatchClause(node) {
            const statements = executableStatements(node.body);
            const [statement] = statements;
            if (statements.length === 1 && undefinedReturn(context.sourceCode, statement)) {
              context.report({ node: statement, message });
            }
          },
          CallExpression(node) {
            if (
              !member(node.callee, "catch") ||
              !promiseReceiver(context.sourceCode, node.callee.object)
            )
              return;
            const [handler] = node.arguments;
            if (noOpFunction(context.sourceCode, handler)) {
              context.report({ node: handler, message });
            }
          },
        };
      },
    },
    "no-direct-fallible-unwrap": {
      create(context) {
        return {
          CallExpression(node) {
            if (!member(node.callee, "unwrap")) return;
            const receiver = node.callee.object;
            const fallible =
              receiver.type === "AwaitExpression"
                ? resultCall(context.sourceCode, receiver.argument, ["tryPromise"])
                : resultCall(context.sourceCode, receiver, ["try", "err"]);
            if (fallible) {
              context.report({
                node,
                message:
                  "Branch on or compose the better-result outcome. For an invariant, make the invariant explicit.",
              });
            }
          },
        };
      },
    },
    "no-fake-control-binding": {
      create(context) {
        return {
          ObjectExpression(node) {
            const subscribe = field(field(node, "eventSource"), "subscribe");
            const execute = field(field(node, "commandExecutor"), "execute");
            if (!field(node, "ownerId")) return;

            if (noOpFunction(context.sourceCode, returnedExpression(subscribe))) {
              context.report({
                node: subscribe,
                message:
                  "Connect this Control Binding subscription to the mounted owner's events and return its disposer.",
              });
            }
            const outcome = returnedExpression(execute);
            if (
              resultCall(context.sourceCode, outcome, ["ok"]) &&
              outcome.arguments.every(
                (argument) =>
                  argument.type === "Literal" || undefinedValue(context.sourceCode, argument),
              )
            ) {
              context.report({
                node: execute,
                message: "Execute the mounted owner's command and report its actual outcome.",
              });
            }
          },
        };
      },
    },
    "use-checked-structural-edit": {
      create(context) {
        return {
          CallExpression(node) {
            if (structuralCommand(context.sourceCode, node.callee)) {
              context.report({
                node,
                message:
                  "Route shell structural insertion or deletion through the owning checked editing command.",
              });
            }
          },
        };
      },
    },
  },
};
