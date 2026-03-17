/**
 * Namespace lowering: desugar TS namespaces to object + function pattern.
 *
 * namespace Geo {
 *   export function area(r: number) { return 3.14 * r * r; }
 *   export const PI = 3.14;
 * }
 *
 * → const Geo = {};
 *   Geo.area = function(r) { return 3.14 * r * r; };
 *   Geo.PI = 3.14;
 */

import * as ts from "typescript";
import type { IRStatement, IRExpression } from "../../ir/nodes";
import type { StatementLowerer, LoweringContext } from "../lowerer";
import { DYNAMIC } from "../lowerer";

export const namespaceDeclarationLowerer: StatementLowerer = {
  isMatch: (node) => ts.isModuleDeclaration(node) && !!(node.flags & ts.NodeFlags.Namespace),
  lower: (node, ctx) => {
    const ns = node as ts.ModuleDeclaration;
    const name = ns.name.text;
    const stmts: IRStatement[] = [];

    // Create the namespace object
    stmts.push({
      kind: "VarDecl", name, declKind: "const", strategy: DYNAMIC,
      init: { kind: "ObjectLiteral", properties: [], strategy: DYNAMIC },
    });

    // Process the namespace body
    if (ns.body && ts.isModuleBlock(ns.body)) {
      for (const stmt of ns.body.statements) {
        const isExported = ts.canHaveModifiers(stmt) &&
          ts.getModifiers(stmt)?.some((m: ts.Modifier) => m.kind === ts.SyntaxKind.ExportKeyword);

        if (ts.isFunctionDeclaration(stmt) && stmt.name && isExported) {
          // export function area(r) { ... }
          // → Geo.area = function(r) { ... }
          let body = stmt.body ? ctx.lowerStatements(stmt.body.statements) : [];
          body = ctx.injectParamDestructuring(stmt.parameters, body);
          stmts.push({
            kind: "ExpressionStmt",
            expression: {
              kind: "Assignment", op: "=", strategy: DYNAMIC,
              target: {
                kind: "PropertyAccess", property: stmt.name.text, strategy: DYNAMIC,
                object: { kind: "Identifier", name, binding: "local", strategy: DYNAMIC },
              },
              value: {
                kind: "Function", name: stmt.name.text,
                params: ctx.lowerParams(stmt.parameters),
                body,
                isArrow: false, isGenerator: false, isAsync: false,
                closureCaptures: [], strategy: DYNAMIC,
              },
            },
          });
        } else if (ts.isVariableStatement(stmt) && isExported) {
          // export const PI = 3.14;
          // → Geo.PI = 3.14;
          for (const decl of stmt.declarationList.declarations) {
            if (ts.isIdentifier(decl.name) && decl.initializer) {
              stmts.push({
                kind: "ExpressionStmt",
                expression: {
                  kind: "Assignment", op: "=", strategy: DYNAMIC,
                  target: {
                    kind: "PropertyAccess", property: decl.name.text, strategy: DYNAMIC,
                    object: { kind: "Identifier", name, binding: "local", strategy: DYNAMIC },
                  },
                  value: ctx.lowerExpression(decl.initializer),
                },
              });
            }
          }
        } else if (ts.isClassDeclaration(stmt) && stmt.name && isExported) {
          // export class Foo { ... }
          // → Geo.Foo = class Foo { ... }
          const irClass = ctx.lowerStatement(stmt);
          if (irClass) stmts.push(irClass);
          stmts.push({
            kind: "ExpressionStmt",
            expression: {
              kind: "Assignment", op: "=", strategy: DYNAMIC,
              target: {
                kind: "PropertyAccess", property: stmt.name.text, strategy: DYNAMIC,
                object: { kind: "Identifier", name, binding: "local", strategy: DYNAMIC },
              },
              value: { kind: "Identifier", name: stmt.name.text, binding: "local", strategy: DYNAMIC },
            },
          });
        } else {
          // Non-exported statements — lower normally
          const ir = ctx.lowerStatement(stmt);
          if (ir) stmts.push(ir);
        }
      }
    }

    return { kind: "Block", body: stmts };
  },
};
