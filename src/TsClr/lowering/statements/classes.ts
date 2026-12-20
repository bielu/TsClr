import * as ts from "../../syntax";
import type { IRExpression } from "../../ir/nodes";
import type { StatementLowerer } from "../lowerer";
import { DYNAMIC } from "../lowerer";
import { lowerClassMembers, implicitDerivedConstructor, withStaticThis } from "../class-member-utils";

export const classDeclarationLowerer: StatementLowerer = {
  isMatch: (node) => ts.isClassDeclaration(node),
  lower: (node, ctx) => {
    const cls = node as ts.ClassDeclaration;
    const name = cls.name?.text
      ?? (cls.modifiers?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword) ? "$default_export" : "<anonymous>");

    const { superClass: heritage, constructor: ctor, methods, properties, staticMethods, staticProperties } =
      lowerClassMembers(cls, ctx, { constructorIsStrict: true });

    // The module class writer extends a name. Anything else (`extends mixin(Base)`, `extends ns.Base`) is evaluated
    // once, before the class, into a constant of its own, which is what the class then extends.
    let superClass = heritage;
    if (heritage && heritage.kind !== "Identifier") {
      const superName = ctx.tmpName("superclass");
      ctx.pendingStatements.push({ kind: "VarDecl", name: superName, declKind: "const", strategy: DYNAMIC, init: heritage } as any);
      superClass = { kind: "Identifier", name: superName, binding: "local", strategy: DYNAMIC };
    }

    // Collect decorators
    const decorators: IRExpression[] = [];
    const decs = ts.getDecorators(cls);
    if (decs) {
      for (const d of decs) {
        decorators.push(ctx.lowerExpression(d.expression));
      }
    }

    const constructor = ctor ?? (superClass ? implicitDerivedConstructor() : null);

    return {
      kind: "ClassDecl", name, superClass, constructor,
      methods, properties, staticMethods, staticProperties: withStaticThis(staticProperties, name),
      decorators: decorators.length > 0 ? decorators : undefined,
    };
  },
};
