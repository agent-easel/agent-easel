const arbitraryFontSizePattern =
  /\btext-\[(?:length:)?\d*\.?\d+(?:px|rem|em)\]|\[font-size:(?!inherit\])/;
const rawColorUtilityPattern =
  /\b[a-z][a-z-]*(?:-\[|(?<=\[[a-z-]*):)(?:[^\]\s]*[_:(,])?(?:(?<!url\()#[\da-f]{3,8}\b|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\()/i;

function stringValues(node) {
  if (node.type === "Literal" && typeof node.value === "string") return [node.value];
  if (node.type === "TemplateLiteral") {
    return node.quasis.map((quasi) => quasi.value.raw);
  }
  return [];
}

function checkClassStrings(context, node, pattern, message) {
  for (const value of stringValues(node)) {
    if (pattern.test(value)) {
      context.report({ node, message });
      return;
    }
  }
}

const noNativeSelect = {
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type === "JSXIdentifier" && node.name.name === "select") {
          context.report({
            node,
            message: "Use ChoiceMenu instead of a native HTML <select> control.",
          });
        }
      },
    };
  },
};

const noArbitraryFontSize = {
  create(context) {
    const message =
      "Use type-scale tokens from apps/frontend/src/styles.css instead of arbitrary text-[...] font sizes.";
    return {
      Literal(node) {
        checkClassStrings(context, node, arbitraryFontSizePattern, message);
      },
      TemplateLiteral(node) {
        checkClassStrings(context, node, arbitraryFontSizePattern, message);
      },
    };
  },
};

const noRawColorUtility = {
  create(context) {
    const message = "Use semantic color tokens from styles.css instead of raw color utilities.";
    return {
      Literal(node) {
        checkClassStrings(context, node, rawColorUtilityPattern, message);
      },
      TemplateLiteral(node) {
        checkClassStrings(context, node, rawColorUtilityPattern, message);
      },
    };
  },
};

const browserGlobals = new Set(["globalThis", "window", "self"]);

function staticPropertyName(node) {
  if (!node.computed) return node.property.type === "Identifier" ? node.property.name : undefined;
  const key = node.property;
  if (key.type === "Literal" && typeof key.value === "string") return key.value;
  if (key.type === "TemplateLiteral" && key.expressions.length === 0) {
    return key.quasis[0].value.cooked;
  }
  return undefined;
}

function isGlobalCryptoObject(node) {
  if (node.type === "Identifier") return node.name === "crypto";
  return (
    node.type === "MemberExpression" &&
    node.object.type === "Identifier" &&
    browserGlobals.has(node.object.name) &&
    staticPropertyName(node) === "crypto"
  );
}

const noCryptoRandomUuid = {
  create(context) {
    const report = (node) =>
      context.report({
        node,
        message:
          "Use randomId() from src/lib/ids.ts instead of crypto.randomUUID(), which requires a secure context.",
      });
    return {
      MemberExpression(node) {
        if (isGlobalCryptoObject(node.object) && staticPropertyName(node) === "randomUUID")
          report(node);
      },
      VariableDeclarator(node) {
        if (node.id.type !== "ObjectPattern" || !node.init || !isGlobalCryptoObject(node.init))
          return;
        const destructured = node.id.properties.some(
          (property) =>
            property.type === "Property" &&
            (property.computed
              ? property.key.type === "Literal" && property.key.value === "randomUUID"
              : property.key.type === "Identifier" && property.key.name === "randomUUID"),
        );
        if (destructured) report(node);
      },
    };
  },
};

const noLucideNamespaceImport = {
  create(context) {
    return {
      ImportDeclaration(node) {
        if (node.source.value !== "lucide-react") return;
        const hasNamespace = node.specifiers.some(
          (specifier) => specifier.type === "ImportNamespaceSpecifier",
        );
        if (hasNamespace) {
          context.report({
            node,
            message: "Import individual Lucide icons instead of the full lucide-react namespace.",
          });
        }
      },
    };
  },
};

export default {
  rules: {
    "no-native-select": noNativeSelect,
    "no-arbitrary-font-size": noArbitraryFontSize,
    "no-raw-color-utility": noRawColorUtility,
    "no-crypto-random-uuid": noCryptoRandomUuid,
    "no-lucide-namespace-import": noLucideNamespaceImport,
  },
};
