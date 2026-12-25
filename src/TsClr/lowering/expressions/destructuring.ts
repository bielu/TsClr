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
    if (!ts.bindsName(prop)) continue;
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
    if (!ts.bindsName(el)) continue;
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
    if (!ts.bindsName(el)) continue;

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
  // The iterator protocol, through a cursor of the runtime (JSRuntime.Destructure) that keeps the iterator, its next and whether it
  // is done. It makes no result objects, and reads a plain array without an iterator.
  const iterName = ctx.tmpName("dstr_iter");
  const sourceIdent: IRExpression = { kind: "Identifier", name: sourceName, binding: "local", strategy: DYNAMIC };
  const cursor: IRExpression = { kind: "Identifier", name: iterName, binding: "local", strategy: DYNAMIC };
  const helper = (name: string, ...more: IRExpression[]): IRExpression => ({
    kind: "Call", strategy: DYNAMIC, thisArg: null,
    callee: { kind: "Identifier", name, binding: "global", strategy: DYNAMIC },
    args: [cursor, ...more],
  });
  // Only names, without defaults, nested patterns or a rest: no code of the program runs between the reads, so that a plain array
  // is read as it is, without a cursor
  const onlyNames = pattern.elements.every(el => !ts.bindsName(el) || (ts.isIdentifier(el.name) && !el.initializer && !el.dotDotDotToken));

  // const $iter = $runtime_destructure(source)
  stmts.push({
    kind: "VarDecl", name: iterName, declKind: "const", strategy: DYNAMIC,
    init: {
      kind: "Call", strategy: DYNAMIC, thisArg: null,
      callee: { kind: "Identifier", name: onlyNames ? "$runtime_destructureNames" : "$runtime_destructure", binding: "global", strategy: DYNAMIC },
      args: [sourceIdent],
    },
  });

  const hasRest = pattern.elements.some(el => ts.bindsName(el) && el.dotDotDotToken);

  for (let i = 0; i < pattern.elements.length; i++) {
    const el = pattern.elements[i];
    const bindEl = ts.bindsName(el) ? el : null;

    if (bindEl?.dotDotDotToken) {
      // Rest element: collect remaining values into array
      const restExpr = helper("$runtime_destructureRest");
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

    // The value, or undefined once the source has no more
    const valueExpr = onlyNames
      ? helper("$runtime_destructureName", { kind: "Literal", value: i, strategy: DYNAMIC })
      : helper("$runtime_destructureNext");

    // An elision only takes a step
    if (!bindEl) {
      stmts.push({ kind: "ExpressionStmt", expression: valueExpr });
      continue;
    }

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
      // The value is in the temporary: evaluating initExpr again would take another step
      lowerObjectDestructuringFromIdent(bindEl.name, tmpNested, declKind, stmts, ctx);
    }
  }

  // IteratorClose of an iterator that still has values; after a rest element it has none
  if (!hasRest) stmts.push({ kind: "ExpressionStmt", expression: helper(onlyNames ? "$runtime_destructureNamesClose" : "$runtime_destructureClose") });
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
