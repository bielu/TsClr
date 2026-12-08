/**
 * Operator expression emission: binary, unary, and update operators.
 */

import type { IRExpression } from "../../ir/nodes";
import type { ExpressionEmitContext } from "../expression-emit-context";
import { JSV, JSRT } from "../constants";

const SYS_MATH = "[System.Runtime]System.Math";
const SYS_STRING = "[System.Runtime]System.String";

export class OperatorEmitter {
  constructor(private ctx: ExpressionEmitContext) {}

  emitBinaryOp(expr: { op: string; left: IRExpression; right: IRExpression; strategy: any }): void {
    const isStaticNum = this.ctx.s.currentFastVariant
      || (this.ctx.s.isEffectivelyFloat64(expr.left) && this.ctx.s.isEffectivelyFloat64(expr.right));
    const ls = expr.left.strategy;
    const rs = expr.right.strategy;
    const isStaticStr = ls?.mode === "static" && ls.clrType === "string"
                     && rs?.mode === "static" && rs.clrType === "string";

    if (isStaticNum) {
      if (this.emitStaticNumericBinaryOp(expr)) return;
    }

    if (isStaticStr && expr.op === "+") {
      this.ctx.emitAsString(expr.left);
      this.ctx.emitAsString(expr.right);
      this.ctx.s.w.emit(`call string ${SYS_STRING}::Concat(string, string)`);
      return;
    }

    if (this.ctx.s.isKnownNumeric(expr.left) && this.ctx.s.isKnownNumeric(expr.right)) {
      const numericOps: Record<string, string> = {
        "+": "AddNumeric", "-": "SubtractNumeric", "*": "MultiplyNumeric",
        "/": "DivideNumeric", "%": "RemainderNumeric",
      };
      if (numericOps[expr.op]) {
        this.ctx.emitAsJSValue(expr.left);
        this.ctx.emitAsJSValue(expr.right);
        this.ctx.s.w.emit(`call ${JSV} ${JSRT}::${numericOps[expr.op]}(${JSV}, ${JSV})`);
        return;
      }
    }

    this.ctx.emitAsJSValue(expr.left);
    this.ctx.emitAsJSValue(expr.right);
    this.emitDynamicBinaryOp(expr.op);
  }

  emitUnaryOp(expr: { op: string; operand: IRExpression }): void {
    if (expr.op === "delete") {
      const isStrict = this.ctx.s.isCurrentFunctionStrict || this.ctx.s.isModuleStrict;
      const deleteMethod = isStrict ? "DeletePropStrict" : "DeleteProp";
      if (expr.operand.kind === "PropertyAccess") {
        this.ctx.emit(expr.operand.object);
        this.ctx.emitPropertyNameLoad(expr.operand.property);
        this.ctx.s.emitBoxString();
        this.ctx.s.w.emit(`call bool ${JSV}::${deleteMethod}(${JSV}, ${JSV})`);
        this.ctx.s.emitBoxBool();
      } else if (expr.operand.kind === "ElementAccess") {
        this.ctx.emit(expr.operand.object);
        this.ctx.emit(expr.operand.index);
        this.ctx.s.w.emit(`call bool ${JSV}::${deleteMethod}(${JSV}, ${JSV})`);
        this.ctx.s.emitBoxBool();
      } else if (isStrict && expr.operand.kind === "Identifier") {
        // Strict mode: delete of unqualified identifier is a SyntaxError
        this.ctx.s.w.emit(`ldstr "Delete of an unqualified identifier in strict mode."`);
        this.ctx.s.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.CilBinding.JSSyntaxError::.ctor(string)`);
        this.ctx.s.w.emit(`throw`);
      } else if (expr.operand.kind === "Identifier") {
        // Non-strict delete of identifier: returns false if the binding exists, true otherwise
        const name = (expr.operand as any).name;
        if (this.ctx.s.locals.has(name) || this.ctx.s.moduleVarNames.has(name)
            || this.ctx.s.readsClosure.includes(name)) {
          this.ctx.s.emitLoadFalse();
        } else {
          this.ctx.s.emitLoadTrue();
        }
      } else {
        this.ctx.s.emitLoadTrue();
      }
      return;
    }

    this.ctx.emit(expr.operand);
    switch (expr.op) {
      case "-": this.ctx.s.w.emit(`call ${JSV} ${JSRT}::UnaryMinus(${JSV})`); break;
      case "+": this.ctx.s.w.emit(`call ${JSV} ${JSRT}::UnaryPlus(${JSV})`); break;
      case "!": this.ctx.s.w.emit(`call ${JSV} ${JSRT}::LogicalNot(${JSV})`); break;
      case "~": this.ctx.s.w.emit(`call ${JSV} ${JSRT}::BitwiseNot(${JSV})`); break;
      case "void":
        this.ctx.s.w.emit(`pop`);
        this.ctx.s.emitLoadUndefined();
        break;
    }
  }

  emitUpdateOp(expr: { op: "++" | "--"; prefix: boolean; operand: IRExpression }): void {
    if (expr.operand.kind === "PropertyAccess") {
      this.emitUpdateOpPropertyAccess(expr as any);
      return;
    }
    if (expr.operand.kind === "ElementAccess") {
      this.emitUpdateOpElementAccess(expr as any);
      return;
    }
    if (expr.operand.kind !== "Identifier") return;

    const isStatic = this.ctx.s.staticNumberLocals.has(expr.operand.name);
    const delta = expr.op === "++" ? "1" : "-1";

    if (isStatic) {
      this.ctx.s.loadLocal(expr.operand.name);
      if (expr.prefix) {
        this.ctx.s.w.emit(`ldc.r8 ${delta}`);
        this.ctx.s.w.emit(`add`);
        this.ctx.s.w.emit(`dup`);
        this.ctx.s.storeLocal(expr.operand.name);
      } else {
        this.ctx.s.w.emit(`dup`);
        this.ctx.s.w.emit(`ldc.r8 ${delta}`);
        this.ctx.s.w.emit(`add`);
        this.ctx.s.storeLocal(expr.operand.name);
      }
    } else {
      this.ctx.emit(expr.operand);
      if (expr.prefix) {
        this.ctx.s.emitUnboxDouble();
        this.ctx.s.w.emit(`ldc.r8 ${delta}`);
        this.ctx.s.w.emit(`add`);
        this.ctx.s.emitBoxDouble();
        this.ctx.s.w.emit(`dup`);
        this.ctx.emitStoreTarget(expr.operand);
      } else {
        this.ctx.s.w.emit(`dup`);
        this.ctx.s.emitUnboxDouble();
        this.ctx.s.w.emit(`ldc.r8 ${delta}`);
        this.ctx.s.w.emit(`add`);
        this.ctx.s.emitBoxDouble();
        this.ctx.emitStoreTarget(expr.operand);
      }
    }
  }

  /** `o[k]++`, `--o[k]`: the object and the key are evaluated once, before the value is read */
  private emitUpdateOpElementAccess(expr: { op: "++" | "--"; prefix: boolean; operand: IRExpression }): void {
    const delta = expr.op === "++" ? "1" : "-1";
    const target = this.ctx.preEvaluateAssignmentTarget(expr.operand);
    this.ctx.emit(target);
    this.ctx.s.emitUnboxDouble();
    if (!expr.prefix) this.ctx.s.w.emit(`dup`); // the old value, as a number, is the result
    this.ctx.s.w.emit(`ldc.r8 ${delta}`);
    this.ctx.s.w.emit(`add`);
    this.ctx.s.emitBoxDouble();
    if (expr.prefix) {
      this.ctx.s.w.emit(`dup`);
      this.ctx.emitStoreTarget(target);
    } else {
      this.ctx.emitStoreTarget(target);
      this.ctx.s.emitBoxDouble();
    }
  }

  private emitUpdateOpPropertyAccess(expr: { op: "++" | "--"; prefix: boolean; operand: { kind: "PropertyAccess"; object: IRExpression; property: string } }): void {
    const delta = expr.op === "++" ? "1" : "-1";
    this.ctx.emit(expr.operand.object);
    this.ctx.emitPropertyNameLoad(expr.operand.property);
    this.ctx.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);

    if (expr.prefix) {
      this.ctx.s.emitUnboxDouble();
      this.ctx.s.w.emit(`ldc.r8 ${delta}`);
      this.ctx.s.w.emit(`add`);
      this.ctx.s.emitBoxDouble();
      this.ctx.s.w.emit(`dup`);
      this.ctx.emitStoreTarget(expr.operand as any);
    } else {
      this.ctx.s.emitUnboxDouble();
      this.ctx.s.w.emit(`dup`);
      this.ctx.s.w.emit(`ldc.r8 ${delta}`);
      this.ctx.s.w.emit(`add`);
      this.ctx.s.emitBoxDouble();
      this.ctx.emitStoreTarget(expr.operand as any);
      this.ctx.s.emitBoxDouble();
    }
  }

  private emitStaticNumericBinaryOp(expr: { op: string; left: IRExpression; right: IRExpression }): boolean {
    const staticArith: Record<string, string> = { "+": "add", "-": "sub", "*": "mul", "/": "div", "%": "rem" };
    const staticCmp: Record<string, string> = { "<": "clt", ">": "cgt" };

    if (staticArith[expr.op]) {
      this.ctx.emitAsFloat64(expr.left);
      this.ctx.emitAsFloat64(expr.right);
      this.ctx.s.w.emit(staticArith[expr.op]);
      return true;
    }
    if (expr.op === "**") {
      this.ctx.emitAsFloat64(expr.left);
      this.ctx.emitAsFloat64(expr.right);
      this.ctx.s.w.emit(`call float64 ${SYS_MATH}::Pow(float64, float64)`);
      return true;
    }
    if (staticCmp[expr.op]) {
      this.ctx.emitAsFloat64(expr.left);
      this.ctx.emitAsFloat64(expr.right);
      this.ctx.s.w.emit(staticCmp[expr.op]);
      return true;
    }
    if (expr.op === "<=") {
      this.ctx.emitAsFloat64(expr.left); this.ctx.emitAsFloat64(expr.right);
      this.ctx.s.w.emit(`cgt`); this.ctx.s.w.emit(`ldc.i4.0`); this.ctx.s.w.emit(`ceq`);
      return true;
    }
    if (expr.op === ">=") {
      this.ctx.emitAsFloat64(expr.left); this.ctx.emitAsFloat64(expr.right);
      this.ctx.s.w.emit(`clt`); this.ctx.s.w.emit(`ldc.i4.0`); this.ctx.s.w.emit(`ceq`);
      return true;
    }
    if (expr.op === "===" || expr.op === "==") {
      this.ctx.emitAsFloat64(expr.left); this.ctx.emitAsFloat64(expr.right);
      this.ctx.s.w.emit(`ceq`);
      return true;
    }
    if (expr.op === "!==" || expr.op === "!=") {
      this.ctx.emitAsFloat64(expr.left); this.ctx.emitAsFloat64(expr.right);
      this.ctx.s.w.emit(`ceq`); this.ctx.s.w.emit(`ldc.i4.0`); this.ctx.s.w.emit(`ceq`);
      return true;
    }
    return false;
  }

  private emitDynamicBinaryOp(op: string): void {
    const runtimeOps: Record<string, string> = {
      "+": "Add", "-": "Subtract", "*": "Multiply", "/": "Divide",
      "%": "Remainder", "**": "Exponentiate",
      "<": "LessThan", ">": "GreaterThan",
      "<=": "LessThanOrEqual", ">=": "GreaterThanOrEqual",
      "&": "BitwiseAnd", "|": "BitwiseOr", "^": "BitwiseXor",
      "<<": "LeftShift", ">>": "SignedRightShift", ">>>": "UnsignedRightShift",
    };

    if (runtimeOps[op]) {
      this.ctx.s.w.emit(`call ${JSV} ${JSRT}::${runtimeOps[op]}(${JSV}, ${JSV})`);
    } else if (op === "===") {
      this.ctx.s.w.emit(`call bool ${JSRT}::StrictEquals(${JSV}, ${JSV})`);
      this.ctx.s.emitBoxBool();
    } else if (op === "!==") {
      this.ctx.s.w.emit(`call bool ${JSRT}::StrictEquals(${JSV}, ${JSV})`);
      this.ctx.s.w.emit(`ldc.i4.0`); this.ctx.s.w.emit(`ceq`);
      this.ctx.s.emitBoxBool();
    } else if (op === "==") {
      this.ctx.s.w.emit(`call bool ${JSRT}::AbstractEquals(${JSV}, ${JSV})`);
      this.ctx.s.emitBoxBool();
    } else if (op === "!=") {
      this.ctx.s.w.emit(`call bool ${JSRT}::AbstractEquals(${JSV}, ${JSV})`);
      this.ctx.s.w.emit(`ldc.i4.0`); this.ctx.s.w.emit(`ceq`);
      this.ctx.s.emitBoxBool();
    } else if (op === ",") {
      const tmpR = "$comma_r_" + this.ctx.s.w.newLabel("");
      if (!this.ctx.s.locals.has(tmpR)) this.ctx.s.addLocal(tmpR, JSV);
      this.ctx.s.storeLocal(tmpR);
      this.ctx.s.w.emit(`pop`);
      this.ctx.s.loadLocal(tmpR);
    } else if (op === "in") {
      const tmpKey = "$in_key_" + this.ctx.s.w.newLabel("");
      const tmpObj = "$in_obj_" + this.ctx.s.w.newLabel("");
      if (!this.ctx.s.locals.has(tmpKey)) this.ctx.s.addLocal(tmpKey, JSV);
      if (!this.ctx.s.locals.has(tmpObj)) this.ctx.s.addLocal(tmpObj, JSV);
      this.ctx.s.storeLocal(tmpObj);
      this.ctx.s.storeLocal(tmpKey);
      // ES §13.10.1: RHS of 'in' must be an object, else TypeError
      this.ctx.s.loadLocal(tmpObj);
      this.ctx.s.w.emit(`call void [TsClr.Runtime]TsClr.Runtime.Operations.JSRuntime::RequireObject(${JSV})`);
      this.ctx.s.loadLocal(tmpObj);
      this.ctx.s.loadLocal(tmpKey);
      this.ctx.s.w.emit(`call bool ${JSV}::HasPropJSV(${JSV}, ${JSV})`);
      this.ctx.s.emitBoxBool();
    }
  }
}
