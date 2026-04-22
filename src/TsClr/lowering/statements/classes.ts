import * as ts from "typescript";
import type { IRStatement, IRClassMethod, IRClassProperty, IRFunctionDecl, IRExpression } from "../../ir/nodes";
import type { StatementLowerer, LoweringContext } from "../lowerer";
import { DYNAMIC } from "../lowerer";
import { manglePropertyName } from "../expressions/access";
import { wrapGeneratorBody } from "./functions";
import { wrapReturnsInPromise, wrapAsyncBodyInTryCatch } from "../async-helpers";

export const classDeclarationLowerer: StatementLowerer = {
  isMatch: (node) => ts.isClassDeclaration(node),
  lower: (node, ctx) => {
    const cls = node as ts.ClassDeclaration;
    const name = cls.name?.text ?? "<anonymous>";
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
        // Inject parameter property assignments: constructor(public x) → this.x = x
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
          isArrow: false, isGenerator: false, isAsync: false, isStrict: true,
          closureCaptures: [], strategy: DYNAMIC,
        };
      } else if (ts.isMethodDeclaration(member)) {
        const isComp = ts.isComputedPropertyName(member.name);
        const memberName = ts.isPrivateIdentifier(member.name)
          ? manglePropertyName(member.name)
          : (member.name as any).text ?? member.name.getText();
        const isGen = !!member.asteriskToken;
        const isAsyncMethod = !!(ts.canHaveModifiers(member) && ts.getModifiers(member)?.some((m: ts.Modifier) => m.kind === ts.SyntaxKind.AsyncKeyword));
        let methodBody = member.body ? ctx.lowerStatements(member.body.statements) : [];
        if (!isGen && !isAsyncMethod) methodBody = ctx.injectParamDestructuring(member.parameters, methodBody);
        if (isAsyncMethod) {
          methodBody = wrapReturnsInPromise(methodBody);
          methodBody = ctx.injectParamDestructuring(member.parameters, methodBody);
          methodBody.push({ kind: "Return", value: {
            kind: "Call", strategy: DYNAMIC,
            callee: { kind: "PropertyAccess", property: "resolve", strategy: DYNAMIC, object: { kind: "Identifier", name: "Promise", binding: "global", strategy: DYNAMIC } },
            thisArg: { kind: "Identifier", name: "Promise", binding: "global", strategy: DYNAMIC },
            args: [{ kind: "Literal", value: undefined, strategy: DYNAMIC }],
          }});
          methodBody = wrapAsyncBodyInTryCatch(methodBody);
        }
        if (isGen) {
          methodBody = wrapGeneratorBody(methodBody);
          const preLen = methodBody.length;
          methodBody = ctx.injectParamDestructuring(member.parameters, methodBody);
          if (methodBody.length > preLen) {
            const injectedVarNames: string[] = [];
            for (let si = 0; si < methodBody.length - preLen; si++) {
              const s = methodBody[si] as any;
              if (s.kind === "VarDecl") injectedVarNames.push(s.name);
            }
            const retStmt = methodBody.find((s: any) => s.kind === "Return") as any;
            if (retStmt?.value?.args?.[0]?.kind === "Function") {
              retStmt.value.args[0].closureCaptures = [...(retStmt.value.args[0].closureCaptures || []), ...injectedVarNames];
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
          : (member.name as any).text ?? member.name.getText();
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
          : (member.name as any).text ?? member.name.getText();
        const prop: IRClassProperty = {
          name: memberName,
          init: member.initializer ? ctx.lowerExpression(member.initializer) : null,
          isComputed: isComp,
          computedKey: isComp ? ctx.lowerExpression((member.name as ts.ComputedPropertyName).expression) : null,
        };
        if (isStatic) staticProperties.push(prop); else properties.push(prop);
      }
    }

    // Collect decorators
    const decorators: IRExpression[] = [];
    const decs = ts.canHaveDecorators(cls) ? ts.getDecorators(cls) : undefined;
    if (decs) {
      for (const d of decs) {
        decorators.push(ctx.lowerExpression(d.expression));
      }
    }

    // If subclass has no explicit constructor, generate implicit: constructor(...args) { super(...args); }
    // We use $passthrough_args as a special marker so the emitter can forward the raw args array.
    if (!ctor && superClass) {
      ctor = {
        kind: "FunctionDecl", name: "constructor",
        params: [{ name: "$passthrough_args", defaultValue: null, isRest: true }],
        body: [{
          kind: "ExpressionStmt",
          expression: {
            kind: "Call", strategy: DYNAMIC,
            callee: { kind: "Identifier", name: "super", binding: "local", strategy: DYNAMIC },
            thisArg: null,
            args: [{ kind: "Spread", argument: { kind: "Identifier", name: "$passthrough_args", binding: "local", strategy: DYNAMIC }, strategy: DYNAMIC }],
          },
        }],
        isArrow: false, isGenerator: false, isAsync: false, isStrict: true,
        closureCaptures: [], strategy: DYNAMIC,
      };
    }

    return {
      kind: "ClassDecl", name, superClass, constructor: ctor,
      methods, properties, staticMethods, staticProperties,
      decorators: decorators.length > 0 ? decorators : undefined,
    };
  },
};
