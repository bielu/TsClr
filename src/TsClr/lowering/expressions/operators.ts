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

    // Destructuring assignment: ({x, y} = ...) or ([a, b] = ...)
    if (op.kind === ts.SyntaxKind.EqualsToken) {
      if (ts.isObjectLiteralExpression(node.left) || ts.isArrayLiteralExpression(node.left)) {
        return lowerDestructuringAssignment(node, ctx);
      }
    }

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

let _destructTmpId = 0;

/** Lower destructuring assignment: ({x, y} = expr) or ([a, b] = expr) */
function lowerDestructuringAssignment(node: ts.BinaryExpression, ctx: LoweringContext): IRExpression {
  const tmpName = `$destruct_${_destructTmpId++}`;
  const rhs = ctx.lowerExpression(node.right);

  // Build a sequence: $tmp = rhs, extract properties, return $tmp
  const assignments: IRExpression[] = [];

  if (ts.isObjectLiteralExpression(node.left)) {
    // Object destructuring: ({x, y} = obj) → $tmp = obj; x = $tmp.x; y = $tmp.y
    for (const prop of node.left.properties) {
      if (ts.isShorthandPropertyAssignment(prop)) {
        const name = prop.name.getText();
        const propAccess: IRExpression = { kind: "PropertyAccess", object: { kind: "Identifier", name: tmpName, binding: "local", strategy: DYNAMIC }, property: name, strategy: DYNAMIC };
        const target: IRExpression = { kind: "Identifier", name, binding: "local", strategy: DYNAMIC };
        if (prop.objectAssignmentInitializer) {
          // {x = defaultVal} = obj → x = obj.x === undefined ? defaultVal : obj.x
          const defaultVal = ctx.lowerExpression(prop.objectAssignmentInitializer);
          assignments.push({
            kind: "Assignment", op: "=", strategy: DYNAMIC, target,
            value: { kind: "Conditional", strategy: DYNAMIC,
              condition: { kind: "BinaryOp", op: "===", strategy: DYNAMIC, left: propAccess, right: { kind: "Literal", value: undefined, strategy: DYNAMIC } },
              consequent: defaultVal, alternate: { ...propAccess } },
          });
        } else {
          assignments.push({ kind: "Assignment", op: "=", strategy: DYNAMIC, target, value: propAccess });
        }
      } else if (ts.isPropertyAssignment(prop)) {
        const key = prop.name.getText();
        const propAccess: IRExpression = { kind: "PropertyAccess", object: { kind: "Identifier", name: tmpName, binding: "local", strategy: DYNAMIC }, property: key, strategy: DYNAMIC };
        // Check if initializer is an assignment (x = default) for destructuring with rename + default
        let target: IRExpression;
        let defaultVal: IRExpression | null = null;
        if (ts.isBinaryExpression(prop.initializer) && prop.initializer.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
          target = ctx.lowerExpression(prop.initializer.left);
          defaultVal = ctx.lowerExpression(prop.initializer.right);
        } else {
          target = ctx.lowerExpression(prop.initializer);
        }
        if (defaultVal) {
          assignments.push({
            kind: "Assignment", op: "=", strategy: DYNAMIC, target,
            value: { kind: "Conditional", strategy: DYNAMIC,
              condition: { kind: "BinaryOp", op: "===", strategy: DYNAMIC, left: propAccess, right: { kind: "Literal", value: undefined, strategy: DYNAMIC } },
              consequent: defaultVal, alternate: { ...propAccess } },
          });
        } else {
          assignments.push({ kind: "Assignment", op: "=", strategy: DYNAMIC, target, value: propAccess });
        }
      } else if (ts.isSpreadAssignment(prop)) {
        // {...rest} = obj → rest = Object.assign({}, obj) minus already-extracted keys
        const target = ctx.lowerExpression(prop.expression);
        assignments.push({ kind: "Assignment", op: "=", strategy: DYNAMIC, target,
          value: { kind: "Identifier", name: tmpName, binding: "local", strategy: DYNAMIC } });
      }
    }
  } else if (ts.isArrayLiteralExpression(node.left)) {
    // Array destructuring: ([a, b] = arr) → $tmp = arr; a = $tmp[0]; b = $tmp[1]
    for (let i = 0; i < node.left.elements.length; i++) {
      const elem = node.left.elements[i];
      if (ts.isOmittedExpression(elem)) continue;
      if (ts.isSpreadElement(elem)) {
        const target = ctx.lowerExpression(elem.expression);
        assignments.push({
          kind: "Assignment", op: "=", strategy: DYNAMIC, target,
          value: {
            kind: "Call", strategy: DYNAMIC, thisArg: null,
            callee: { kind: "PropertyAccess", object: { kind: "Identifier", name: tmpName, binding: "local", strategy: DYNAMIC }, property: "slice", strategy: DYNAMIC },
            args: [{ kind: "Literal", value: i, strategy: DYNAMIC }],
          },
        });
      } else {
        // Handle default values: [x = defaultVal] = arr
        let target: IRExpression;
        let defaultValue: IRExpression | null = null;
        if (ts.isBinaryExpression(elem) && elem.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
          target = ctx.lowerExpression(elem.left);
          defaultValue = ctx.lowerExpression(elem.right);
        } else if (ts.isArrayLiteralExpression(elem)) {
          // Nested array destructuring: [[a, b]] = [[1, 2]]
          // Use a VarDecl to store the intermediate result, avoiding stack issues
          const nestedTmpVar = `$dnest_${_destructTmpId++}`;
          // Push as a special "VarDecl" assignment — the IIFE body will include this
          assignments.push({
            kind: "VarDecl" as any, name: nestedTmpVar, declKind: "const", strategy: DYNAMIC,
            init: {
              kind: "ElementAccess", strategy: DYNAMIC,
              object: { kind: "Identifier", name: tmpName, binding: "local", strategy: DYNAMIC },
              index: { kind: "Literal", value: i, strategy: DYNAMIC },
            },
          } as any);
          for (let j = 0; j < elem.elements.length; j++) {
            const nestedElem = elem.elements[j];
            if (ts.isOmittedExpression(nestedElem)) continue;
            const nestedTarget = ctx.lowerExpression(nestedElem);
            assignments.push({
              kind: "Assignment", op: "=", strategy: DYNAMIC,
              target: nestedTarget,
              value: {
                kind: "ElementAccess", strategy: DYNAMIC,
                object: { kind: "Identifier", name: nestedTmpVar, binding: "local", strategy: DYNAMIC },
                index: { kind: "Literal", value: j, strategy: DYNAMIC },
              },
            });
          }
          continue;
        } else if (ts.isObjectLiteralExpression(elem)) {
          // Nested object destructuring in array: [{x, y}] = [{x: 1, y: 2}]
          const nestedTmpVar = `$dnest_${_destructTmpId++}`;
          assignments.push({
            kind: "VarDecl" as any, name: nestedTmpVar, declKind: "const", strategy: DYNAMIC,
            init: {
              kind: "ElementAccess", strategy: DYNAMIC,
              object: { kind: "Identifier", name: tmpName, binding: "local", strategy: DYNAMIC },
              index: { kind: "Literal", value: i, strategy: DYNAMIC },
            },
          } as any);
          for (const prop of elem.properties) {
            if (ts.isShorthandPropertyAssignment(prop)) {
              const name = prop.name.getText();
              assignments.push({
                kind: "Assignment", op: "=", strategy: DYNAMIC,
                target: { kind: "Identifier", name, binding: "local", strategy: DYNAMIC },
                value: { kind: "PropertyAccess", object: { kind: "Identifier", name: nestedTmpVar, binding: "local", strategy: DYNAMIC }, property: name, strategy: DYNAMIC },
              });
            }
          }
          continue;
        } else {
          target = ctx.lowerExpression(elem);
        }

        const elemAccess: IRExpression = {
          kind: "ElementAccess", strategy: DYNAMIC,
          object: { kind: "Identifier", name: tmpName, binding: "local", strategy: DYNAMIC },
          index: { kind: "Literal", value: i, strategy: DYNAMIC },
        };

        if (defaultValue) {
          // x = $tmp[i] === undefined ? defaultVal : $tmp[i]
          assignments.push({
            kind: "Assignment", op: "=", strategy: DYNAMIC, target,
            value: {
              kind: "Conditional", strategy: DYNAMIC,
              condition: { kind: "BinaryOp", op: "===", strategy: DYNAMIC, left: elemAccess, right: { kind: "Literal", value: undefined, strategy: DYNAMIC } },
              consequent: defaultValue,
              alternate: { ...elemAccess }, // duplicate for the non-undefined branch
            },
          });
        } else {
          assignments.push({
            kind: "Assignment", op: "=", strategy: DYNAMIC, target,
            value: elemAccess,
          });
        }
      }
    }
  }

  // Wrap in a Call to an IIFE that performs the destructuring
  // ($tmp => { x = $tmp.x; y = $tmp.y; return $tmp; })(rhs)
  const body: any[] = [
    ...assignments.map(a => (a as any).kind === "VarDecl" ? a : ({ kind: "ExpressionStmt", expression: a })),
    { kind: "Return", value: { kind: "Identifier", name: tmpName, binding: "local", strategy: DYNAMIC } },
  ];

  return {
    kind: "Call", strategy: DYNAMIC, thisArg: null,
    callee: {
      kind: "Function", name: null, params: [{ name: tmpName, defaultValue: null, isRest: false, strategy: DYNAMIC }],
      body, isArrow: true, isGenerator: false, isAsync: false, closureCaptures: [], strategy: DYNAMIC,
    },
    args: [rhs],
  };
}
