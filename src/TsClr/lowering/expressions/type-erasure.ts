import * as ts from "../../syntax";
import type { ExpressionLowerer, LoweringContext } from "../lowerer";

/** Type assertions, non-null assertions, satisfies — erase to inner expression */
export const asExpressionLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isAsExpression(node) || ts.isTypeAssertionExpression(node),
  lower: (node, ctx) => ctx.lowerExpression((node as ts.AsExpression).expression),
};

export const nonNullLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isNonNullExpression(node),
  lower: (node, ctx) => ctx.lowerExpression((node as ts.NonNullExpression).expression),
};

export const satisfiesLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isSatisfiesExpression(node),
  lower: (node, ctx) => ctx.lowerExpression((node as ts.SatisfiesExpression).expression),
};

export const parenthesizedLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isParenthesizedExpression(node),
  lower: (node, ctx) => ctx.lowerExpression((node as ts.ParenthesizedExpression).expression),
};
