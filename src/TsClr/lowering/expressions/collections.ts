import * as ts from "typescript";
import type { IRExpression, IRObjectProperty, IRParam, IRStatement } from "../../ir/nodes";
import type { ExpressionLowerer, LoweringContext } from "../lowerer";
import { DYNAMIC, hasStrictDirective } from "../lowerer";
import { wrapReturnsInPromise, wrapAsyncBodyInTryCatch } from "../async-helpers";
import { wrapGeneratorBody } from "../statements/functions";

// --- Helpers for rewriting `super` in object literal methods ---

/** Check if an IR expression tree contains a reference to `super` */
function exprContainsSuper(expr: IRExpression): boolean {
  if (expr.kind === "Identifier" && expr.name === "super") return true;
  switch (expr.kind) {
    case "Call": return exprContainsSuper(expr.callee) || expr.args.some(exprContainsSuper) || (expr.thisArg ? exprContainsSuper(expr.thisArg) : false);
    case "PropertyAccess": return exprContainsSuper(expr.object);
    case "ElementAccess": return exprContainsSuper(expr.object) || exprContainsSuper(expr.index);
    case "BinaryOp": return exprContainsSuper(expr.left) || exprContainsSuper(expr.right);
    case "UnaryOp": return exprContainsSuper(expr.operand);
    case "Assignment": return exprContainsSuper(expr.target) || exprContainsSuper(expr.value);
    case "Conditional": return exprContainsSuper(expr.condition) || exprContainsSuper(expr.consequent) || exprContainsSuper(expr.alternate);
    case "Logical": return exprContainsSuper(expr.left) || exprContainsSuper(expr.right);
    case "ObjectLiteral": return expr.properties.some(p => exprContainsSuper(p.value));
    case "ArrayLiteral": return expr.elements.some(e => e ? exprContainsSuper(e) : false);
    case "Spread": return exprContainsSuper(expr.argument);
    case "Function":
      // Arrow functions inherit super lexically; non-arrow functions do not
      if (expr.isArrow) return bodyContainsSuper(expr.body);
      return false;
    default: return false;
  }
}

function stmtContainsSuper(stmt: IRStatement): boolean {
  switch (stmt.kind) {
    case "ExpressionStmt": return exprContainsSuper(stmt.expression);
    case "VarDecl": return stmt.init ? exprContainsSuper(stmt.init) : false;
    case "Return": return stmt.value ? exprContainsSuper(stmt.value) : false;
    case "If": return exprContainsSuper(stmt.condition) || stmtContainsSuper(stmt.then) || (stmt.else_ ? stmtContainsSuper(stmt.else_) : false);
    case "Block": return bodyContainsSuper(stmt.body);
    case "While": case "DoWhile": return exprContainsSuper(stmt.condition) || stmtContainsSuper(stmt.body);
    case "For": return (stmt.init ? stmtContainsSuper(stmt.init) : false) || (stmt.condition ? exprContainsSuper(stmt.condition) : false) || (stmt.update ? exprContainsSuper(stmt.update) : false) || stmtContainsSuper(stmt.body);
    case "ForOf": return exprContainsSuper(stmt.iterable) || stmtContainsSuper(stmt.body);
    case "Throw": return exprContainsSuper(stmt.value);
    default: return false;
  }
}

function bodyContainsSuper(body: IRStatement[]): boolean {
  return body.some(stmtContainsSuper);
}

/** Build IR for `Object.getPrototypeOf(homeVarName)` */
function makeGetPrototypeOfHome(homeVarName: string): IRExpression {
  return {
    kind: "Call", strategy: DYNAMIC,
    callee: {
      kind: "PropertyAccess", property: "getPrototypeOf", strategy: DYNAMIC,
      object: { kind: "Identifier", name: "Object", binding: "global", strategy: DYNAMIC },
    },
    thisArg: null,
    args: [{ kind: "Identifier", name: homeVarName, binding: "local", strategy: DYNAMIC }],
  };
}

/** Rewrite `super.x(args)` and `super.x` within expressions for object literal methods */
function rewriteObjSuperInExpr(expr: IRExpression, homeVar: string): IRExpression {
  // super.method(args) -> Object.getPrototypeOf($home).method.call(this, ...args)
  if (expr.kind === "Call" && expr.callee.kind === "PropertyAccess"
      && expr.callee.object.kind === "Identifier" && expr.callee.object.name === "super") {
    return {
      kind: "Call", strategy: DYNAMIC,
      callee: {
        kind: "PropertyAccess", property: "call", strategy: DYNAMIC,
        object: {
          kind: "PropertyAccess", property: expr.callee.property, strategy: DYNAMIC,
          object: makeGetPrototypeOfHome(homeVar),
        },
      },
      thisArg: null,
      args: [
        { kind: "Identifier", name: "this", binding: "local", strategy: DYNAMIC },
        ...expr.args.map(a => rewriteObjSuperInExpr(a, homeVar)),
      ],
    };
  }

  // super.prop (non-call) -> Object.getPrototypeOf($home).prop
  if (expr.kind === "PropertyAccess" && expr.object.kind === "Identifier" && expr.object.name === "super") {
    return {
      kind: "PropertyAccess", property: expr.property, strategy: DYNAMIC,
      object: makeGetPrototypeOfHome(homeVar),
    };
  }

  // Recurse into subexpressions
  switch (expr.kind) {
    case "Call":
      return { ...expr, callee: rewriteObjSuperInExpr(expr.callee, homeVar), args: expr.args.map(a => rewriteObjSuperInExpr(a, homeVar)), thisArg: expr.thisArg ? rewriteObjSuperInExpr(expr.thisArg, homeVar) : null };
    case "BinaryOp":
      return { ...expr, left: rewriteObjSuperInExpr(expr.left, homeVar), right: rewriteObjSuperInExpr(expr.right, homeVar) };
    case "UnaryOp":
      return { ...expr, operand: rewriteObjSuperInExpr(expr.operand, homeVar) };
    case "Assignment":
      return { ...expr, target: rewriteObjSuperInExpr(expr.target, homeVar), value: rewriteObjSuperInExpr(expr.value, homeVar) };
    case "PropertyAccess":
      return { ...expr, object: rewriteObjSuperInExpr(expr.object, homeVar) };
    case "ElementAccess":
      return { ...expr, object: rewriteObjSuperInExpr(expr.object, homeVar), index: rewriteObjSuperInExpr(expr.index, homeVar) };
    case "Conditional":
      return { ...expr, condition: rewriteObjSuperInExpr(expr.condition, homeVar), consequent: rewriteObjSuperInExpr(expr.consequent, homeVar), alternate: rewriteObjSuperInExpr(expr.alternate, homeVar) };
    case "Logical":
      return { ...expr, left: rewriteObjSuperInExpr(expr.left, homeVar), right: rewriteObjSuperInExpr(expr.right, homeVar) };
    case "Spread":
      return { ...expr, argument: rewriteObjSuperInExpr(expr.argument, homeVar) };
    case "Function":
      // Arrow functions inherit super lexically
      if (expr.isArrow) {
        return { ...expr, body: rewriteObjSuperInBody(expr.body, homeVar) };
      }
      return expr;
    default:
      return expr;
  }
}

function rewriteObjSuperInStmt(stmt: IRStatement, homeVar: string): IRStatement {
  switch (stmt.kind) {
    case "ExpressionStmt":
      return { ...stmt, expression: rewriteObjSuperInExpr(stmt.expression, homeVar) };
    case "VarDecl":
      return stmt.init ? { ...stmt, init: rewriteObjSuperInExpr(stmt.init, homeVar) } : stmt;
    case "Return":
      return stmt.value ? { ...stmt, value: rewriteObjSuperInExpr(stmt.value, homeVar) } : stmt;
    case "If":
      return { ...stmt, condition: rewriteObjSuperInExpr(stmt.condition, homeVar), then: rewriteObjSuperInStmt(stmt.then, homeVar), else_: stmt.else_ ? rewriteObjSuperInStmt(stmt.else_, homeVar) : null };
    case "Block":
      return { ...stmt, body: rewriteObjSuperInBody(stmt.body, homeVar) };
    case "While": case "DoWhile":
      return { ...stmt, condition: rewriteObjSuperInExpr(stmt.condition, homeVar), body: rewriteObjSuperInStmt(stmt.body, homeVar) };
    case "For":
      return { ...stmt, init: stmt.init ? rewriteObjSuperInStmt(stmt.init, homeVar) : null, condition: stmt.condition ? rewriteObjSuperInExpr(stmt.condition, homeVar) : null, update: stmt.update ? rewriteObjSuperInExpr(stmt.update, homeVar) : null, body: rewriteObjSuperInStmt(stmt.body, homeVar) };
    case "ForOf":
      return { ...stmt, iterable: rewriteObjSuperInExpr(stmt.iterable, homeVar), body: rewriteObjSuperInStmt(stmt.body, homeVar) };
    case "Throw":
      return { ...stmt, value: rewriteObjSuperInExpr(stmt.value, homeVar) };
    default:
      return stmt;
  }
}

function rewriteObjSuperInBody(body: IRStatement[], homeVar: string): IRStatement[] {
  return body.map(s => rewriteObjSuperInStmt(s, homeVar));
}

let objSuperCounter = 0;

/**
 * If any method/getter/setter in the object literal uses `super`, wrap the
 * entire expression in an IIFE that captures the object in a local so that
 * `super.x` can be rewritten to `Object.getPrototypeOf($home).x`.
 */
function maybeWrapObjectSuperIIFE(objLiteral: IRExpression & { kind: "ObjectLiteral" }): IRExpression {
  // Check if any method or accessor body contains super
  const hasSuper = objLiteral.properties.some(p => {
    if (p.value.kind === "Function" && !p.value.isArrow) {
      return bodyContainsSuper(p.value.body);
    }
    return false;
  });
  if (!hasSuper) return objLiteral;

  const homeVar = `$objSuper_${objSuperCounter++}`;

  // Rewrite super references in all method/accessor bodies
  const rewrittenProps = objLiteral.properties.map(p => {
    if (p.value.kind === "Function" && !p.value.isArrow && bodyContainsSuper(p.value.body)) {
      return { ...p, value: { ...p.value, body: rewriteObjSuperInBody(p.value.body, homeVar) } };
    }
    return p;
  });

  const rewrittenObj: IRExpression = { ...objLiteral, properties: rewrittenProps };

  // Wrap in IIFE: (function() { var $home = {...}; return $home; })()
  return {
    kind: "Call", strategy: DYNAMIC,
    callee: {
      kind: "Function", name: null,
      params: [], body: [
        { kind: "VarDecl", name: homeVar, declKind: "var" as const, init: rewrittenObj, strategy: DYNAMIC },
        { kind: "Return", value: { kind: "Identifier", name: homeVar, binding: "local", strategy: DYNAMIC } },
      ],
      isArrow: false, isGenerator: false, isAsync: false,
      closureCaptures: [], strategy: DYNAMIC,
    },
    thisArg: null,
    args: [],
  };
}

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
        const methodIsGenerator = !!prop.asteriskToken;
        const methodIsAsync = !!prop.modifiers?.some((m: ts.ModifierLike) => m.kind === ts.SyntaxKind.AsyncKeyword);
        if (!methodIsGenerator && !methodIsAsync) body = ctx.injectParamDestructuring(prop.parameters, body);
        if (methodIsAsync) {
          body = wrapReturnsInPromise(body);
          body = ctx.injectParamDestructuring(prop.parameters, body);
          body = wrapAsyncBodyInTryCatch(body);
        }
        if (methodIsGenerator) {
          body = wrapGeneratorBody(body);
          const preLen = body.length;
          body = ctx.injectParamDestructuring(prop.parameters, body);
          if (body.length > preLen) {
            const injectedVarNames: string[] = [];
            for (let si = 0; si < body.length - preLen; si++) {
              const s = body[si] as any;
              if (s.kind === "VarDecl") injectedVarNames.push(s.name);
            }
            const retStmt = body.find((s: any) => s.kind === "Return") as any;
            if (retStmt?.value?.args?.[0]?.kind === "Function") {
              const genBodyFn = retStmt.value.args[0];
              genBodyFn.closureCaptures = [...(genBodyFn.closureCaptures || []), ...injectedVarNames];
            }
          }
        }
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
        const isCompAcc = ts.isComputedPropertyName(prop.name);
        const name = isCompAcc
          ? ((prop.name as ts.ComputedPropertyName).expression.getText() || "<computed>")
          : (ts.isStringLiteral(prop.name) ? prop.name.text : prop.name.getText());
        const prefix = isGetter ? "$getter$" : "$setter$";
        const body = prop.body ? ctx.lowerStatements(prop.body.statements) : [];
        const computedKeyExpr = isCompAcc
          ? ctx.lowerExpression((prop.name as ts.ComputedPropertyName).expression)
          : null;
        properties.push({
          key: prefix + name,
          value: {
            kind: "Function", name: (isGetter ? "get " : "set ") + name,
            params: isGetter ? [] : ctx.lowerParams(prop.parameters), body,
            isArrow: false, isGenerator: false, isAsync: false,
            closureCaptures: [], strategy: DYNAMIC,
          },
          isComputed: isCompAcc, isSpread: false,
          computedKey: computedKeyExpr,
        });
      } else if (ts.isSpreadAssignment(prop)) {
        properties.push({ key: "", value: ctx.lowerExpression(prop.expression), isComputed: false, isSpread: true });
      }
    }
    const objLiteral = { kind: "ObjectLiteral" as const, properties, strategy: DYNAMIC };
    return maybeWrapObjectSuperIIFE(objLiteral);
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
    const hasOwnStrict = ts.isBlock(n.body) ? hasStrictDirective(n.body.statements) : false;
    const isStrict = ctx.isStrictContext || hasOwnStrict;

    // Temporarily set strict/generator context for body lowering
    const prevStrict = ctx.isStrictContext;
    const prevGenerator = ctx.isGeneratorContext;
    if (isStrict && !ts.isArrowFunction(n)) ctx.isStrictContext = true;
    // Generator context: set for generators, reset for non-generators (IIFEs etc.)
    // Arrow functions inherit generator context from enclosing scope
    if (!ts.isArrowFunction(n)) ctx.isGeneratorContext = isGenerator;

    let body: IRStatement[] = [];
    if (ts.isBlock(n.body)) {
      body.push(...ctx.lowerStatements(n.body.statements));
    } else {
      body.push({ kind: "Return", value: ctx.lowerExpression(n.body) });
    }
    // For generators: inject destructuring AFTER wrapping so it runs eagerly at call time
    // For async: inject INSIDE the try/catch so TDZ errors become Promise rejections
    if (!isGenerator && !isAsync) body = ctx.injectParamDestructuring(n.parameters, body);

    ctx.isStrictContext = prevStrict;
    ctx.isGeneratorContext = prevGenerator;

    if (isAsync) {
      body = wrapReturnsInPromise(body);
      // Inject param destructuring inside the async body (before the implicit return)
      // so that TDZ errors in default params are caught as Promise rejections
      body = ctx.injectParamDestructuring(n.parameters, body);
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
      // Wrap in try/catch so uncaught exceptions become Promise.reject(error)
      body = wrapAsyncBodyInTryCatch(body);
    }
    if (isGenerator) {
      body = wrapGeneratorBody(body);
      // Inject destructuring AFTER wrapping — runs on function call, not on .next()
      const preLen = body.length;
      body = ctx.injectParamDestructuring(n.parameters, body);
      // Find names declared by the injected destructuring and add to generator body closures
      if (body.length > preLen) {
        const injectedVarNames: string[] = [];
        for (let si = 0; si < body.length - preLen; si++) {
          const s = body[si] as any;
          if (s.kind === "VarDecl") injectedVarNames.push(s.name);
        }
        // The generator body is inside: Return → Call → Function(body)
        const retStmt = body.find((s: any) => s.kind === "Return") as any;
        if (retStmt?.value?.args?.[0]?.kind === "Function") {
          const genBodyFn = retStmt.value.args[0];
          genBodyFn.closureCaptures = [...(genBodyFn.closureCaptures || []), ...injectedVarNames];
        }
      }
    }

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
