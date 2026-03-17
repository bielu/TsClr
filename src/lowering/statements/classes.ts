import * as ts from "typescript";
import type { IRStatement, IRClassMethod, IRClassProperty, IRFunctionDecl, IRExpression } from "../../ir/nodes";
import type { StatementLowerer, LoweringContext } from "../lowerer";
import { DYNAMIC } from "../lowerer";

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
        ctor = {
          kind: "FunctionDecl", name: "constructor",
          params: ctx.lowerParams(member.parameters),
          body,
          isArrow: false, isGenerator: false, isAsync: false,
          closureCaptures: [], strategy: DYNAMIC,
        };
      } else if (ts.isMethodDeclaration(member)) {
        const method: IRClassMethod = {
          name: member.name.getText(),
          params: ctx.lowerParams(member.parameters),
          body: member.body ? ctx.lowerStatements(member.body.statements) : [],
          isComputed: ts.isComputedPropertyName(member.name),
        };
        if (isStatic) staticMethods.push(method); else methods.push(method);
      } else if (ts.isGetAccessorDeclaration(member) || ts.isSetAccessorDeclaration(member)) {
        const isGetter = ts.isGetAccessorDeclaration(member);
        const method: IRClassMethod = {
          name: (isGetter ? "$getter$" : "$setter$") + member.name.getText(),
          params: isGetter ? [] : ctx.lowerParams(member.parameters),
          body: member.body ? ctx.lowerStatements(member.body.statements) : [],
          isComputed: false,
        };
        if (isStatic) staticMethods.push(method); else methods.push(method);
      } else if (ts.isPropertyDeclaration(member)) {
        const prop: IRClassProperty = {
          name: member.name.getText(),
          init: member.initializer ? ctx.lowerExpression(member.initializer) : null,
          isComputed: ts.isComputedPropertyName(member.name),
        };
        if (isStatic) staticProperties.push(prop); else properties.push(prop);
      }
    }

    return {
      kind: "ClassDecl", name, superClass, constructor: ctor,
      methods, properties, staticMethods, staticProperties,
    };
  },
};
