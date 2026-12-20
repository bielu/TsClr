import * as ts from "../../syntax";
import type { IRStatement, IRExpression } from "../../ir/nodes";
import type { LoweringContext } from "../lowerer";
import { DYNAMIC } from "../lowerer";
import { inferClassExpressionName } from "../statements/variables";

/** Lower nested array destructuring from an already-lowered IR expression */
function lowerNestedArrayDestructuring(
  pattern: ts.ArrayBindingPattern,
  source: IRExpression,
  declKind: "let" | "const" | "var",
  stmts: IRStatement[],
  ctx: LoweringContext,
): void {
  const tmp = ctx.tmpName("narr");
  stmts.push({ kind: "VarDecl", name: tmp, declKind: "const", strategy: DYNAMIC, init: source });
  lowerArrayDestructuringFromIdent(pattern, tmp, declKind, stmts, ctx);
}

/** Lower nested object destructuring from an already-lowered IR expression */
function lowerNestedObjectDestructuring(
  pattern: ts.ObjectBindingPattern,
  source: IRExpression,
  declKind: "let" | "const" | "var",
  stmts: IRStatement[],
  ctx: LoweringContext,
): void {
  const tmp = ctx.tmpName("nobj");
  stmts.push({ kind: "VarDecl", name: tmp, declKind, strategy: DYNAMIC, init: source });
  for (const prop of pattern.elements) {
    if (ts.isOmittedExpression(prop)) continue;
    const key = prop.propertyName ? ((prop.propertyName as ts.Identifier).text ?? prop.propertyName.getText()) : (prop.name as ts.Identifier).text;
    const propAccess: IRExpression = {
      kind: "PropertyAccess", strategy: DYNAMIC,
      object: { kind: "Identifier", name: tmp, binding: "local", strategy: DYNAMIC },
      property: key,
    };
    if (ts.isIdentifier(prop.name)) {
      stmts.push({ kind: "VarDecl", name: prop.name.text, declKind, init: propAccess, strategy: DYNAMIC });
    } else if (ts.isArrayBindingPattern(prop.name)) {
      lowerNestedArrayDestructuring(prop.name, propAccess, declKind, stmts, ctx);
    } else if (ts.isObjectBindingPattern(prop.name)) {
      lowerNestedObjectDestructuring(prop.name, propAccess, declKind, stmts, ctx);
    }
  }
}

/** Lower object destructuring pattern to a series of property accesses */
export function lowerObjectDestructuring(
  pattern: ts.ObjectBindingPattern,
  init: ts.Expression | undefined,
  declKind: "let" | "const" | "var",
  stmts: IRStatement[],
  ctx: LoweringContext,
): void {
  const tmp = ctx.tmpName("dest");
  stmts.push({
    kind: "VarDecl", name: tmp, declKind, strategy: DYNAMIC,
    init: init ? ctx.lowerExpression(init) : null,
  });
  lowerObjectDestructuringFromIdent(pattern, tmp, declKind, stmts, ctx);
}

/** Lower object destructuring when the source is already in a named variable */
export function lowerObjectDestructuringFromIdent(
  pattern: ts.ObjectBindingPattern,
  sourceName: string,
  declKind: "let" | "const" | "var",
  stmts: IRStatement[],
  ctx: LoweringContext,
): void {
  // RequireObjectCoercible: throw TypeError for null/undefined (ES §13.3.3.5)
  stmts.push({
    kind: "ExpressionStmt",
    expression: {
      kind: "Call", strategy: DYNAMIC, thisArg: null,
      callee: { kind: "Identifier", name: "$runtime_requireObjectCoercible", binding: "global", strategy: DYNAMIC },
      args: [{ kind: "Identifier", name: sourceName, binding: "local", strategy: DYNAMIC }],
    },
  });

  // Collect key expressions for non-rest properties (for building rest exclude list)
  // For computed keys, we store a temp variable name; for static keys, a literal string.
  const namedKeyExprs: IRExpression[] = [];
  // Pre-pass: for computed keys, we need to evaluate them before use.
  // We'll store computed key temp names here, keyed by element index.
  const computedKeyTmpMap = new Map<number, string>();
  for (let i = 0; i < pattern.elements.length; i++) {
    const el = pattern.elements[i];
    if (ts.isOmittedExpression(el)) continue;
    if (el.dotDotDotToken) continue;
    const isComputed = el.propertyName && ts.isComputedPropertyName(el.propertyName);
    if (isComputed) {
      const computedExpr = ctx.lowerExpression((el.propertyName as ts.ComputedPropertyName).expression);
      const keyTmp = ctx.tmpName("dkey");
      stmts.push({ kind: "VarDecl", name: keyTmp, declKind: "const", strategy: DYNAMIC, init: computedExpr });
      computedKeyTmpMap.set(i, keyTmp);
      namedKeyExprs.push({ kind: "Identifier", name: keyTmp, binding: "local", strategy: DYNAMIC });
    } else {
      const propName = el.propertyName
        ? ((el.propertyName as ts.Identifier).text ?? el.propertyName.getText())
        : (ts.isIdentifier(el.name) ? el.name.text : el.name.getText());
      namedKeyExprs.push({ kind: "Literal", value: propName, strategy: DYNAMIC });
    }
  }

  for (let i = 0; i < pattern.elements.length; i++) {
    const el = pattern.elements[i];
    if (ts.isOmittedExpression(el)) continue;

    // Fix 2: Rest in object destructuring
    if (el.dotDotDotToken) {
      if (ts.isIdentifier(el.name)) {
        // Build: $runtime_objectRest(source, [key1, key2, ...])
        const excludeArray: IRExpression = {
          kind: "ArrayLiteral", strategy: DYNAMIC,
          elements: namedKeyExprs,
        };
        stmts.push({
          kind: "VarDecl", name: el.name.text, declKind, strategy: DYNAMIC,
          init: {
            kind: "Call", strategy: DYNAMIC, thisArg: null,
            callee: { kind: "Identifier", name: "$runtime_objectRest", binding: "global", strategy: DYNAMIC },
            args: [
              { kind: "Identifier", name: sourceName, binding: "local", strategy: DYNAMIC },
              excludeArray,
            ],
          },
        });
      }
      continue;
    }

    // Fix 3: Computed destructuring key
    const isComputed = el.propertyName && ts.isComputedPropertyName(el.propertyName);

    let access: IRExpression;
    if (isComputed) {
      // Use the pre-computed temp variable from the pre-pass (avoids double evaluation)
      const keyTmp = computedKeyTmpMap.get(i);
      const indexExpr: IRExpression = keyTmp
        ? { kind: "Identifier", name: keyTmp, binding: "local", strategy: DYNAMIC }
        : ctx.lowerExpression((el.propertyName as ts.ComputedPropertyName).expression);
      access = {
        kind: "ElementAccess", strategy: DYNAMIC,
        object: { kind: "Identifier", name: sourceName, binding: "local", strategy: DYNAMIC },
        index: indexExpr,
      };
    } else {
      const propName = el.propertyName
        ? ((el.propertyName as ts.Identifier).text ?? el.propertyName.getText())
        : (ts.isIdentifier(el.name) ? el.name.text : el.name.getText());

      access = {
        kind: "PropertyAccess", property: propName, strategy: DYNAMIC,
        object: { kind: "Identifier", name: sourceName, binding: "local", strategy: DYNAMIC },
      };
    }

    let value: IRExpression = access;
    if (el.initializer) {
      let defaultVal = ctx.lowerExpression(el.initializer);
      // Infer function/class name from binding identifier (ES §14.1.20)
      if (ts.isIdentifier(el.name)) {
        if (defaultVal.kind === "Function" && (!defaultVal.name || defaultVal.name === "")) {
          defaultVal = { ...defaultVal, name: el.name.text };
        }
        inferClassExpressionName(defaultVal, el.name.text);
      }
      value = {
        kind: "Conditional", strategy: DYNAMIC,
        condition: {
          kind: "BinaryOp", op: "===", strategy: DYNAMIC,
          left: access,
          right: { kind: "Literal", value: undefined, strategy: DYNAMIC },
        },
        consequent: defaultVal,
        alternate: access,
      };
    }

    if (ts.isIdentifier(el.name)) {
      stmts.push({ kind: "VarDecl", name: el.name.text, declKind, init: value, strategy: DYNAMIC });
    } else if (ts.isObjectBindingPattern(el.name)) {
      const nestedTmp = ctx.tmpName("nest");
      stmts.push({ kind: "VarDecl", name: nestedTmp, declKind, init: value, strategy: DYNAMIC });
      lowerObjectDestructuringFromIdent(el.name, nestedTmp, declKind, stmts, ctx);
    } else if (ts.isArrayBindingPattern(el.name)) {
      lowerNestedArrayDestructuring(el.name, value, declKind, stmts, ctx);
    }
  }
}

/** Lower array destructuring when the source is already in a named variable */
export function lowerArrayDestructuringFromIdent(
  pattern: ts.ArrayBindingPattern,
  sourceName: string,
  declKind: "let" | "const" | "var",
  stmts: IRStatement[],
  ctx: LoweringContext,
): void {
  // Use iterator protocol: get iterator, then call .next() for each element
  const iterName = ctx.tmpName("dstr_iter");
  const resultName = ctx.tmpName("dstr_result");
  const sourceIdent: IRExpression = { kind: "Identifier", name: sourceName, binding: "local", strategy: DYNAMIC };

  // const $iter = $runtime_getIterator(source)
  stmts.push({
    kind: "VarDecl", name: iterName, declKind: "const", strategy: DYNAMIC,
    init: {
      kind: "Call", strategy: DYNAMIC, thisArg: null,
      callee: { kind: "Identifier", name: "$runtime_getIterator", binding: "global", strategy: DYNAMIC },
      args: [sourceIdent],
    },
  });

  // Track whether the iterator has been exhausted (done === true)
  const iterDoneName = ctx.tmpName("dstr_iterDone");
  const hasRest = pattern.elements.some(el => !ts.isOmittedExpression(el) && (el as ts.BindingElement).dotDotDotToken);
  stmts.push({
    kind: "VarDecl", name: iterDoneName, declKind: "let", strategy: DYNAMIC,
    init: { kind: "Literal", value: false, strategy: DYNAMIC },
  });

  for (let i = 0; i < pattern.elements.length; i++) {
    const el = pattern.elements[i];
    const bindEl = ts.isOmittedExpression(el) ? null : el as ts.BindingElement;

    if (bindEl?.dotDotDotToken) {
      // Rest element: collect remaining values into array
      const restExpr: IRExpression = {
        kind: "Call", strategy: DYNAMIC, thisArg: null,
        callee: { kind: "Identifier", name: "$runtime_iteratorRest", binding: "global", strategy: DYNAMIC },
        args: [{ kind: "Identifier", name: iterName, binding: "local", strategy: DYNAMIC }],
      };
      if (ts.isIdentifier(bindEl.name)) {
        stmts.push({ kind: "VarDecl", name: bindEl.name.text, declKind, strategy: DYNAMIC, init: restExpr });
      } else if (ts.isArrayBindingPattern(bindEl.name)) {
        // ...[a, b] — rest into nested array destructuring
        const tmpRest = ctx.tmpName("dstr_rest");
        stmts.push({ kind: "VarDecl", name: tmpRest, declKind: "const", strategy: DYNAMIC, init: restExpr });
        lowerArrayDestructuringFromIdent(bindEl.name, tmpRest, declKind, stmts, ctx);
      } else if (ts.isObjectBindingPattern(bindEl.name)) {
        // ...{a, b} — rest into nested object destructuring
        const tmpRest = ctx.tmpName("dstr_rest");
        stmts.push({ kind: "VarDecl", name: tmpRest, declKind: "const", strategy: DYNAMIC, init: restExpr });
        lowerObjectDestructuringFromIdent(bindEl.name, tmpRest, declKind, stmts, ctx);
      }
      continue;
    }

    // Call iterator.next()
    const stepResultName = resultName + "_" + i;
    stmts.push({
      kind: "VarDecl", name: stepResultName, declKind: "const", strategy: DYNAMIC,
      init: {
        kind: "Call", strategy: DYNAMIC,
        thisArg: { kind: "Identifier", name: iterName, binding: "local", strategy: DYNAMIC },
        callee: {
          kind: "PropertyAccess", strategy: DYNAMIC,
          object: { kind: "Identifier", name: iterName, binding: "local", strategy: DYNAMIC },
          property: "next",
        },
        args: [],
      },
    });

    // Update done flag: if (!$iterDone) $iterDone = stepResult.done
    stmts.push({
      kind: "If",
      condition: {
        kind: "UnaryOp", op: "!", strategy: DYNAMIC,
        operand: { kind: "Identifier", name: iterDoneName, binding: "local", strategy: DYNAMIC },
      },
      then: {
        kind: "ExpressionStmt",
        expression: {
          kind: "Assignment", op: "=", strategy: DYNAMIC,
          target: { kind: "Identifier", name: iterDoneName, binding: "local", strategy: DYNAMIC },
          value: { kind: "PropertyAccess", strategy: DYNAMIC,
            object: { kind: "Identifier", name: stepResultName, binding: "local", strategy: DYNAMIC }, property: "done" },
        },
      },
      else_: null,
    });

    if (!bindEl) continue; // Omitted expression (elision) — just advance iterator

    // Extract value: result.done ? undefined : result.value
    const valueExpr: IRExpression = {
      kind: "Conditional", strategy: DYNAMIC,
      condition: {
        kind: "PropertyAccess", strategy: DYNAMIC,
        object: { kind: "Identifier", name: stepResultName, binding: "local", strategy: DYNAMIC },
        property: "done",
      },
      consequent: { kind: "Literal", value: undefined, strategy: DYNAMIC },
      alternate: {
        kind: "PropertyAccess", strategy: DYNAMIC,
        object: { kind: "Identifier", name: stepResultName, binding: "local", strategy: DYNAMIC },
        property: "value",
      },
    };

    // Handle default value
    let initExpr = valueExpr;
    if (bindEl.initializer) {
      // If value is undefined and there's a default, use the default
      let defaultExpr = ctx.lowerExpression(bindEl.initializer);
      // Infer function/class name from binding identifier (ES §14.1.20)
      if (ts.isIdentifier(bindEl.name)) {
        if (defaultExpr.kind === "Function" && (!defaultExpr.name || defaultExpr.name === "")) {
          defaultExpr = { ...defaultExpr, name: bindEl.name.text };
        }
        inferClassExpressionName(defaultExpr, bindEl.name.text);
      }
      const tmpVal = ctx.tmpName("dstr_val");
      stmts.push({ kind: "VarDecl", name: tmpVal, declKind: "const", init: valueExpr, strategy: DYNAMIC });
      initExpr = {
        kind: "Conditional", strategy: DYNAMIC,
        condition: {
          kind: "BinaryOp", op: "===", strategy: DYNAMIC,
          left: { kind: "Identifier", name: tmpVal, binding: "local", strategy: DYNAMIC },
          right: { kind: "Literal", value: undefined, strategy: DYNAMIC },
        },
        consequent: defaultExpr,
        alternate: { kind: "Identifier", name: tmpVal, binding: "local", strategy: DYNAMIC },
      };
    }

    if (ts.isIdentifier(bindEl.name)) {
      stmts.push({ kind: "VarDecl", name: bindEl.name.text, declKind, init: initExpr, strategy: DYNAMIC });
    } else if (ts.isArrayBindingPattern(bindEl.name)) {
      const tmpNested = ctx.tmpName("dstr_nested");
      stmts.push({ kind: "VarDecl", name: tmpNested, declKind: "const", init: initExpr, strategy: DYNAMIC });
      lowerArrayDestructuringFromIdent(bindEl.name, tmpNested, declKind, stmts, ctx);
    } else if (ts.isObjectBindingPattern(bindEl.name)) {
      const tmpNested = ctx.tmpName("dstr_nested");
      stmts.push({ kind: "VarDecl", name: tmpNested, declKind: "const", init: initExpr, strategy: DYNAMIC });
      lowerNestedObjectDestructuring(bindEl.name, initExpr, declKind, stmts, ctx);
    }
  }

  // IteratorClose: close the iterator if it was NOT exhausted and no rest element consumed it
  if (!hasRest) {
    stmts.push({
      kind: "If",
      condition: {
        kind: "UnaryOp", op: "!", strategy: DYNAMIC,
        operand: { kind: "Identifier", name: iterDoneName, binding: "local", strategy: DYNAMIC },
      },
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
  }
}

/** Lower array destructuring pattern using iterator protocol */
export function lowerArrayDestructuring(
  pattern: ts.ArrayBindingPattern,
  init: ts.Expression | undefined,
  declKind: "let" | "const" | "var",
  stmts: IRStatement[],
  ctx: LoweringContext,
): void {
  const tmp = ctx.tmpName("arr");
  stmts.push({
    kind: "VarDecl", name: tmp, declKind: "const", strategy: DYNAMIC,
    init: init ? ctx.lowerExpression(init) : null,
  });
  lowerArrayDestructuringFromIdent(pattern, tmp, declKind, stmts, ctx);
}
