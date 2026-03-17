import * as ts from "typescript";
import type { IRExpression, EmissionStrategy } from "../../ir/nodes";
import { STATIC_NUMBER, STATIC_STRING, STATIC_BOOL, DYNAMIC } from "../../ir/nodes";
import type { ExpressionLowerer, LoweringContext } from "../lowerer";

/** Compute the output strategy for a binary operation given operand strategies */
function binaryStrategy(op: string, left: EmissionStrategy, right: EmissionStrategy): EmissionStrategy {
  const ln = left.mode === "static" && left.clrType === "float64";
  const rn = right.mode === "static" && right.clrType === "float64";
  const ls = left.mode === "static" && left.clrType === "string";
  const rs = right.mode === "static" && right.clrType === "string";

  // Arithmetic on two numbers → number
  if (ln && rn) {
    switch (op) {
      case "+": case "-": case "*": case "/": case "%": case "**":
        return STATIC_NUMBER;
      case "<": case ">": case "<=": case ">=": case "===": case "!==":
        return STATIC_BOOL;
    }
  }

  // String + string → string
  if (ls && rs && op === "+") return STATIC_STRING;

  // String + number or number + string → string (concatenation)
  if ((ls || rs) && op === "+") return STATIC_STRING;

  // Comparison always returns bool on static paths
  if ((ln && rn) || (ls && rs)) {
    if (op === "===" || op === "!==" || op === "<" || op === ">" || op === "<=" || op === ">=") {
      return STATIC_BOOL;
    }
  }

  return DYNAMIC;
}

export const binaryExpressionLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isBinaryExpression(node),
  lower: (node, ctx) => lowerBinaryExpression(node as ts.BinaryExpression, ctx),
};

export const prefixUnaryLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isPrefixUnaryExpression(node),
  lower: (node, ctx) => {
    const n = node as ts.PrefixUnaryExpression;
    if (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken) {
      return { kind: "UpdateOp", op: n.operator === ts.SyntaxKind.PlusPlusToken ? "++" : "--", prefix: true, operand: ctx.lowerExpression(n.operand), strategy: DYNAMIC };
    }
    const ops: Record<number, string> = {
      [ts.SyntaxKind.MinusToken]: "-", [ts.SyntaxKind.PlusToken]: "+",
      [ts.SyntaxKind.ExclamationToken]: "!", [ts.SyntaxKind.TildeToken]: "~",
    };
    return { kind: "UnaryOp", op: ops[n.operator] ?? "?", operand: ctx.lowerExpression(n.operand), strategy: DYNAMIC };
  },
};

export const postfixUnaryLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isPostfixUnaryExpression(node),
  lower: (node, ctx) => {
    const n = node as ts.PostfixUnaryExpression;
    return { kind: "UpdateOp", op: n.operator === ts.SyntaxKind.PlusPlusToken ? "++" : "--", prefix: false, operand: ctx.lowerExpression(n.operand), strategy: DYNAMIC };
  },
};

export const typeOfLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isTypeOfExpression(node),
  lower: (node, ctx) => ({ kind: "TypeOf", operand: ctx.lowerExpression((node as ts.TypeOfExpression).expression), strategy: DYNAMIC }),
};

export const deleteLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isDeleteExpression(node),
  lower: (node, ctx) => ({ kind: "UnaryOp", op: "delete", operand: ctx.lowerExpression((node as ts.DeleteExpression).expression), strategy: DYNAMIC }),
};

export const voidLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isVoidExpression(node),
  lower: (node, ctx) => ({ kind: "UnaryOp", op: "void", operand: ctx.lowerExpression((node as ts.VoidExpression).expression), strategy: DYNAMIC }),
};

export const conditionalLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isConditionalExpression(node),
  lower: (node, ctx) => {
    const c = node as ts.ConditionalExpression;
    return { kind: "Conditional", condition: ctx.lowerExpression(c.condition), consequent: ctx.lowerExpression(c.whenTrue), alternate: ctx.lowerExpression(c.whenFalse), strategy: DYNAMIC };
  },
};

export const spreadLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isSpreadElement(node),
  lower: (node, ctx) => ({ kind: "Spread", argument: ctx.lowerExpression((node as ts.SpreadElement).expression), strategy: DYNAMIC }),
};

// === Binary expression lowering ===

function lowerBinaryExpression(node: ts.BinaryExpression, ctx: LoweringContext): IRExpression {
  const op = node.operatorToken;

  // Nullish/logical assignment: ??=, ||=, &&=
  if (op.kind === ts.SyntaxKind.QuestionQuestionEqualsToken) {
    return { kind: "Assignment", op: "=", strategy: DYNAMIC, target: ctx.lowerExpression(node.left),
      value: { kind: "Logical", op: "??", strategy: DYNAMIC, left: ctx.lowerExpression(node.left), right: ctx.lowerExpression(node.right) } };
  }
  if (op.kind === ts.SyntaxKind.BarBarEqualsToken) {
    return { kind: "Assignment", op: "=", strategy: DYNAMIC, target: ctx.lowerExpression(node.left),
      value: { kind: "Logical", op: "||", strategy: DYNAMIC, left: ctx.lowerExpression(node.left), right: ctx.lowerExpression(node.right) } };
  }
  if (op.kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken) {
    return { kind: "Assignment", op: "=", strategy: DYNAMIC, target: ctx.lowerExpression(node.left),
      value: { kind: "Logical", op: "&&", strategy: DYNAMIC, left: ctx.lowerExpression(node.left), right: ctx.lowerExpression(node.right) } };
  }

  // Assignment
  if (op.kind === ts.SyntaxKind.EqualsToken || op.kind === ts.SyntaxKind.PlusEqualsToken ||
      op.kind === ts.SyntaxKind.MinusEqualsToken || op.kind === ts.SyntaxKind.AsteriskEqualsToken ||
      op.kind === ts.SyntaxKind.SlashEqualsToken || op.kind === ts.SyntaxKind.PercentEqualsToken) {
    const opMap: Record<number, string> = {
      [ts.SyntaxKind.EqualsToken]: "=", [ts.SyntaxKind.PlusEqualsToken]: "+=",
      [ts.SyntaxKind.MinusEqualsToken]: "-=", [ts.SyntaxKind.AsteriskEqualsToken]: "*=",
      [ts.SyntaxKind.SlashEqualsToken]: "/=", [ts.SyntaxKind.PercentEqualsToken]: "%=",
    };
    return { kind: "Assignment", op: opMap[op.kind] as any, target: ctx.lowerExpression(node.left), value: ctx.lowerExpression(node.right), strategy: DYNAMIC };
  }

  // Logical
  if (op.kind === ts.SyntaxKind.AmpersandAmpersandToken || op.kind === ts.SyntaxKind.BarBarToken || op.kind === ts.SyntaxKind.QuestionQuestionToken) {
    const logicalOps: Record<number, "&&" | "||" | "??"> = {
      [ts.SyntaxKind.AmpersandAmpersandToken]: "&&", [ts.SyntaxKind.BarBarToken]: "||", [ts.SyntaxKind.QuestionQuestionToken]: "??",
    };
    return { kind: "Logical", op: logicalOps[op.kind], left: ctx.lowerExpression(node.left), right: ctx.lowerExpression(node.right), strategy: DYNAMIC };
  }

  // instanceof
  if (op.kind === ts.SyntaxKind.InstanceOfKeyword)
    return { kind: "InstanceOf", left: ctx.lowerExpression(node.left), right: ctx.lowerExpression(node.right), strategy: DYNAMIC };

  // in
  if (op.kind === ts.SyntaxKind.InKeyword)
    return { kind: "BinaryOp", op: "in", left: ctx.lowerExpression(node.left), right: ctx.lowerExpression(node.right), strategy: DYNAMIC };

  // Comma operator: (a, b, c) → evaluate all, return last
  if (op.kind === ts.SyntaxKind.CommaToken)
    return { kind: "BinaryOp", op: ",", left: ctx.lowerExpression(node.left), right: ctx.lowerExpression(node.right), strategy: DYNAMIC };

  // All other binary ops
  const binaryOps: Record<number, string> = {
    [ts.SyntaxKind.PlusToken]: "+", [ts.SyntaxKind.MinusToken]: "-",
    [ts.SyntaxKind.AsteriskToken]: "*", [ts.SyntaxKind.SlashToken]: "/",
    [ts.SyntaxKind.PercentToken]: "%", [ts.SyntaxKind.AsteriskAsteriskToken]: "**",
    [ts.SyntaxKind.AmpersandToken]: "&", [ts.SyntaxKind.BarToken]: "|",
    [ts.SyntaxKind.CaretToken]: "^", [ts.SyntaxKind.LessThanLessThanToken]: "<<",
    [ts.SyntaxKind.GreaterThanGreaterThanToken]: ">>", [ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken]: ">>>",
    [ts.SyntaxKind.EqualsEqualsToken]: "==", [ts.SyntaxKind.ExclamationEqualsToken]: "!=",
    [ts.SyntaxKind.EqualsEqualsEqualsToken]: "===", [ts.SyntaxKind.ExclamationEqualsEqualsToken]: "!==",
    [ts.SyntaxKind.LessThanToken]: "<", [ts.SyntaxKind.GreaterThanToken]: ">",
    [ts.SyntaxKind.LessThanEqualsToken]: "<=", [ts.SyntaxKind.GreaterThanEqualsToken]: ">=",
  };

  const left = ctx.lowerExpression(node.left);
  const right = ctx.lowerExpression(node.right);
  const opStr = binaryOps[op.kind] ?? op.getText();
  return { kind: "BinaryOp", op: opStr, left, right, strategy: binaryStrategy(opStr, left.strategy, right.strategy) };
}
