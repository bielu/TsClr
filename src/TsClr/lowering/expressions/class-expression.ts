/**
 * Class expression lowering.
 * `const Foo = class extends Bar { ... }` → Function expression that constructs objects.
 *
 * Strategy: Convert to an IIFE that declares the class and returns the constructor.
 * This reuses the ClassDecl statement handling in the emitter.
 */

import * as ts from "../../syntax";
import type { IRExpression, IRStatement } from "../../ir/nodes";
import type { ExpressionLowerer } from "../lowerer";
import { DYNAMIC } from "../lowerer";
import { lowerClassMembers, implicitDerivedConstructor, withStaticThis } from "../class-member-utils";

export const classExpressionLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isClassExpression(node),
  lower: (node, ctx) => {
    const cls = node as ts.ClassExpression;
    const name = cls.name?.text ?? "$ClassExpr";

    const { superClass, constructor: ctor, methods, properties, staticMethods, staticProperties } =
      lowerClassMembers(cls, ctx);

    // If there's a superclass, pass it as a parameter to an IIFE to ensure it's accessible.
    // Otherwise, emit as a simple IIFE.
    const superParamName = superClass ? "$super" : null;
    const classDecl: IRStatement = {
      kind: "ClassDecl", name,
      superClass: superParamName
        ? { kind: "Identifier", name: superParamName, binding: "local", strategy: DYNAMIC }
        : superClass,
      constructor: ctor ?? (superClass ? implicitDerivedConstructor() : null),
      methods, properties, staticMethods, staticProperties: withStaticThis(staticProperties, name),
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
