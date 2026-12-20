/**
 * Operator expression emission: binary, unary, and update operators.
 */

import type { IRExpression } from "../../ir/nodes";
import type { ExpressionEmitContext } from "../expression-emit-context";
import { JSV, JSRT } from "../constants";

const SYS_MATH = "[System.Runtime]System.Math";
const SYS_STRING = "[System.Runtime]System.String";

const EQUALITY: Record<string, string> = { "===": "StrictEquals", "!==": "StrictEquals", "==": "AbstractEquals", "!=": "AbstractEquals" };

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

  emitUnaryOp(expr: { op: string; operand: IRExpression; heldAs?: string }): void {
    if (expr.op === "hold") {
      const { s } = this.ctx;
      if (!s.locals.has(expr.heldAs!)) s.addLocal(expr.heldAs!, JSV);
      this.ctx.emitAsJSValue(expr.operand);
      s.storeLocal(expr.heldAs!);
      s.loadLocal(expr.heldAs!);
      return;
    }
    if (expr.op === "void" && expr.operand.kind === "Literal") {
      this.ctx.s.emitLoadUndefined();
      return;
    }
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
    if (expr.operand.kind === "PropertyAccess" || expr.operand.kind === "ElementAccess") {
      this.emitMemberUpdate(expr);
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
      this.emitUpdateAndStore(expr, expr.operand);
    }
  }

  /** The value to update is on the stack as a JSValue; leaves the result of the expression there. A BigInt stays a BigInt. */
  private emitUpdateAndStore(expr: { op: "++" | "--"; prefix: boolean }, target: IRExpression): void {
    const { w } = this.ctx.s;
    if (!expr.prefix) {
      w.emit(`call ${JSV} ${JSRT}::ToNumeric(${JSV})`); // the old value, as a number, is the result
      w.emit(`dup`);
    }
    w.emit(`call ${JSV} ${JSRT}::${expr.op === "++" ? "Increment" : "Decrement"}(${JSV})`);
    if (expr.prefix) w.emit(`dup`);
    this.ctx.emitStoreTarget(target);
  }

  /** `o.p++`, `--o[k]`: the object and the key are evaluated once, before the value is read */
  private emitMemberUpdate(expr: { op: "++" | "--"; prefix: boolean; operand: IRExpression }): void {
    const target = this.ctx.preEvaluateAssignmentTarget(expr.operand);
    this.ctx.emit(target);
    this.emitUpdateAndStore(expr, target);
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
      this.ctx.s.w.emit(`cgt.un`); this.ctx.s.w.emit(`ldc.i4.0`); this.ctx.s.w.emit(`ceq`);
      return true;
    }
    if (expr.op === ">=") {
      this.ctx.emitAsFloat64(expr.left); this.ctx.emitAsFloat64(expr.right);
      this.ctx.s.w.emit(`clt.un`); this.ctx.s.w.emit(`ldc.i4.0`); this.ctx.s.w.emit(`ceq`);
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

  /** Compares the two JSValues on the stack; leaves 0 or 1 */
  private emitEquality(op: string): void {
    this.ctx.s.w.emit(`call bool ${JSRT}::${EQUALITY[op]}(${JSV}, ${JSV})`);
    if (op.startsWith("!")) {
      this.ctx.s.w.emit(`ldc.i4.0`);
      this.ctx.s.w.emit(`ceq`);
    }
  }

  /** A comparison that gives a bool without making a JSValue of it. False when there is none for the operator: then nothing is emitted. */
  emitComparison(expr: { op: string; left: IRExpression; right: IRExpression; strategy: any }): boolean {
    const isNumeric = this.ctx.s.currentFastVariant
      || (this.ctx.s.isEffectivelyFloat64(expr.left) && this.ctx.s.isEffectivelyFloat64(expr.right));
    if (isNumeric && (EQUALITY[expr.op] || ["<", ">", "<=", ">="].includes(expr.op))) return this.emitStaticNumericBinaryOp(expr);
    if (!EQUALITY[expr.op]) return false;
    this.ctx.emitAsJSValue(expr.left);
    this.ctx.emitAsJSValue(expr.right);
    this.emitEquality(expr.op);
    return true;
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
    } else if (EQUALITY[op]) {
      this.emitEquality(op);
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
