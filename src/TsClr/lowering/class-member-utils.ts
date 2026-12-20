/**
 * Shared logic for lowering class members (constructor, methods, getters/setters, properties).
 * Used by both class declarations (statements/classes.ts) and class expressions (expressions/class-expression.ts).
 */

import * as ts from "../syntax";
import type { IRStatement, IRClassMethod, IRClassProperty, IRFunctionDecl, IRExpression } from "../ir/nodes";
import type { LoweringContext } from "./lowerer";
import { DYNAMIC } from "./lowerer";
import { manglePropertyName } from "./expressions/access";
import { rewriteStaticInitializer, rewriteSuperStaticAccess } from "../emit/super-rewriter";
import { wrapFunctionBody } from "./async-helpers";

export interface LowerClassMembersResult {
  superClass: IRExpression | null;
  constructor: IRFunctionDecl | null;
  methods: IRClassMethod[];
  properties: IRClassProperty[];
  staticMethods: IRClassMethod[];
  staticProperties: IRClassProperty[];
}

export interface LowerClassMembersOptions {
  /** If true, set isStrict on the constructor. Used by class declarations. */
  constructorIsStrict?: boolean;
}

export function lowerClassMembers(
  cls: ts.ClassDeclaration | ts.ClassExpression,
  ctx: LoweringContext,
  options?: LowerClassMembersOptions,
): LowerClassMembersResult {
  let superClass: IRExpression | null = null;
  let ctor: IRFunctionDecl | null = null;
  const methods: IRClassMethod[] = [];
  const properties: IRClassProperty[] = [];
  const staticMethods: IRClassMethod[] = [];
  const staticProperties: IRClassProperty[] = [];

  // Heritage clause processing (extends)
  for (const clause of cls.heritageClauses ?? []) {
    if (clause.token === ts.SyntaxKind.ExtendsKeyword && clause.types.length > 0) {
      superClass = ctx.lowerExpression((clause.types[0] as ts.ExpressionWithTypeArguments).expression);
    }
  }

  for (const member of cls.members) {
    const isStatic = !!(ts.getModifiers(member)?.some((m: ts.Modifier) => m.kind === ts.SyntaxKind.StaticKeyword));

    if (ts.isConstructorDeclaration(member)) {
      let body = ctx.lowerStatements(ts.bodyOf(member)?.statements ?? []);
      // Inject parameter property assignments: constructor(public x) → this.x = x
      const paramPropAssignments: IRStatement[] = [];
      for (const param of member.parameters) {
        const mods = ts.getModifiers(param);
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
      body = ctx.injectParamDestructuring(member.parameters, [...paramPropAssignments, ...body]);
      ctor = {
        kind: "FunctionDecl", name: "constructor",
        params: ctx.lowerParams(member.parameters),
        body,
        isArrow: false, isGenerator: false, isAsync: false,
        ...(options?.constructorIsStrict ? { isStrict: true } : {}),
        closureCaptures: [], strategy: DYNAMIC,
      };
    } else if (ts.isMethodDeclaration(member)) {
      const isComp = ts.isComputedPropertyName(member.name);
      const memberName = ts.isPrivateIdentifier(member.name)
        ? manglePropertyName(member.name)
        : (member.name as any).text ?? member.name.getText();
      const isGen = !!member.asteriskToken;
      const isAsyncMethod = !!(ts.getModifiers(member)?.some((m: ts.Modifier) => m.kind === ts.SyntaxKind.AsyncKeyword));
      let methodBody = ctx.lowerStatements(ts.bodyOf(member)?.statements ?? []);
      methodBody = wrapFunctionBody(methodBody, member.parameters, ctx, {
        isAsync: isAsyncMethod, isGenerator: isGen,
      });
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
      let accBody = ctx.lowerStatements(ts.bodyOf(member)?.statements ?? []);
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
    } else if (ts.isClassStaticBlockDeclaration(member)) {
      const block: IRExpression = {
        kind: "Function", name: null, params: [], body: ctx.lowerStatements(member.body.statements),
        isArrow: true, isGenerator: false, isAsync: false, closureCaptures: [], strategy: DYNAMIC,
      };
      staticProperties.push({ name: "", isBlock: true, isComputed: false, init: { kind: "Call", callee: block, args: [], thisArg: null, strategy: DYNAMIC } });
    }
  }

  return { superClass, constructor: ctor, methods, properties, staticMethods, staticProperties };
}

/** Static fields in terms of the class: `this` and `super` mean it and its parent there, as in a static method */
export function withStaticThis(fields: IRClassProperty[], className: string): IRClassProperty[] {
  return fields.map(field => {
    if (!field.init) return field;
    let init = field.init;
    if (field.isBlock && init.kind === "Call" && init.callee.kind === "Function")
      init = { ...init, callee: { ...init.callee, body: rewriteSuperStaticAccess(init.callee.body, className) } };
    return { ...field, init: rewriteStaticInitializer(init, className) };
  });
}

/**
 * The constructor of a subclass that declares none: constructor(...args) { super(...args); }
 * $passthrough_args marks the arguments so that the emitter can forward them as they are.
 */
export function implicitDerivedConstructor(): IRFunctionDecl {
  return {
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
