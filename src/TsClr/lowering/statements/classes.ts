import * as ts from "typescript";
import type { IRExpression } from "../../ir/nodes";
import type { StatementLowerer } from "../lowerer";
import { DYNAMIC } from "../lowerer";
import { lowerClassMembers } from "../class-member-utils";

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

    // If subclass has no explicit constructor, generate implicit: constructor(...args) { super(...args); }
    // We use $passthrough_args as a special marker so the emitter can forward the raw args array.
    let constructor = ctor;
    if (!constructor && superClass) {
      constructor = {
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
      kind: "ClassDecl", name, superClass, constructor,
      methods, properties, staticMethods, staticProperties,
      decorators: decorators.length > 0 ? decorators : undefined,
    };
  },
};
