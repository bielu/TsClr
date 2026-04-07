import * as ts from "typescript";
import type { IRExpression, IRObjectProperty, IRParam, IRStatement } from "../../ir/nodes";
import type { ExpressionLowerer, LoweringContext } from "../lowerer";
import { DYNAMIC } from "../lowerer";
import { wrapReturnsInPromise } from "../async-helpers";
import { wrapGeneratorBody } from "../statements/functions";

export const objectLiteralLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isObjectLiteralExpression(node),
  lower: (node, ctx) => {
    const n = node as ts.ObjectLiteralExpression;
    const properties: IRObjectProperty[] = [];

    for (const prop of n.properties) {
      if (ts.isPropertyAssignment(prop)) {
        const key = ts.isComputedPropertyName(prop.name)
          ? ctx.lowerExpression(prop.name.expression)
          : ts.isStringLiteral(prop.name) ? prop.name.text : prop.name.getText();
        properties.push({ key, value: ctx.lowerExpression(prop.initializer), isComputed: ts.isComputedPropertyName(prop.name), isSpread: false });
      } else if (ts.isShorthandPropertyAssignment(prop)) {
        properties.push({ key: prop.name.text, value: { kind: "Identifier", name: prop.name.text, binding: "local", strategy: DYNAMIC }, isComputed: false, isSpread: false });
      } else if (ts.isMethodDeclaration(prop)) {
        const isComputed = ts.isComputedPropertyName(prop.name);
        const name = prop.name.getText();
        const key: string | IRExpression = isComputed
          ? ctx.lowerExpression((prop.name as ts.ComputedPropertyName).expression) : name;
        let body = prop.body ? ctx.lowerStatements(prop.body.statements) : [];
        body = ctx.injectParamDestructuring(prop.parameters, body);
        const methodIsGenerator = !!prop.asteriskToken;
        const methodIsAsync = !!prop.modifiers?.some((m: ts.ModifierLike) => m.kind === ts.SyntaxKind.AsyncKeyword);
        if (methodIsAsync) body = wrapReturnsInPromise(body);
        if (methodIsGenerator) body = wrapGeneratorBody(body);
        properties.push({
          key,
          value: {
            kind: "Function", name: isComputed ? "<computed>" : name,
            params: ctx.lowerParams(prop.parameters), body,
            isArrow: false, isGenerator: methodIsGenerator,
            isAsync: methodIsAsync,
            closureCaptures: [], strategy: DYNAMIC,
          },
          isComputed, isSpread: false,
        });
      } else if (ts.isGetAccessorDeclaration(prop) || ts.isSetAccessorDeclaration(prop)) {
        const isGetter = ts.isGetAccessorDeclaration(prop);
        const name = prop.name.getText();
        const prefix = isGetter ? "$getter$" : "$setter$";
        const body = prop.body ? ctx.lowerStatements(prop.body.statements) : [];
        properties.push({
          key: prefix + name,
          value: {
            kind: "Function", name: (isGetter ? "get " : "set ") + name,
            params: isGetter ? [] : ctx.lowerParams(prop.parameters), body,
            isArrow: false, isGenerator: false, isAsync: false,
            closureCaptures: [], strategy: DYNAMIC,
          },
          isComputed: false, isSpread: false,
        });
      } else if (ts.isSpreadAssignment(prop)) {
        properties.push({ key: "", value: ctx.lowerExpression(prop.expression), isComputed: false, isSpread: true });
      }
    }
    return { kind: "ObjectLiteral", properties, strategy: DYNAMIC };
  },
};

export const arrayLiteralLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isArrayLiteralExpression(node),
  lower: (node, ctx) => {
    const n = node as ts.ArrayLiteralExpression;
    const elements = n.elements.map(el => ts.isOmittedExpression(el) ? null : ctx.lowerExpression(el));
    return { kind: "ArrayLiteral", elements, strategy: DYNAMIC };
  },
};

export const functionExpressionLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isFunctionExpression(node) || ts.isArrowFunction(node),
  lower: (node, ctx) => {
    const n = node as ts.FunctionExpression | ts.ArrowFunction;
    const isAsync = !!n.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword);
    const isGenerator = !!n.asteriskToken;

    // Detect strict mode BEFORE lowering body so inner functions inherit it
    let hasOwnStrict = false;
    if (ts.isBlock(n.body) && n.body.statements.length > 0) {
      const first = n.body.statements[0];
      hasOwnStrict = ts.isExpressionStatement(first)
        && ts.isStringLiteral(first.expression)
        && first.expression.text === "use strict";
    }
    const isStrict = ctx.isStrictContext || hasOwnStrict;

    // Temporarily set strict context for body lowering
    const prevStrict = ctx.isStrictContext;
    if (isStrict && !ts.isArrowFunction(n)) ctx.isStrictContext = true;

    let body: IRStatement[] = [];
    if (ts.isBlock(n.body)) {
      body.push(...ctx.lowerStatements(n.body.statements));
    } else {
      body.push({ kind: "Return", value: ctx.lowerExpression(n.body) });
    }
    body = ctx.injectParamDestructuring(n.parameters, body);

    ctx.isStrictContext = prevStrict;

    if (isAsync) {
      body = wrapReturnsInPromise(body);
      // Add implicit Promise.resolve(undefined) for async functions without explicit return
      body.push({
        kind: "Return",
        value: {
          kind: "Call", strategy: DYNAMIC,
          callee: { kind: "PropertyAccess", property: "resolve", strategy: DYNAMIC, object: { kind: "Identifier", name: "Promise", binding: "global", strategy: DYNAMIC } },
          thisArg: { kind: "Identifier", name: "Promise", binding: "global", strategy: DYNAMIC },
          args: [{ kind: "Literal", value: undefined, strategy: DYNAMIC }],
        },
      });
    }
    if (isGenerator) body = wrapGeneratorBody(body);

    return {
      kind: "Function",
      name: ts.isFunctionExpression(n) ? (n.name?.text ?? null) : null,
      params: ctx.lowerParams(n.parameters),
      body,
      isArrow: ts.isArrowFunction(n),
      isGenerator,
      isAsync,
      isStrict,
      closureCaptures: [], strategy: DYNAMIC,
    };
  },
};
