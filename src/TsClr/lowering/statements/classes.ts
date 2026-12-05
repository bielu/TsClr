import * as ts from "typescript";
import type { IRExpression } from "../../ir/nodes";
import type { StatementLowerer } from "../lowerer";
import { DYNAMIC } from "../lowerer";
import { lowerClassMembers, implicitDerivedConstructor } from "../class-member-utils";

export const classDeclarationLowerer: StatementLowerer = {
  isMatch: (node) => ts.isClassDeclaration(node),
  lower: (node, ctx) => {
    const cls = node as ts.ClassDeclaration;
    const name = cls.name?.text
      ?? (cls.modifiers?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword) ? "$default_export" : "<anonymous>");

    const { superClass, constructor: ctor, methods, properties, staticMethods, staticProperties } =
      lowerClassMembers(cls, ctx, { constructorIsStrict: true });

    // Collect decorators
    const decorators: IRExpression[] = [];
    const decs = ts.canHaveDecorators(cls) ? ts.getDecorators(cls) : undefined;
    if (decs) {
      for (const d of decs) {
        decorators.push(ctx.lowerExpression(d.expression));
      }
    }

    const constructor = ctor ?? (superClass ? implicitDerivedConstructor() : null);

    return {
      kind: "ClassDecl", name, superClass, constructor,
      methods, properties, staticMethods, staticProperties,
      decorators: decorators.length > 0 ? decorators : undefined,
    };
  },
};
