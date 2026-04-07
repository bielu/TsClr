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
    let body: IRStatement[] = [];
    if (ts.isBlock(n.body)) {
      body.push(...ctx.lowerStatements(n.body.statements));
    } else {
      body.push({ kind: "Return", value: ctx.lowerExpression(n.body) });
    }
    body = ctx.injectParamDestructuring(n.parameters, body);
    const isAsync = !!n.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword);
    const isGenerator = !!n.asteriskToken;
    if (isAsync) body = wrapReturnsInPromise(body);
    if (isGenerator) body = wrapGeneratorBody(body);
    // Inherit strict from context, or detect own "use strict" directive
    const hasOwnStrict = body.length > 0
      && body[0]?.kind === "ExpressionStmt"
      && (body[0] as any).expression?.kind === "Literal"
      && (body[0] as any).expression?.value === "use strict";
    const isStrict = ctx.isStrictContext || hasOwnStrict;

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
