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
  const assignmentOps: Record<number, string> = {
    [ts.SyntaxKind.EqualsToken]: "=",
    [ts.SyntaxKind.PlusEqualsToken]: "+=", [ts.SyntaxKind.MinusEqualsToken]: "-=",
    [ts.SyntaxKind.AsteriskEqualsToken]: "*=", [ts.SyntaxKind.SlashEqualsToken]: "/=",
    [ts.SyntaxKind.PercentEqualsToken]: "%=", [ts.SyntaxKind.AsteriskAsteriskEqualsToken]: "**=",
    [ts.SyntaxKind.BarEqualsToken]: "|=", [ts.SyntaxKind.AmpersandEqualsToken]: "&=",
    [ts.SyntaxKind.CaretEqualsToken]: "^=", [ts.SyntaxKind.LessThanLessThanEqualsToken]: "<<=",
    [ts.SyntaxKind.GreaterThanGreaterThanEqualsToken]: ">>=",
    [ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken]: ">>>=",
  };
  if (assignmentOps[op.kind]) {
    // Destructuring assignment: ({x, y} = ...) or ([a, b] = ...)
    if (op.kind === ts.SyntaxKind.EqualsToken) {
      if (ts.isObjectLiteralExpression(node.left) || ts.isArrayLiteralExpression(node.left)) {
        return lowerDestructuringAssignment(node, ctx);
      }
    }

    return { kind: "Assignment", op: assignmentOps[op.kind] as any, target: ctx.lowerExpression(node.left), value: ctx.lowerExpression(node.right), strategy: DYNAMIC };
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

/** Recursively emit array destructuring assignments from a source variable */
function emitArrayDestructAssignments(
  pattern: ts.ArrayLiteralExpression, sourceVar: string,
  assignments: any[], ctx: LoweringContext,
): void {
  for (let j = 0; j < pattern.elements.length; j++) {
    const el = pattern.elements[j];
    if (ts.isOmittedExpression(el)) continue;
    const access: IRExpression = {
      kind: "ElementAccess", strategy: DYNAMIC,
      object: { kind: "Identifier", name: sourceVar, binding: "local", strategy: DYNAMIC },
      index: { kind: "Literal", value: j, strategy: DYNAMIC },
    };
    if (ts.isArrayLiteralExpression(el)) {
      const tmp = `$dnest_${_destructTmpId++}`;
      assignments.push({ kind: "VarDecl" as any, name: tmp, declKind: "const", strategy: DYNAMIC, init: access } as any);
      emitArrayDestructAssignments(el, tmp, assignments, ctx);
    } else if (ts.isObjectLiteralExpression(el)) {
      const tmp = `$dnest_${_destructTmpId++}`;
      assignments.push({ kind: "VarDecl" as any, name: tmp, declKind: "const", strategy: DYNAMIC, init: access } as any);
      emitObjectDestructAssignments(el, tmp, assignments, ctx);
    } else if (ts.isSpreadElement(el)) {
      assignments.push({
        kind: "Assignment", op: "=", strategy: DYNAMIC,
        target: ctx.lowerExpression(el.expression),
        value: {
          kind: "Call", strategy: DYNAMIC, thisArg: null,
          callee: { kind: "PropertyAccess", object: { kind: "Identifier", name: sourceVar, binding: "local", strategy: DYNAMIC }, property: "slice", strategy: DYNAMIC },
          args: [{ kind: "Literal", value: j, strategy: DYNAMIC }],
        },
      });
    } else {
      assignments.push({
        kind: "Assignment", op: "=", strategy: DYNAMIC,
        target: ctx.lowerExpression(el),
        value: access,
      });
    }
  }
}

/** Recursively emit object destructuring assignments from a source variable */
function emitObjectDestructAssignments(
  pattern: ts.ObjectLiteralExpression, sourceVar: string,
  assignments: any[], ctx: LoweringContext,
): void {
  for (const prop of pattern.properties) {
    if (ts.isShorthandPropertyAssignment(prop)) {
      const name = (prop.name as any).text || prop.name.getText();
      assignments.push({
        kind: "Assignment", op: "=", strategy: DYNAMIC,
        target: { kind: "Identifier", name, binding: "local", strategy: DYNAMIC },
        value: { kind: "PropertyAccess", object: { kind: "Identifier", name: sourceVar, binding: "local", strategy: DYNAMIC }, property: name, strategy: DYNAMIC },
      });
    } else if (ts.isPropertyAssignment(prop)) {
      const key = (prop.name as any).text || prop.name.getText();
      const access: IRExpression = {
        kind: "PropertyAccess", strategy: DYNAMIC,
        object: { kind: "Identifier", name: sourceVar, binding: "local", strategy: DYNAMIC },
        property: key,
      };
      if (ts.isArrayLiteralExpression(prop.initializer)) {
        const tmp = `$dnest_${_destructTmpId++}`;
        assignments.push({ kind: "VarDecl" as any, name: tmp, declKind: "const", strategy: DYNAMIC, init: access } as any);
        emitArrayDestructAssignments(prop.initializer, tmp, assignments, ctx);
      } else if (ts.isObjectLiteralExpression(prop.initializer)) {
        const tmp = `$dnest_${_destructTmpId++}`;
        assignments.push({ kind: "VarDecl" as any, name: tmp, declKind: "const", strategy: DYNAMIC, init: access } as any);
        emitObjectDestructAssignments(prop.initializer, tmp, assignments, ctx);
      } else {
        assignments.push({
          kind: "Assignment", op: "=", strategy: DYNAMIC,
          target: ctx.lowerExpression(prop.initializer),
          value: access,
        });
      }
    } else if (ts.isSpreadAssignment(prop)) {
      assignments.push({
        kind: "Assignment", op: "=", strategy: DYNAMIC,
        target: ctx.lowerExpression(prop.expression),
        value: { kind: "Identifier", name: sourceVar, binding: "local", strategy: DYNAMIC },
      });
    }
  }
}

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
        const name = (prop.name as any).text || prop.name.getText();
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
        const key = (prop.name as any).text || prop.name.getText();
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
    // Array destructuring using iterator protocol: ([a, b] = arr) → iter = GetIterator(arr); a = iter.next().value; ...
    const iterName = `$diter_${_destructTmpId++}`;
    assignments.push({ kind: "VarDecl" as any, name: iterName, declKind: "const", strategy: DYNAMIC,
      init: { kind: "Call", strategy: DYNAMIC, thisArg: null,
        callee: { kind: "Identifier", name: "$runtime_getIterator", binding: "global", strategy: DYNAMIC },
        args: [{ kind: "Identifier", name: tmpName, binding: "local", strategy: DYNAMIC }],
      },
    } as any);

    for (let i = 0; i < node.left.elements.length; i++) {
      const elem = node.left.elements[i];
      if (ts.isOmittedExpression(elem)) {
        // Elision — advance iterator but discard value
        const stepTmp = `$dstep_${_destructTmpId++}`;
        assignments.push({ kind: "VarDecl" as any, name: stepTmp, declKind: "const", strategy: DYNAMIC,
          init: { kind: "Call", strategy: DYNAMIC,
            thisArg: { kind: "Identifier", name: iterName, binding: "local", strategy: DYNAMIC },
            callee: { kind: "PropertyAccess", strategy: DYNAMIC, object: { kind: "Identifier", name: iterName, binding: "local", strategy: DYNAMIC }, property: "next" },
            args: [],
          },
        } as any);
        continue;
      }
      if (ts.isSpreadElement(elem)) {
        // Rest element: collect remaining values
        const restExpr: IRExpression = { kind: "Call", strategy: DYNAMIC, thisArg: null,
          callee: { kind: "Identifier", name: "$runtime_iteratorRest", binding: "global", strategy: DYNAMIC },
          args: [{ kind: "Identifier", name: iterName, binding: "local", strategy: DYNAMIC }],
        };
        if (ts.isArrayLiteralExpression(elem.expression)) {
          const restTmp = `$dnest_${_destructTmpId++}`;
          assignments.push({ kind: "VarDecl" as any, name: restTmp, declKind: "const", strategy: DYNAMIC, init: restExpr } as any);
          emitArrayDestructAssignments(elem.expression, restTmp, assignments, ctx);
        } else if (ts.isObjectLiteralExpression(elem.expression)) {
          const restTmp = `$dnest_${_destructTmpId++}`;
          assignments.push({ kind: "VarDecl" as any, name: restTmp, declKind: "const", strategy: DYNAMIC, init: restExpr } as any);
          emitObjectDestructAssignments(elem.expression, restTmp, assignments, ctx);
        } else {
          assignments.push({ kind: "Assignment", op: "=", strategy: DYNAMIC,
            target: ctx.lowerExpression(elem.expression), value: restExpr });
        }
        continue;
      }

      // Call iterator.next()
      const stepTmp = `$dstep_${_destructTmpId++}`;
      assignments.push({ kind: "VarDecl" as any, name: stepTmp, declKind: "const", strategy: DYNAMIC,
        init: { kind: "Call", strategy: DYNAMIC,
          thisArg: { kind: "Identifier", name: iterName, binding: "local", strategy: DYNAMIC },
          callee: { kind: "PropertyAccess", strategy: DYNAMIC, object: { kind: "Identifier", name: iterName, binding: "local", strategy: DYNAMIC }, property: "next" },
          args: [],
        },
      } as any);

      // Extract value: done ? undefined : result.value
      const valueExpr: IRExpression = {
        kind: "Conditional", strategy: DYNAMIC,
        condition: { kind: "PropertyAccess", strategy: DYNAMIC,
          object: { kind: "Identifier", name: stepTmp, binding: "local", strategy: DYNAMIC }, property: "done" },
        consequent: { kind: "Literal", value: undefined, strategy: DYNAMIC },
        alternate: { kind: "PropertyAccess", strategy: DYNAMIC,
          object: { kind: "Identifier", name: stepTmp, binding: "local", strategy: DYNAMIC }, property: "value" },
      };

      // Handle default values and nested patterns
      let target: IRExpression;
      let defaultValue: IRExpression | null = null;
      if (ts.isBinaryExpression(elem) && elem.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        target = ctx.lowerExpression(elem.left);
        defaultValue = ctx.lowerExpression(elem.right);
      } else if (ts.isArrayLiteralExpression(elem)) {
        const nestedTmp = `$dnest_${_destructTmpId++}`;
        assignments.push({ kind: "VarDecl" as any, name: nestedTmp, declKind: "const", strategy: DYNAMIC, init: valueExpr } as any);
        emitArrayDestructAssignments(elem, nestedTmp, assignments, ctx);
        continue;
      } else if (ts.isObjectLiteralExpression(elem)) {
        const nestedTmp = `$dnest_${_destructTmpId++}`;
        assignments.push({ kind: "VarDecl" as any, name: nestedTmp, declKind: "const", strategy: DYNAMIC, init: valueExpr } as any);
        emitObjectDestructAssignments(elem, nestedTmp, assignments, ctx);
        continue;
      } else {
        target = ctx.lowerExpression(elem);
      }

      if (defaultValue) {
        const valTmp = `$dval_${_destructTmpId++}`;
        assignments.push({ kind: "VarDecl" as any, name: valTmp, declKind: "const", strategy: DYNAMIC, init: valueExpr } as any);
        assignments.push({ kind: "Assignment", op: "=", strategy: DYNAMIC, target,
          value: { kind: "Conditional", strategy: DYNAMIC,
            condition: { kind: "BinaryOp", op: "===", strategy: DYNAMIC,
              left: { kind: "Identifier", name: valTmp, binding: "local", strategy: DYNAMIC },
              right: { kind: "Literal", value: undefined, strategy: DYNAMIC } },
            consequent: defaultValue,
            alternate: { kind: "Identifier", name: valTmp, binding: "local", strategy: DYNAMIC } },
        });
      } else {
        assignments.push({ kind: "Assignment", op: "=", strategy: DYNAMIC, target, value: valueExpr });
      }
    }

    // Iterator close: if no rest element, close the iterator
    const hasSpread = node.left.elements.some((e: any) => ts.isSpreadElement(e));
    if (!hasSpread && node.left.elements.length > 0) {
      assignments.push({
        kind: "Call", strategy: DYNAMIC, thisArg: null,
        callee: { kind: "Identifier", name: "$runtime_iteratorClose", binding: "global", strategy: DYNAMIC },
        args: [{ kind: "Identifier", name: iterName, binding: "local", strategy: DYNAMIC }],
      } as any);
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
