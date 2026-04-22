/**
 * Class expression lowering.
 * `const Foo = class extends Bar { ... }` → Function expression that constructs objects.
 *
 * Strategy: Convert to an IIFE that declares the class and returns the constructor.
 * This reuses the ClassDecl statement handling in the emitter.
 */

import * as ts from "typescript";
import type { IRExpression, IRClassMethod, IRClassProperty, IRFunctionDecl, IRStatement } from "../../ir/nodes";
import { manglePropertyName } from "./access";
import type { ExpressionLowerer, LoweringContext } from "../lowerer";
import { DYNAMIC } from "../lowerer";
import { wrapReturnsInPromise, wrapAsyncBodyInTryCatch } from "../async-helpers";
import { wrapGeneratorBody } from "../statements/functions";

export const classExpressionLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isClassExpression(node),
  lower: (node, ctx) => {
    const cls = node as ts.ClassExpression;
    const name = cls.name?.text ?? "$ClassExpr";

    let superClass: IRExpression | null = null;
    let ctor: IRFunctionDecl | null = null;
    const methods: IRClassMethod[] = [];
    const properties: IRClassProperty[] = [];
    const staticMethods: IRClassMethod[] = [];
    const staticProperties: IRClassProperty[] = [];

    for (const clause of cls.heritageClauses ?? []) {
      if (clause.token === ts.SyntaxKind.ExtendsKeyword && clause.types.length > 0) {
        superClass = ctx.lowerExpression(clause.types[0].expression);
      }
    }

    for (const member of cls.members) {
      const isStatic = !!(ts.canHaveModifiers(member) && ts.getModifiers(member)?.some((m: ts.Modifier) => m.kind === ts.SyntaxKind.StaticKeyword));

      if (ts.isConstructorDeclaration(member)) {
        let body = member.body ? ctx.lowerStatements(member.body.statements) : [];
        body = ctx.injectParamDestructuring(member.parameters, body);
        const paramPropAssignments: IRStatement[] = [];
        for (const param of member.parameters) {
          const mods = ts.canHaveModifiers(param) ? ts.getModifiers(param) : undefined;
          const isParamProp = mods?.some((m: ts.Modifier) =>
            m.kind === ts.SyntaxKind.PublicKeyword || m.kind === ts.SyntaxKind.PrivateKeyword ||
            m.kind === ts.SyntaxKind.ProtectedKeyword || m.kind === ts.SyntaxKind.ReadonlyKeyword
          );
          if (isParamProp && ts.isIdentifier(param.name)) {
            paramPropAssignments.push({
              kind: "ExpressionStmt",
              expression: {
                kind: "Assignment", op: "=", strategy: DYNAMIC,
                target: {
                  kind: "PropertyAccess", property: param.name.text, strategy: DYNAMIC,
                  object: { kind: "Identifier", name: "this", binding: "local", strategy: DYNAMIC },
                },
                value: { kind: "Identifier", name: param.name.text, binding: "local", strategy: DYNAMIC },
              },
            });
          }
        }
        body = [...paramPropAssignments, ...body];
        ctor = {
          kind: "FunctionDecl", name: "constructor",
          params: ctx.lowerParams(member.parameters),
          body,
          isArrow: false, isGenerator: false, isAsync: false,
          closureCaptures: [], strategy: DYNAMIC,
        };
      } else if (ts.isMethodDeclaration(member)) {
        const isComp = ts.isComputedPropertyName(member.name);
        const memberName = ts.isPrivateIdentifier(member.name)
          ? manglePropertyName(member.name)
          : (member.name as any).text || member.name.getText();
        const isGen = !!member.asteriskToken;
        const isAsyncMethod = !!(ts.canHaveModifiers(member) && ts.getModifiers(member)?.some((m: ts.Modifier) => m.kind === ts.SyntaxKind.AsyncKeyword));
        let methodBody = member.body ? ctx.lowerStatements(member.body.statements) : [];
        // For non-generators, non-async: inject destructuring into method body
        // For generators: inject AFTER wrapping (so it runs on method call, not on .next())
        // For async: inject INSIDE try/catch so TDZ errors become Promise rejections
        if (!isGen && !isAsyncMethod) methodBody = ctx.injectParamDestructuring(member.parameters, methodBody);
        // Wrap async method bodies in Promise.resolve
        if (isAsyncMethod) {
          methodBody = wrapReturnsInPromise(methodBody);
          methodBody = ctx.injectParamDestructuring(member.parameters, methodBody);
          methodBody.push({
            kind: "Return",
            value: {
              kind: "Call", strategy: DYNAMIC,
              callee: { kind: "PropertyAccess", property: "resolve", strategy: DYNAMIC, object: { kind: "Identifier", name: "Promise", binding: "global", strategy: DYNAMIC } },
              thisArg: { kind: "Identifier", name: "Promise", binding: "global", strategy: DYNAMIC },
              args: [{ kind: "Literal", value: undefined, strategy: DYNAMIC }],
            },
          });
          methodBody = wrapAsyncBodyInTryCatch(methodBody);
        }
        if (isGen) {
          methodBody = wrapGeneratorBody(methodBody);
          // Inject destructuring AFTER wrapping — runs on function call, not on .next()
          // Destructured vars need to be accessible in the generator body via closures
          const preLen = methodBody.length;
          methodBody = ctx.injectParamDestructuring(member.parameters, methodBody);
          // Find names declared by the injected destructuring and add to generator body closures
          if (methodBody.length > preLen) {
            const injectedVarNames: string[] = [];
            for (let si = 0; si < methodBody.length - preLen; si++) {
              const s = methodBody[si] as any;
              if (s.kind === "VarDecl") injectedVarNames.push(s.name);
            }
            // The generator body is inside: Return → Call → Function(body)
            // Find the Function node and add closureCaptures
            const retStmt = methodBody.find((s: any) => s.kind === "Return") as any;
            if (retStmt?.value?.args?.[0]?.kind === "Function") {
              const genBodyFn = retStmt.value.args[0];
              genBodyFn.closureCaptures = [...(genBodyFn.closureCaptures || []), ...injectedVarNames];
            }
          }
        }
        const method: IRClassMethod = {
          name: memberName,
          params: ctx.lowerParams(member.parameters),
          body: methodBody,
          isComputed: isComp,
          computedKey: isComp ? ctx.lowerExpression((member.name as ts.ComputedPropertyName).expression) : null,
          isGenerator: isGen,
          isAsync: isAsyncMethod,
        };
        if (isStatic) staticMethods.push(method); else methods.push(method);
      } else if (ts.isGetAccessorDeclaration(member) || ts.isSetAccessorDeclaration(member)) {
        const isGetter = ts.isGetAccessorDeclaration(member);
        const isCompAcc = ts.isComputedPropertyName(member.name);
        const memberName = ts.isPrivateIdentifier(member.name)
          ? manglePropertyName(member.name)
          : (member.name as any).text || member.name.getText();
        let accBody = member.body ? ctx.lowerStatements(member.body.statements) : [];
        if (!isGetter) accBody = ctx.injectParamDestructuring(member.parameters, accBody);
        const method: IRClassMethod = {
          name: (isGetter ? "$getter$" : "$setter$") + memberName,
          params: isGetter ? [] : ctx.lowerParams(member.parameters),
          body: accBody,
          isComputed: isCompAcc,
          computedKey: isCompAcc ? ctx.lowerExpression((member.name as ts.ComputedPropertyName).expression) : null,
        };
        if (isStatic) staticMethods.push(method); else methods.push(method);
      } else if (ts.isPropertyDeclaration(member)) {
        const isComp = ts.isComputedPropertyName(member.name);
        const memberName = ts.isPrivateIdentifier(member.name)
          ? manglePropertyName(member.name)
          : (member.name as any).text || member.name.getText();
        const prop: IRClassProperty = {
          name: memberName,
          init: member.initializer ? ctx.lowerExpression(member.initializer) : null,
          isComputed: isComp,
          computedKey: isComp ? ctx.lowerExpression((member.name as ts.ComputedPropertyName).expression) : null,
        };
        if (isStatic) staticProperties.push(prop); else properties.push(prop);
      }
    }

    // If there's a superclass, pass it as a parameter to an IIFE to ensure it's accessible.
    // Otherwise, emit as a simple IIFE.
    const superParamName = superClass ? "$super" : null;
    const classDecl: IRStatement = {
      kind: "ClassDecl", name,
      superClass: superParamName
        ? { kind: "Identifier", name: superParamName, binding: "local", strategy: DYNAMIC }
        : superClass,
      constructor: ctor,
      methods, properties, staticMethods, staticProperties,
    };

    const iifeBody: IRStatement[] = [
      classDecl,
      {
        kind: "Return",
        value: { kind: "Identifier", name, binding: "local", strategy: DYNAMIC },
      },
    ];

    const params: { name: string; defaultValue: null; isRest: false; strategy: typeof DYNAMIC }[] =
      superParamName ? [{ name: superParamName, defaultValue: null, isRest: false, strategy: DYNAMIC }] : [];
    const args: IRExpression[] = superClass && superParamName ? [superClass] : [];

    // Return as a call to a self-executing function
    return {
      kind: "Call", strategy: DYNAMIC,
      callee: {
        kind: "Function",
        name: null,
        params,
        body: iifeBody,
        isArrow: false,
        isGenerator: false,
        isAsync: false,
        closureCaptures: [],
        strategy: DYNAMIC,
      },
      thisArg: null,
      args,
    };
  },
};
