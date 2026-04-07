import * as ts from "typescript";
import type { IRStatement, IRExpression } from "../../ir/nodes";
import type { LoweringContext } from "../lowerer";
import { DYNAMIC } from "../lowerer";

/** Lower nested array destructuring from an already-lowered IR expression */
function lowerNestedArrayDestructuring(
  pattern: ts.ArrayBindingPattern,
  source: IRExpression,
  declKind: "let" | "const" | "var",
  stmts: IRStatement[],
  ctx: LoweringContext,
): void {
  const tmp = ctx.tmpName("narr");
  stmts.push({ kind: "VarDecl", name: tmp, declKind, strategy: DYNAMIC, init: source });
  for (let i = 0; i < pattern.elements.length; i++) {
    const el = pattern.elements[i];
    if (ts.isOmittedExpression(el)) continue;
    const bindEl = el as ts.BindingElement;
    const elemAccess: IRExpression = {
      kind: "ElementAccess", strategy: DYNAMIC,
      object: { kind: "Identifier", name: tmp, binding: "local", strategy: DYNAMIC },
      index: { kind: "Literal", value: i, strategy: DYNAMIC },
    };
    if (bindEl.dotDotDotToken && ts.isIdentifier(bindEl.name)) {
      stmts.push({
        kind: "VarDecl", name: bindEl.name.text, declKind, strategy: DYNAMIC,
        init: {
          kind: "Call", strategy: DYNAMIC,
          thisArg: { kind: "Identifier", name: tmp, binding: "local", strategy: DYNAMIC },
          callee: { kind: "PropertyAccess", strategy: DYNAMIC, object: { kind: "Identifier", name: tmp, binding: "local", strategy: DYNAMIC }, property: "slice" },
          args: [{ kind: "Literal", value: i, strategy: DYNAMIC }],
        },
      });
    } else if (ts.isIdentifier(bindEl.name)) {
      stmts.push({ kind: "VarDecl", name: bindEl.name.text, declKind, init: elemAccess, strategy: DYNAMIC });
    } else if (ts.isArrayBindingPattern(bindEl.name)) {
      lowerNestedArrayDestructuring(bindEl.name, elemAccess, declKind, stmts, ctx);
    } else if (ts.isObjectBindingPattern(bindEl.name)) {
      lowerNestedObjectDestructuring(bindEl.name, elemAccess, declKind, stmts, ctx);
    }
  }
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
    const key = prop.propertyName ? prop.propertyName.getText() : (prop.name as ts.Identifier).text;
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
  // Collect the names of non-rest properties (for building rest objects)
  const namedKeys: string[] = [];
  for (const el of pattern.elements) {
    if (ts.isOmittedExpression(el)) continue;
    if (el.dotDotDotToken) continue;
    const propName = el.propertyName
      ? (ts.isIdentifier(el.propertyName) ? el.propertyName.text : el.propertyName.getText())
      : (ts.isIdentifier(el.name) ? el.name.text : el.name.getText());
    namedKeys.push(propName);
  }

  for (const el of pattern.elements) {
    if (ts.isOmittedExpression(el)) continue;

    // Fix 2: Rest in object destructuring
    if (el.dotDotDotToken) {
      if (ts.isIdentifier(el.name)) {
        // Build: $runtime_objectRest(source, ["a", "b", ...])
        // We lower this as a call expression
        const excludeArray: IRExpression = {
          kind: "ArrayLiteral", strategy: DYNAMIC,
          elements: namedKeys.map(k => ({ kind: "Literal" as const, value: k, strategy: DYNAMIC })),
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
      // Use element access for computed property names: source[expr]
      const computedExpr = ctx.lowerExpression((el.propertyName as ts.ComputedPropertyName).expression);
      access = {
        kind: "ElementAccess", strategy: DYNAMIC,
        object: { kind: "Identifier", name: sourceName, binding: "local", strategy: DYNAMIC },
        index: computedExpr,
      };
    } else {
      const propName = el.propertyName
        ? (ts.isIdentifier(el.propertyName) ? el.propertyName.text : el.propertyName.getText())
        : (ts.isIdentifier(el.name) ? el.name.text : el.name.getText());

      access = {
        kind: "PropertyAccess", property: propName, strategy: DYNAMIC,
        object: { kind: "Identifier", name: sourceName, binding: "local", strategy: DYNAMIC },
      };
    }

    let value: IRExpression = access;
    if (el.initializer) {
      value = {
        kind: "Conditional", strategy: DYNAMIC,
        condition: {
          kind: "BinaryOp", op: "===", strategy: DYNAMIC,
          left: access,
          right: { kind: "Literal", value: undefined, strategy: DYNAMIC },
        },
        consequent: ctx.lowerExpression(el.initializer),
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

  for (let i = 0; i < pattern.elements.length; i++) {
    const el = pattern.elements[i];
    const bindEl = ts.isOmittedExpression(el) ? null : el as ts.BindingElement;

    if (bindEl?.dotDotDotToken) {
      // Rest element: collect remaining values into array
      if (ts.isIdentifier(bindEl.name)) {
        stmts.push({
          kind: "VarDecl", name: bindEl.name.text, declKind, strategy: DYNAMIC,
          init: {
            kind: "Call", strategy: DYNAMIC, thisArg: null,
            callee: { kind: "Identifier", name: "$runtime_iteratorRest", binding: "global", strategy: DYNAMIC },
            args: [{ kind: "Identifier", name: iterName, binding: "local", strategy: DYNAMIC }],
          },
        });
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
      const defaultExpr = ctx.lowerExpression(bindEl.initializer);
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
}

/** Lower array destructuring pattern to a series of element accesses */
export function lowerArrayDestructuring(
  pattern: ts.ArrayBindingPattern,
  init: ts.Expression | undefined,
  declKind: "let" | "const" | "var",
  stmts: IRStatement[],
  ctx: LoweringContext,
): void {
  const tmp = ctx.tmpName("arr");
  stmts.push({
    kind: "VarDecl", name: tmp, declKind, strategy: DYNAMIC,
    init: init ? ctx.lowerExpression(init) : null,
  });

  for (let i = 0; i < pattern.elements.length; i++) {
    const el = pattern.elements[i];
    if (ts.isOmittedExpression(el)) continue;
    const bindEl = el as ts.BindingElement;

    if (bindEl.dotDotDotToken) {
      if (ts.isIdentifier(bindEl.name)) {
        stmts.push({
          kind: "VarDecl", name: bindEl.name.text, declKind, strategy: DYNAMIC,
          init: {
            kind: "Call", strategy: DYNAMIC,
            thisArg: { kind: "Identifier", name: tmp, binding: "local", strategy: DYNAMIC },
            callee: {
              kind: "PropertyAccess", strategy: DYNAMIC,
              object: { kind: "Identifier", name: tmp, binding: "local", strategy: DYNAMIC },
              property: "slice",
            },
            args: [{ kind: "Literal", value: i, strategy: DYNAMIC }],
          },
        });
      }
    } else {
      const elemAccess: IRExpression = {
        kind: "ElementAccess", strategy: DYNAMIC,
        object: { kind: "Identifier", name: tmp, binding: "local", strategy: DYNAMIC },
        index: { kind: "Literal", value: i, strategy: DYNAMIC },
      };
      if (ts.isIdentifier(bindEl.name)) {
        const initExpr = bindEl.initializer
          ? { kind: "BinaryOp" as const, op: "??" as const, strategy: DYNAMIC, left: elemAccess, right: ctx.lowerExpression(bindEl.initializer) }
          : elemAccess;
        stmts.push({ kind: "VarDecl", name: bindEl.name.text, declKind, init: initExpr, strategy: DYNAMIC });
      } else if (ts.isArrayBindingPattern(bindEl.name)) {
        lowerNestedArrayDestructuring(bindEl.name, elemAccess, declKind, stmts, ctx);
      } else if (ts.isObjectBindingPattern(bindEl.name)) {
        lowerNestedObjectDestructuring(bindEl.name, elemAccess, declKind, stmts, ctx);
      }
    }
  }
}
