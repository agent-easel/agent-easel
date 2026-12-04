const arbitraryFontSizePattern = /\btext-\[\d+(?:\.\d+)?(?:px|rem|em)\]/;
const rawColorUtilityPattern =
  /\b(?:bg|text|border|ring|fill|stroke|outline|from|to|via)-\[(?:#|rgb|rgba|hsl|hsla|oklch|oklab|color\()/i;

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

const noCryptoRandomUuid = {
  create(context) {
    return {
      MemberExpression(node) {
        const isCrypto = node.object.type === "Identifier" && node.object.name === "crypto";
        const isRandomUuid =
          !node.computed &&
          node.property.type === "Identifier" &&
          node.property.name === "randomUUID";
        if (isCrypto && isRandomUuid) {
          context.report({
            node,
            message:
              "Use randomId() from src/lib/ids.ts instead of crypto.randomUUID(), which requires a secure context.",
          });
        }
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
