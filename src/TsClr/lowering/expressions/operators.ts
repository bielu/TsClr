import * as ts from "../../syntax";
import type { IRExpression, EmissionStrategy } from "../../ir/nodes";
import { STATIC_NUMBER, STATIC_STRING, STATIC_BOOL, DYNAMIC } from "../../ir/nodes";
import type { ExpressionLowerer, LoweringContext } from "../lowerer";
import { manglePropertyName } from "./access";
import { deleteInChain, hold } from "./access";
import { inferClassExpressionName } from "../statements/variables";

/** Check if a TS identifier refers to a const variable by walking the AST */
function isConstBinding(node: ts.Node, ctx: LoweringContext): boolean {
  if (!ts.isIdentifier(node)) return false;
  const name = (node as ts.Identifier).text;
  // Walk up to find the source file, then search for const declarations of this name
  let sf: ts.Node = node;
  while (sf.parent) sf = sf.parent;
  return findConstDecl(sf, name);
}

function findConstDecl(node: ts.Node, name: string): boolean {
  if (ts.isVariableStatement(node)) {
    const flags = node.declarationList.flags;
    if (flags & ts.NodeFlags.Const) {
      for (const decl of node.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text === name) return true;
      }
    }
  }
  // Don't recurse into functions (different scope)
  if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node)) return false;
  return ts.forEachChild(node, child => findConstDecl(child, name)) || false;
}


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
  lower: (node, ctx) => {
    const operand = ctx.lowerExpression((node as ts.DeleteExpression).expression);
    return deleteInChain(operand) ?? { kind: "UnaryOp", op: "delete", operand, strategy: DYNAMIC };
  },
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

const logicalAssignmentOps: Record<number, "??" | "||" | "&&"> = {
  [ts.SyntaxKind.QuestionQuestionEqualsToken]: "??",
  [ts.SyntaxKind.BarBarEqualsToken]: "||",
  [ts.SyntaxKind.AmpersandAmpersandEqualsToken]: "&&",
};

/** `a.b ||= c` is `a.b || (a.b = c)` with `a` evaluated once: nothing is assigned when the value stays */
function lowerLogicalAssignment(op: "??" | "||" | "&&", node: ts.BinaryExpression, ctx: LoweringContext): IRExpression {
  let read = ctx.lowerExpression(node.left);
  let target = read;
  if (read.kind === "PropertyAccess" || read.kind === "ElementAccess") {
    const object = hold(read.object);
    const index = read.kind === "ElementAccess" ? hold(read.index) : null;
    target = { ...read, object: object.again, ...(index && { index: index.again }) } as IRExpression;
    read = { ...read, object: object.first, ...(index && { index: index.first }) } as IRExpression;
  }
  const value = ctx.lowerExpression(node.right);
  if (value.kind === "Function" && !value.name && ts.isIdentifier(node.left)) value.name = node.left.text;
  return { kind: "Logical", op, strategy: DYNAMIC, left: read, right: { kind: "Assignment", op: "=", strategy: DYNAMIC, target, value } };
}

function lowerBinaryExpression(node: ts.BinaryExpression, ctx: LoweringContext): IRExpression {
  const op = node.operatorToken;

  // Nullish/logical assignment: ??=, ||=, &&=
  const logicalAssignment = logicalAssignmentOps[op.kind];
  if (logicalAssignment) return lowerLogicalAssignment(logicalAssignment, node, ctx);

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

    const target = ctx.lowerExpression(node.left);
    let value = ctx.lowerExpression(node.right);

    // Spec 12.14.4: If this is a simple `=` assignment and the LHS is an identifier,
    // infer function/class name from the assignment target.
    if (assignmentOps[op.kind] === "=" && ts.isIdentifier(node.left)) {
      const varName = node.left.text;
      // Infer name for anonymous function expressions
      if (value.kind === "Function" && (!value.name || value.name === "")) {
        value = { ...value, name: varName };
      }
      // Infer name for class expressions
      inferClassExpressionName(value, varName);
    }

    return { kind: "Assignment", op: assignmentOps[op.kind] as any, target, value, strategy: DYNAMIC };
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

  // in; `#field in object` asks for the private name
  if (op.kind === ts.SyntaxKind.InKeyword)
    return { kind: "BinaryOp", op: "in", left: ts.isPrivateIdentifier(node.left)
      ? { kind: "Literal", value: manglePropertyName(node.left), strategy: DYNAMIC } : ctx.lowerExpression(node.left), right: ctx.lowerExpression(node.right), strategy: DYNAMIC };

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
    } else if (ts.isBinaryExpression(el) && el.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      // Default value: [x = defaultVal] → x = access === undefined ? defaultVal : access
      const target = ctx.lowerExpression(el.left);
      const defaultVal = ctx.lowerExpression(el.right);
      assignments.push({
        kind: "Assignment", op: "=", strategy: DYNAMIC, target,
        value: {
          kind: "Conditional", strategy: DYNAMIC,
          condition: { kind: "BinaryOp", op: "===", strategy: DYNAMIC, left: access, right: { kind: "Literal", value: undefined, strategy: DYNAMIC } },
          consequent: defaultVal,
          alternate: { ...access },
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
  // extractedKeyExprs holds IR expressions for each extracted key (literals for static, identifiers for computed)
  const extractedKeyExprs: IRExpression[] = [];
  for (const prop of pattern.properties) {
    if (ts.isShorthandPropertyAssignment(prop)) {
      const name = (prop.name as any).text ?? prop.name.getText();
      extractedKeyExprs.push({ kind: "Literal", value: name, strategy: DYNAMIC });
      assignments.push({
        kind: "Assignment", op: "=", strategy: DYNAMIC,
        target: { kind: "Identifier", name, binding: "local", strategy: DYNAMIC },
        value: { kind: "PropertyAccess", object: { kind: "Identifier", name: sourceVar, binding: "local", strategy: DYNAMIC }, property: name, strategy: DYNAMIC },
      });
    } else if (ts.isPropertyAssignment(prop)) {
      const isComputed = ts.isComputedPropertyName(prop.name);
      let access: IRExpression;
      if (isComputed) {
        // Computed property: evaluate key at runtime, store in temp
        const computedExpr = ctx.lowerExpression((prop.name as ts.ComputedPropertyName).expression);
        const keyTmp = `$dkey_${_destructTmpId++}`;
        assignments.push({ kind: "VarDecl" as any, name: keyTmp, declKind: "const", strategy: DYNAMIC, init: computedExpr } as any);
        extractedKeyExprs.push({ kind: "Identifier", name: keyTmp, binding: "local", strategy: DYNAMIC });
        access = {
          kind: "ElementAccess", strategy: DYNAMIC,
          object: { kind: "Identifier", name: sourceVar, binding: "local", strategy: DYNAMIC },
          index: { kind: "Identifier", name: keyTmp, binding: "local", strategy: DYNAMIC },
        };
      } else {
        const key = (prop.name as any).text ?? prop.name.getText();
        extractedKeyExprs.push({ kind: "Literal", value: key, strategy: DYNAMIC });
        access = {
          kind: "PropertyAccess", strategy: DYNAMIC,
          object: { kind: "Identifier", name: sourceVar, binding: "local", strategy: DYNAMIC },
          property: key,
        };
      }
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
      // {...rest} = obj → rest = $runtime_objectRest(source, [already-extracted keys])
      const excludeArray: IRExpression = {
        kind: "ArrayLiteral", strategy: DYNAMIC,
        elements: extractedKeyExprs,
      };
      assignments.push({
        kind: "Assignment", op: "=", strategy: DYNAMIC,
        target: ctx.lowerExpression(prop.expression),
        value: {
          kind: "Call", strategy: DYNAMIC, thisArg: null,
          callee: { kind: "Identifier", name: "$runtime_objectRest", binding: "global", strategy: DYNAMIC },
          args: [
            { kind: "Identifier", name: sourceVar, binding: "local", strategy: DYNAMIC },
            excludeArray,
          ],
        },
      });
    }
  }
}

/** Infer function/class name for anonymous function definitions used as default values in destructuring */
function inferFnNameForDefault(expr: IRExpression, name: string): IRExpression {
  if (expr.kind === "Function" && (!expr.name || expr.name === "")) {
    return { ...expr, name };
  }
  inferClassExpressionName(expr, name);
  return expr;
}

/** Generate a const-check throw if the target is a const binding */
function emitConstCheck(target: ts.Node, assignments: any[], ctx: LoweringContext): void {
  if (ts.isIdentifier(target) && isConstBinding(target, ctx)) {
    // Emit: $runtime_throwTypeError("Assignment to constant variable 'name'")
    assignments.push({
      kind: "Call", strategy: DYNAMIC, thisArg: null,
      callee: { kind: "Identifier", name: "$runtime_throwTypeError", binding: "global", strategy: DYNAMIC },
      args: [{ kind: "Literal", value: `Assignment to constant variable '${target.text}'`, strategy: DYNAMIC }],
    });
  }
}


/**
 * Pre-evaluate dynamic parts of an assignment target (ES spec: evaluate lref before rhs).
 * For ElementAccess/PropertyAccess targets, this emits temp vars to hold the base object
 * and computed index, replacing the target's sub-expressions with temp references.
 * This ensures side effects in the target (e.g. yield) happen before iterator.next().
 */
function preEvaluateTarget(target: IRExpression, stmts: any[], ctx: LoweringContext): void {
  if (target.kind === "ElementAccess") {
    // Pre-evaluate object and index into temporaries
    const objTmp = `$dtarget_obj_${_destructTmpId++}`;
    const idxTmp = `$dtarget_idx_${_destructTmpId++}`;
    stmts.push({ kind: "VarDecl", name: objTmp, declKind: "const", strategy: DYNAMIC, init: target.object });
    stmts.push({ kind: "VarDecl", name: idxTmp, declKind: "const", strategy: DYNAMIC, init: target.index });
    target.object = { kind: "Identifier", name: objTmp, binding: "local", strategy: DYNAMIC };
    target.index = { kind: "Identifier", name: idxTmp, binding: "local", strategy: DYNAMIC };
  } else if (target.kind === "PropertyAccess" && typeof target.property === "object") {
    // Computed property access — pre-evaluate the object
    const objTmp = `$dtarget_obj_${_destructTmpId++}`;
    stmts.push({ kind: "VarDecl", name: objTmp, declKind: "const", strategy: DYNAMIC, init: target.object });
    target.object = { kind: "Identifier", name: objTmp, binding: "local", strategy: DYNAMIC };
  }
  // For Identifier or simple PropertyAccess targets, no pre-evaluation needed
}

/** Lower destructuring assignment: ({x, y} = expr) or ([a, b] = expr) */
function lowerDestructuringAssignment(node: ts.BinaryExpression, ctx: LoweringContext): IRExpression {
  const tmpName = `$destruct_${_destructTmpId++}`;
  const rhs = ctx.lowerExpression(node.right);

  // Build a sequence: $tmp = rhs, extract properties, return $tmp
  const assignments: IRExpression[] = [];

  if (ts.isObjectLiteralExpression(node.left)) {
    // Object destructuring: ({x, y} = obj) → $tmp = obj; RequireObjectCoercible($tmp); x = $tmp.x; y = $tmp.y
    // RequireObjectCoercible: throw TypeError for null/undefined (ES §13.15.5.3)
    assignments.push({
      kind: "Call", strategy: DYNAMIC, thisArg: null,
      callee: { kind: "Identifier", name: "$runtime_requireObjectCoercible", binding: "global", strategy: DYNAMIC },
      args: [{ kind: "Identifier", name: tmpName, binding: "local", strategy: DYNAMIC }],
    });
    // extractedKeyExprs holds IR expressions for each extracted key (literals for static, identifiers for computed)
    const extractedKeyExprs: IRExpression[] = [];
    for (const prop of node.left.properties) {
      if (ts.isShorthandPropertyAssignment(prop)) {
        const name = (prop.name as any).text ?? prop.name.getText();
        extractedKeyExprs.push({ kind: "Literal", value: name, strategy: DYNAMIC });
        emitConstCheck(prop.name, assignments, ctx);
        const propAccess: IRExpression = { kind: "PropertyAccess", object: { kind: "Identifier", name: tmpName, binding: "local", strategy: DYNAMIC }, property: name, strategy: DYNAMIC };
        const target: IRExpression = { kind: "Identifier", name, binding: "local", strategy: DYNAMIC };
        if (prop.objectAssignmentInitializer) {
          // {x = defaultVal} = obj → x = obj.x === undefined ? defaultVal : obj.x
          const defaultVal = inferFnNameForDefault(ctx.lowerExpression(prop.objectAssignmentInitializer), name);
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
        const isComputed = ts.isComputedPropertyName(prop.name);
        let propAccess: IRExpression;
        if (isComputed) {
          // Computed property: evaluate key at runtime, convert to property key (ES §12.2.6.7:
          // ToPropertyKey triggers toString BEFORE target evaluation), store in temp
          const computedExpr = ctx.lowerExpression((prop.name as ts.ComputedPropertyName).expression);
          const keyTmp = `$dkey_${_destructTmpId++}`;
          // Call ToPropertyKey immediately (triggers toString on the computed key)
          const toKeyExpr: IRExpression = {
            kind: "Call", strategy: DYNAMIC, thisArg: null,
            callee: { kind: "Identifier", name: "$runtime_toPropertyKey", binding: "global", strategy: DYNAMIC },
            args: [computedExpr],
          };
          assignments.push({ kind: "VarDecl" as any, name: keyTmp, declKind: "const", strategy: DYNAMIC, init: toKeyExpr } as any);
          extractedKeyExprs.push({ kind: "Identifier", name: keyTmp, binding: "local", strategy: DYNAMIC });
          propAccess = {
            kind: "ElementAccess", strategy: DYNAMIC,
            object: { kind: "Identifier", name: tmpName, binding: "local", strategy: DYNAMIC },
            index: { kind: "Identifier", name: keyTmp, binding: "local", strategy: DYNAMIC },
          };
        } else {
          const key = (prop.name as any).text ?? prop.name.getText();
          extractedKeyExprs.push({ kind: "Literal", value: key, strategy: DYNAMIC });
          propAccess = { kind: "PropertyAccess", object: { kind: "Identifier", name: tmpName, binding: "local", strategy: DYNAMIC }, property: key, strategy: DYNAMIC };
        }
        // Nested array pattern: { a: [x, y] } = obj
        if (ts.isArrayLiteralExpression(prop.initializer)) {
          const tmp = `$dnest_${_destructTmpId++}`;
          assignments.push({ kind: "VarDecl" as any, name: tmp, declKind: "const", strategy: DYNAMIC, init: propAccess } as any);
          emitArrayDestructAssignments(prop.initializer, tmp, assignments, ctx);
        } else if (ts.isObjectLiteralExpression(prop.initializer)) {
          // Nested object pattern: { a: { b } } = obj
          const tmp = `$dnest_${_destructTmpId++}`;
          assignments.push({ kind: "VarDecl" as any, name: tmp, declKind: "const", strategy: DYNAMIC, init: propAccess } as any);
          emitObjectDestructAssignments(prop.initializer, tmp, assignments, ctx);
        } else {
          // Check if initializer is an assignment (x = default) for destructuring with rename + default
          let target: IRExpression;
          let defaultVal: IRExpression | null = null;
          if (ts.isBinaryExpression(prop.initializer) && prop.initializer.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
            emitConstCheck(prop.initializer.left, assignments, ctx);
            target = ctx.lowerExpression(prop.initializer.left);
            const targetName = ts.isIdentifier(prop.initializer.left) ? prop.initializer.left.text : null;
            defaultVal = ctx.lowerExpression(prop.initializer.right);
            if (targetName) defaultVal = inferFnNameForDefault(defaultVal, targetName);
          } else {
            emitConstCheck(prop.initializer, assignments, ctx);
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
        }
      } else if (ts.isSpreadAssignment(prop)) {
        // {...rest} = obj → rest = $runtime_objectRest($tmp, [already-extracted keys])
        emitConstCheck(prop.expression, assignments, ctx);
        const target = ctx.lowerExpression(prop.expression);
        const excludeArray: IRExpression = {
          kind: "ArrayLiteral", strategy: DYNAMIC,
          elements: extractedKeyExprs,
        };
        assignments.push({ kind: "Assignment", op: "=", strategy: DYNAMIC, target,
          value: {
            kind: "Call", strategy: DYNAMIC, thisArg: null,
            callee: { kind: "Identifier", name: "$runtime_objectRest", binding: "global", strategy: DYNAMIC },
            args: [
              { kind: "Identifier", name: tmpName, binding: "local", strategy: DYNAMIC },
              excludeArray,
            ],
          },
        });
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

    // Track whether the iterator has been exhausted (done === true)
    const iterDoneName = `$diterDone_${_destructTmpId++}`;
    assignments.push({ kind: "VarDecl" as any, name: iterDoneName, declKind: "let", strategy: DYNAMIC,
      init: { kind: "Literal", value: false, strategy: DYNAMIC },
    } as any);

    const hasSpread = node.left.elements.some((e: any) => ts.isSpreadElement(e));

    // Collect element-processing statements into tryBody so we can wrap in try/finally
    // for IteratorClose. This ensures the iterator is closed even if an exception occurs
    // during element evaluation (e.g. generator return causing GeneratorReturnException).
    const tryBody: any[] = [];

    for (let i = 0; i < node.left.elements.length; i++) {
      const elem = node.left.elements[i];
      if (ts.isOmittedExpression(elem)) {
        // Elision — advance iterator but discard value
        const stepTmp = `$dstep_${_destructTmpId++}`;
        tryBody.push({ kind: "VarDecl" as any, name: stepTmp, declKind: "const", strategy: DYNAMIC,
          init: { kind: "Call", strategy: DYNAMIC,
            thisArg: { kind: "Identifier", name: iterName, binding: "local", strategy: DYNAMIC },
            callee: { kind: "PropertyAccess", strategy: DYNAMIC, object: { kind: "Identifier", name: iterName, binding: "local", strategy: DYNAMIC }, property: "next" },
            args: [],
          },
        } as any);
        // Update done flag: if (!$iterDone) $iterDone = stepTmp.done
        tryBody.push({
          kind: "If",
          condition: { kind: "UnaryOp", op: "!", strategy: DYNAMIC,
            operand: { kind: "Identifier", name: iterDoneName, binding: "local", strategy: DYNAMIC } },
          then: {
            kind: "ExpressionStmt",
            expression: { kind: "Assignment", op: "=", strategy: DYNAMIC,
              target: { kind: "Identifier", name: iterDoneName, binding: "local", strategy: DYNAMIC },
              value: { kind: "PropertyAccess", strategy: DYNAMIC,
                object: { kind: "Identifier", name: stepTmp, binding: "local", strategy: DYNAMIC }, property: "done" },
            },
          },
          else_: null,
        } as any);
        continue;
      }
      if (ts.isSpreadElement(elem)) {
        // Rest element: per spec, evaluate target BEFORE collecting remaining values
        // (AssignmentRestElement: step 1a evaluates target, steps 2+ collect values)
        const restExpr: IRExpression = { kind: "Call", strategy: DYNAMIC, thisArg: null,
          callee: { kind: "Identifier", name: "$runtime_iteratorRest", binding: "global", strategy: DYNAMIC },
          args: [{ kind: "Identifier", name: iterName, binding: "local", strategy: DYNAMIC }],
        };
        if (ts.isArrayLiteralExpression(elem.expression)) {
          const restTmp = `$dnest_${_destructTmpId++}`;
          tryBody.push({ kind: "VarDecl" as any, name: restTmp, declKind: "const", strategy: DYNAMIC, init: restExpr } as any);
          emitArrayDestructAssignments(elem.expression, restTmp, tryBody, ctx);
        } else if (ts.isObjectLiteralExpression(elem.expression)) {
          const restTmp = `$dnest_${_destructTmpId++}`;
          tryBody.push({ kind: "VarDecl" as any, name: restTmp, declKind: "const", strategy: DYNAMIC, init: restExpr } as any);
          emitObjectDestructAssignments(elem.expression, restTmp, tryBody, ctx);
        } else {
          emitConstCheck(elem.expression, tryBody, ctx);
          // Pre-evaluate target BEFORE collecting rest values
          const restTarget = ctx.lowerExpression(elem.expression);
          preEvaluateTarget(restTarget, tryBody, ctx);
          tryBody.push({ kind: "ExpressionStmt",
            expression: { kind: "Assignment", op: "=", strategy: DYNAMIC,
              target: restTarget, value: restExpr }});
        }
        // Rest element exhausts the iterator — mark as done
        tryBody.push({ kind: "ExpressionStmt",
          expression: { kind: "Assignment", op: "=", strategy: DYNAMIC,
            target: { kind: "Identifier", name: iterDoneName, binding: "local", strategy: DYNAMIC },
            value: { kind: "Literal", value: true, strategy: DYNAMIC } } });
        continue;
      }

      // ES spec: for non-pattern targets, evaluate target BEFORE calling next()
      // (AssignmentElement: step 1 evaluates target, step 2 calls IteratorStepValue)
      // Pre-evaluate non-trivial targets (computed properties with side effects)
      let target: IRExpression;
      let defaultValue: IRExpression | null = null;
      let isPatternTarget = false;

      if (ts.isBinaryExpression(elem) && elem.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        if (ts.isArrayLiteralExpression(elem.left) || ts.isObjectLiteralExpression(elem.left)) {
          isPatternTarget = true;
          target = null as any; // not used for pattern targets
        } else {
          emitConstCheck(elem.left, tryBody, ctx);
          target = ctx.lowerExpression(elem.left);
          preEvaluateTarget(target, tryBody, ctx);
          defaultValue = ctx.lowerExpression(elem.right);
          if (ts.isIdentifier(elem.left)) {
            defaultValue = inferFnNameForDefault(defaultValue, elem.left.text);
          }
        }
      } else if (ts.isArrayLiteralExpression(elem) || ts.isObjectLiteralExpression(elem)) {
        isPatternTarget = true;
        target = null as any;
      } else {
        emitConstCheck(elem, tryBody, ctx);
        target = ctx.lowerExpression(elem);
        preEvaluateTarget(target, tryBody, ctx);
      }

      // Call iterator.next() — wrapped in try/catch to mark done on iterator error
      // Per ES §13.15.5.5 step 2b: if IteratorStep throws, set done=true then re-throw
      const stepTmp = `$dstep_${_destructTmpId++}`;
      const iterErrTmp = `$diterr_${_destructTmpId++}`;
      // Declare stepTmp outside try so it's accessible after
      tryBody.push({ kind: "VarDecl" as any, name: stepTmp, declKind: "let", strategy: DYNAMIC,
        init: { kind: "Literal", value: undefined, strategy: DYNAMIC } } as any);
      tryBody.push({
        kind: "TryCatchFinally",
        tryBlock: [
          { kind: "ExpressionStmt",
            expression: { kind: "Assignment", op: "=", strategy: DYNAMIC,
              target: { kind: "Identifier", name: stepTmp, binding: "local", strategy: DYNAMIC },
              value: { kind: "Call", strategy: DYNAMIC,
                thisArg: { kind: "Identifier", name: iterName, binding: "local", strategy: DYNAMIC },
                callee: { kind: "PropertyAccess", strategy: DYNAMIC, object: { kind: "Identifier", name: iterName, binding: "local", strategy: DYNAMIC }, property: "next" },
                args: [],
              },
            },
          },
        ],
        catchParam: iterErrTmp,
        catchBlock: [
          // Mark iterator as done (prevents IteratorClose)
          { kind: "ExpressionStmt",
            expression: { kind: "Assignment", op: "=", strategy: DYNAMIC,
              target: { kind: "Identifier", name: iterDoneName, binding: "local", strategy: DYNAMIC },
              value: { kind: "Literal", value: true, strategy: DYNAMIC },
            },
          },
          // Re-throw the error
          { kind: "Throw", value: { kind: "Identifier", name: iterErrTmp, binding: "local", strategy: DYNAMIC } },
        ],
        finallyBlock: null,
      } as any);

      // Update done flag: if (!$iterDone) $iterDone = stepTmp.done
      tryBody.push({
        kind: "If",
        condition: { kind: "UnaryOp", op: "!", strategy: DYNAMIC,
          operand: { kind: "Identifier", name: iterDoneName, binding: "local", strategy: DYNAMIC } },
        then: {
          kind: "ExpressionStmt",
          expression: { kind: "Assignment", op: "=", strategy: DYNAMIC,
            target: { kind: "Identifier", name: iterDoneName, binding: "local", strategy: DYNAMIC },
            value: { kind: "PropertyAccess", strategy: DYNAMIC,
              object: { kind: "Identifier", name: stepTmp, binding: "local", strategy: DYNAMIC }, property: "done" },
          },
        },
        else_: null,
      } as any);

      // Extract value: use $iterDone (already read from stepTmp.done) to avoid double-read
      const valueExpr: IRExpression = {
        kind: "Conditional", strategy: DYNAMIC,
        condition: { kind: "Identifier", name: iterDoneName, binding: "local", strategy: DYNAMIC },
        consequent: { kind: "Literal", value: undefined, strategy: DYNAMIC },
        alternate: { kind: "PropertyAccess", strategy: DYNAMIC,
          object: { kind: "Identifier", name: stepTmp, binding: "local", strategy: DYNAMIC }, property: "value" },
      };

      // Handle pattern targets (nested array/object destructuring)
      if (isPatternTarget) {
        if (ts.isBinaryExpression(elem) && elem.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
          // Nested pattern with default: [{ a } = defaultVal] or [[a] = defaultVal]
          const defVal = ctx.lowerExpression(elem.right);
          const valTmp = `$dval_${_destructTmpId++}`;
          tryBody.push({ kind: "VarDecl" as any, name: valTmp, declKind: "const", strategy: DYNAMIC, init: valueExpr } as any);
          const resolvedExpr: IRExpression = {
            kind: "Conditional", strategy: DYNAMIC,
            condition: { kind: "BinaryOp", op: "===", strategy: DYNAMIC,
              left: { kind: "Identifier", name: valTmp, binding: "local", strategy: DYNAMIC },
              right: { kind: "Literal", value: undefined, strategy: DYNAMIC } },
            consequent: defVal,
            alternate: { kind: "Identifier", name: valTmp, binding: "local", strategy: DYNAMIC },
          };
          const nestedTmp = `$dnest_${_destructTmpId++}`;
          tryBody.push({ kind: "VarDecl" as any, name: nestedTmp, declKind: "const", strategy: DYNAMIC, init: resolvedExpr } as any);
          if (ts.isArrayLiteralExpression(elem.left)) {
            emitArrayDestructAssignments(elem.left, nestedTmp, tryBody, ctx);
          } else {
            emitObjectDestructAssignments(elem.left as ts.ObjectLiteralExpression, nestedTmp, tryBody, ctx);
          }
        } else if (ts.isArrayLiteralExpression(elem)) {
          const nestedTmp = `$dnest_${_destructTmpId++}`;
          tryBody.push({ kind: "VarDecl" as any, name: nestedTmp, declKind: "const", strategy: DYNAMIC, init: valueExpr } as any);
          emitArrayDestructAssignments(elem, nestedTmp, tryBody, ctx);
        } else if (ts.isObjectLiteralExpression(elem)) {
          const nestedTmp = `$dnest_${_destructTmpId++}`;
          tryBody.push({ kind: "VarDecl" as any, name: nestedTmp, declKind: "const", strategy: DYNAMIC, init: valueExpr } as any);
          emitObjectDestructAssignments(elem, nestedTmp, tryBody, ctx);
        }
        continue;
      }

      if (defaultValue) {
        const valTmp = `$dval_${_destructTmpId++}`;
        tryBody.push({ kind: "VarDecl" as any, name: valTmp, declKind: "const", strategy: DYNAMIC, init: valueExpr } as any);
        tryBody.push({ kind: "ExpressionStmt",
          expression: { kind: "Assignment", op: "=", strategy: DYNAMIC, target,
            value: { kind: "Conditional", strategy: DYNAMIC,
              condition: { kind: "BinaryOp", op: "===", strategy: DYNAMIC,
                left: { kind: "Identifier", name: valTmp, binding: "local", strategy: DYNAMIC },
                right: { kind: "Literal", value: undefined, strategy: DYNAMIC } },
              consequent: defaultValue,
              alternate: { kind: "Identifier", name: valTmp, binding: "local", strategy: DYNAMIC } },
          },
        });
      } else {
        tryBody.push({ kind: "ExpressionStmt",
          expression: { kind: "Assignment", op: "=", strategy: DYNAMIC, target, value: valueExpr }});
      }
    }

    // Iterator close strategy:
    // 1. Each .next() is wrapped in try/catch to set $iterDone=true on iterator error
    // 2. After successful processing: call IteratorClose (can throw, e.g. null return)
    // 3. Wrap in try/catch: if body throws, call IteratorCloseSafe (suppresses close errors)
    //    then re-throw the original error
    const stmtKinds = new Set(["VarDecl", "If", "Throw", "TryCatchFinally", "ExpressionStmt", "Block"]);
    const tryBodyStmts = tryBody.map((a: any) => stmtKinds.has(a.kind) ? a : ({ kind: "ExpressionStmt", expression: a }));

    // Add the normal-completion IteratorClose at the end of the try body
    tryBodyStmts.push({
      kind: "If",
      condition: { kind: "UnaryOp", op: "!", strategy: DYNAMIC,
        operand: { kind: "Identifier", name: iterDoneName, binding: "local", strategy: DYNAMIC } },
      then: {
        kind: "ExpressionStmt",
        expression: {
          kind: "Call", strategy: DYNAMIC, thisArg: null,
          callee: { kind: "Identifier", name: "$runtime_iteratorClose", binding: "global", strategy: DYNAMIC },
          args: [{ kind: "Identifier", name: iterName, binding: "local", strategy: DYNAMIC }],
        },
      },
      else_: null,
    });

    // Wrap body to ensure IteratorClose on errors.
    // In generators: catchAll (catches GeneratorReturnException), use IteratorClose (can throw)
    // Outside generators: catch JSException, use IteratorCloseSafe (suppresses close errors)
    {
      const isGen = ctx.isGeneratorContext;
      // For generators, IteratorClose errors should propagate (e.g. null return → TypeError)
      const closeFn = isGen ? "$runtime_iteratorClose" : "$runtime_iteratorCloseSafe";

      const catchErr = `$dcatcherr_${_destructTmpId++}`;
      assignments.push({
        kind: "TryCatchFinally",
        catchAll: isGen, // catch System.Exception in generators, JSException otherwise
        tryBlock: tryBodyStmts,
        catchParam: catchErr,
        catchBlock: [
          {
            kind: "If",
            condition: { kind: "UnaryOp", op: "!", strategy: DYNAMIC,
              operand: { kind: "Identifier", name: iterDoneName, binding: "local", strategy: DYNAMIC } },
            then: {
              kind: "ExpressionStmt",
              expression: {
                kind: "Call", strategy: DYNAMIC, thisArg: null,
                callee: { kind: "Identifier", name: closeFn, binding: "global", strategy: DYNAMIC },
                args: [{ kind: "Identifier", name: iterName, binding: "local", strategy: DYNAMIC }],
              },
            },
            else_: null,
          },
          { kind: "Throw", value: { kind: "Identifier", name: catchErr, binding: "local", strategy: DYNAMIC } },
        ],
        finallyBlock: null,
      } as any);
    }
  }

  // In generator context: emit destructuring inline (no IIFE, so yield/GeneratorReturnException works)
  if (ctx.isGeneratorContext) {
    const stmtKindSet = new Set(["VarDecl", "If", "Throw", "TryCatchFinally", "ExpressionStmt", "Block"]);
    ctx.pendingStatements.push(
      { kind: "VarDecl", name: tmpName, declKind: "const", strategy: DYNAMIC, init: rhs },
      ...assignments.map((a: any) => stmtKindSet.has(a.kind) ? a : ({ kind: "ExpressionStmt", expression: a })),
    );
    return { kind: "Identifier", name: tmpName, binding: "local", strategy: DYNAMIC };
  }

  // Non-generator: wrap in an IIFE that performs the destructuring
  // ($tmp => { x = $tmp.x; y = $tmp.y; return $tmp; })(rhs)
  const body: any[] = [
    ...assignments.map(a => { const k = (a as any).kind; return (k === "VarDecl" || k === "If" || k === "Throw" || k === "TryCatchFinally") ? a : ({ kind: "ExpressionStmt", expression: a }); }),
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
