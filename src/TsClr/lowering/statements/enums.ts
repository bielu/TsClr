import * as ts from "../../syntax";
import type { IRStatement, IRExpression } from "../../ir/nodes";
import type { StatementLowerer, LoweringContext } from "../lowerer";
import { DYNAMIC } from "../lowerer";

export const enumDeclarationLowerer: StatementLowerer = {
  isMatch: (node) => ts.isEnumDeclaration(node),
  lower: (node, ctx) => {
    const enumNode = node as ts.EnumDeclaration;
    const name = enumNode.name.text;
    const stmts: IRStatement[] = [];
    const objTmp = ctx.tmpName("enum");

    stmts.push({
      kind: "VarDecl", name: objTmp, declKind: "const", strategy: DYNAMIC,
      init: { kind: "ObjectLiteral", properties: [], strategy: DYNAMIC },
    });

    let autoValue = 0;
    for (const member of enumNode.members) {
      const memberName = ts.isIdentifier(member.name) ? member.name.text : member.name.getText();
      let valueExpr: IRExpression;

      if (member.initializer) {
        valueExpr = ctx.lowerExpression(member.initializer);
        if (ts.isNumericLiteral(member.initializer)) {
          autoValue = Number(member.initializer.text) + 1;
        } else {
          autoValue = NaN;
        }
      } else {
        valueExpr = { kind: "Literal", value: autoValue, strategy: DYNAMIC };
        autoValue++;
      }

      stmts.push({
        kind: "ExpressionStmt",
        expression: {
          kind: "Assignment", op: "=", strategy: DYNAMIC,
          target: { kind: "PropertyAccess", property: memberName, strategy: DYNAMIC, object: { kind: "Identifier", name: objTmp, binding: "local", strategy: DYNAMIC } },
          value: valueExpr,
        },
      });

      if (!isNaN(autoValue) || (member.initializer && ts.isNumericLiteral(member.initializer))) {
        stmts.push({
          kind: "ExpressionStmt",
          expression: {
            kind: "Assignment", op: "=", strategy: DYNAMIC,
            target: { kind: "ElementAccess", strategy: DYNAMIC, object: { kind: "Identifier", name: objTmp, binding: "local", strategy: DYNAMIC }, index: valueExpr },
            value: { kind: "Literal", value: memberName, strategy: DYNAMIC },
          },
        });
      }
    }

    stmts.push({
      kind: "VarDecl", name, declKind: "const", strategy: DYNAMIC,
      init: { kind: "Identifier", name: objTmp, binding: "local", strategy: DYNAMIC },
    });

    return { kind: "Block", body: stmts };
  },
};
