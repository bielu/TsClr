import * as ts from "typescript";
import type { IRExpression } from "../../ir/nodes";
import { STATIC_NUMBER, STATIC_STRING, STATIC_BOOL, DYNAMIC } from "../../ir/nodes";
import type { ExpressionLowerer, LoweringContext } from "../lowerer";

export const stringLiteralLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node),
  lower: (node) => ({ kind: "Literal", value: (node as ts.StringLiteral).text, strategy: DYNAMIC }),
};

export const numericLiteralLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isNumericLiteral(node),
  lower: (node) => ({ kind: "Literal", value: Number((node as ts.NumericLiteral).text), strategy: STATIC_NUMBER }),
};

export const booleanLiteralLowerer: ExpressionLowerer = {
  isMatch: (node) => node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword,
  lower: (node) => ({ kind: "Literal", value: node.kind === ts.SyntaxKind.TrueKeyword, strategy: DYNAMIC }),
};

export const nullLiteralLowerer: ExpressionLowerer = {
  isMatch: (node) => node.kind === ts.SyntaxKind.NullKeyword,
  lower: () => ({ kind: "Literal", value: null, strategy: DYNAMIC }),
};

export const undefinedLowerer: ExpressionLowerer = {
  isMatch: (node) => node.kind === ts.SyntaxKind.UndefinedKeyword || (ts.isIdentifier(node) && node.text === "undefined"),
  lower: () => ({ kind: "Literal", value: undefined, strategy: DYNAMIC }),
};

export const identifierLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isIdentifier(node),
  lower: (node, ctx) => ({
    kind: "Identifier",
    name: (node as ts.Identifier).text,
    binding: "local",
    strategy: DYNAMIC,
  }),
};

export const thisLowerer: ExpressionLowerer = {
  isMatch: (node) => node.kind === ts.SyntaxKind.ThisKeyword,
  lower: () => ({ kind: "Identifier", name: "this", binding: "local", strategy: DYNAMIC }),
};

export const superLowerer: ExpressionLowerer = {
  isMatch: (node) => node.kind === ts.SyntaxKind.SuperKeyword,
  lower: () => ({ kind: "Identifier", name: "super", binding: "local", strategy: DYNAMIC }),
};

export const newTargetLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.NewKeyword && node.name.text === "target",
  lower: () => ({ kind: "Identifier", name: "$newTarget", binding: "local", strategy: DYNAMIC }),
};

export const templateExpressionLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isTemplateExpression(node),
  lower: (node, ctx) => {
    const tmpl = node as ts.TemplateExpression;
    const quasis: string[] = [tmpl.head.text];
    const expressions: IRExpression[] = [];
    for (const span of tmpl.templateSpans) {
      expressions.push(ctx.lowerExpression(span.expression));
      quasis.push(span.literal.text);
    }
    return { kind: "TemplateLiteral", quasis, expressions, strategy: DYNAMIC };
  },
};

export const taggedTemplateExpressionLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isTaggedTemplateExpression(node),
  lower: (node, ctx) => {
    const tagged = node as ts.TaggedTemplateExpression;
    const tagExpr = ctx.lowerExpression(tagged.tag);
    let quasis: string[];
    const valueExprs: IRExpression[] = [];

    if (ts.isNoSubstitutionTemplateLiteral(tagged.template)) {
      quasis = [tagged.template.text];
    } else {
      const tmpl = tagged.template as ts.TemplateExpression;
      quasis = [tmpl.head.text];
      for (const span of tmpl.templateSpans) {
        valueExprs.push(ctx.lowerExpression(span.expression));
        quasis.push(span.literal.text);
      }
    }

    const stringsArray: IRExpression = {
      kind: "ArrayLiteral", strategy: DYNAMIC,
      elements: quasis.map(q => ({ kind: "Literal" as const, value: q, strategy: DYNAMIC })),
    };

    return {
      kind: "Call", strategy: DYNAMIC,
      callee: tagExpr, thisArg: null,
      args: [stringsArray, ...valueExprs],
    };
  },
};
