const testModules = new Set([
  "node:test",
  "vite-plus/test",
  "@effect/vitest",
  "@e2e-dev/web",
  "e2e",
]);
const testMethods = new Set([
  "concurrent",
  "each",
  "effect",
  "fails",
  "for",
  "live",
  "only",
  "runIf",
  "sequential",
  "setup",
  "skip",
  "skipIf",
  "todo",
]);

function testIdentifier(callee) {
  switch (callee.type) {
    case "Identifier":
      return callee;
    case "MemberExpression": {
      const method = callee.computed ? callee.property.value : callee.property.name;
      return testMethods.has(method) ? testIdentifier(callee.object) : undefined;
    }
    case "CallExpression":
      return testIdentifier(callee.callee);
    case "TaggedTemplateExpression":
      return testIdentifier(callee.tag);
  }
}

const supportModulePattern = /^\.\/support\/[^/]+\.ts$/;

function importOf(identifier, sourceCode) {
  for (let scope = sourceCode.getScope(identifier); scope; scope = scope.upper) {
    const binding = scope.set.get(identifier.name);
    if (!binding) continue;

    const definition = binding.defs[0];
    if (definition?.type !== "ImportBinding") return undefined;

    const specifier = definition.node;
    return {
      source: definition.parent.source.value,
      isDefault: specifier.type === "ImportDefaultSpecifier",
      name:
        specifier.type === "ImportSpecifier"
          ? (specifier.imported.name ?? specifier.imported.value)
          : undefined,
    };
  }
  return undefined;
}

function isMatchingTestImport(identifier, sourceCode, allowedNames) {
  const imported = importOf(identifier, sourceCode);
  if (!imported) return false;
  if (!testModules.has(imported.source) && imported.source !== "./support/test.ts") return false;
  return (
    (imported.isDefault && imported.source === "node:test") || allowedNames.includes(imported.name)
  );
}

function isExtendedTestImport(identifier, sourceCode) {
  const imported = importOf(identifier, sourceCode);
  return Boolean(
    imported?.name &&
    supportModulePattern.test(imported.source) &&
    /^test$|Test$/.test(imported.name),
  );
}

const testOnlyNames = ["it", "test"];
const describeOrTestNames = ["it", "test", "describe"];

const straightLine = {
  create(context) {
    const bodies = new WeakSet();

    function registerBody(node) {
      const call = node.parent;
      if (call.type !== "CallExpression" || !call.arguments.includes(node)) return;
      const identifier = testIdentifier(call.callee);
      if (identifier && isMatchingTestImport(identifier, context.sourceCode, testOnlyNames)) {
        bodies.add(node);
      }
    }

    function reportControlFlow(node) {
      if (context.sourceCode.getAncestors(node).some((ancestor) => bodies.has(ancestor))) {
        context.report({
          node,
          message:
            "Keep the test body straight-line. Use assertions, separate cases, or shared setup and cleanup.",
        });
      }
    }

    return {
      ArrowFunctionExpression: registerBody,
      FunctionExpression: registerBody,
      ForStatement: reportControlFlow,
      ForInStatement: reportControlFlow,
      ForOfStatement: reportControlFlow,
      WhileStatement: reportControlFlow,
      DoWhileStatement: reportControlFlow,
      IfStatement: reportControlFlow,
      SwitchStatement: reportControlFlow,
      ConditionalExpression: reportControlFlow,
      TryStatement: reportControlFlow,
    };
  },
};

const focusedOrSkipped = new Set(["only", "skip"]);

function focusingOption(argument) {
  if (argument.type !== "ObjectExpression") return undefined;
  return argument.properties.find(
    (property) =>
      property.type === "Property" &&
      focusedOrSkipped.has(property.key.name ?? property.key.value) &&
      property.value.type === "Literal" &&
      Boolean(property.value.value),
  );
}

const noFocusedOrSkipped = {
  create(context) {
    function isTest(callee) {
      const identifier = testIdentifier(callee);
      return Boolean(
        identifier &&
        (isMatchingTestImport(identifier, context.sourceCode, describeOrTestNames) ||
          isExtendedTestImport(identifier, context.sourceCode)),
      );
    }

    function report(node, form) {
      context.report({
        node,
        message: `Do not commit focused or skipped tests (${form}). Fix or remove the test instead.`,
      });
    }

    return {
      MemberExpression(node) {
        const prop = node.computed ? node.property.value : node.property.name;
        if (focusedOrSkipped.has(prop) && isTest(node.object)) report(node, `.${prop}`);
      },
      CallExpression(node) {
        const option = node.arguments.map(focusingOption).find(Boolean);
        if (option && isTest(node.callee)) {
          report(option, `{ ${option.key.name ?? option.key.value} }`);
        }
      },
    };
  },
};

const aaaLabels = new Set(["Arrange", "Act", "Assert"]);

function aaaLabelsInBody(node, sourceCode) {
  return sourceCode
    .getCommentsInside(node)
    .filter((comment) => comment.type === "Line" && aaaLabels.has(comment.value.trim()))
    .map((comment) => comment.value.trim());
}

function aaaViolation(labels) {
  if (labels.filter((label) => label === "Act").length > 1) {
    return "Use a single // Act block per test; split multiple behaviors into separate tests.";
  }
  if (!labels.includes("Act") || !labels.includes("Assert")) {
    return "Structure unit tests with explicit // Arrange, // Act, and // Assert blocks.";
  }
  const sequence = labels.join(",");
  if (sequence !== "Act,Assert" && sequence !== "Arrange,Act,Assert") {
    return "Use one optional // Arrange, then one // Act and one // Assert block, in that order.";
  }
  return null;
}

const requireAaa = {
  create(context) {
    function checkBody(node) {
      const call = node.parent;
      if (call.type !== "CallExpression" || !call.arguments.includes(node)) return;
      const identifier = testIdentifier(call.callee);
      if (!identifier || !isMatchingTestImport(identifier, context.sourceCode, testOnlyNames)) {
        return;
      }
      const message = aaaViolation(aaaLabelsInBody(node.body, context.sourceCode));
      if (message) context.report({ node, message });
    }

    return {
      ArrowFunctionExpression: checkBody,
      FunctionExpression: checkBody,
    };
  },
};

export default {
  rules: {
    "straight-line": straightLine,
    "no-focused-or-skipped": noFocusedOrSkipped,
    "require-aaa": requireAaa,
  },
};
