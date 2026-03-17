/**
 * CIL emission for IR expressions.
 * Split from emitter.ts for manageability.
 * Spec reference: 05-code-generation.md §2
 */

import type { IRExpression, IRParam, IRFunctionDecl } from "../ir/nodes";
import { ILWriter, escapeILString, sanitizeName } from "./il-writer";
import { JSV, JSNUM, JSSTR, JSRT, REALM, JSOBJ, JSARR, FUNC3, CLOSURE_ENV } from "./constants";
import type { EmitterState } from "./emitter-state";

export class ExpressionEmitter {
  constructor(private state: EmitterState) {}

  private get w(): ILWriter { return this.state.w; }

  emit(expr: IRExpression): void {
    switch (expr.kind) {
      case "Literal": this.emitLiteral(expr); break;
      case "Identifier": this.state.emitIdentifier(expr); break;
      case "BinaryOp": this.emitBinaryOp(expr); break;
      case "UnaryOp": this.emitUnaryOp(expr); break;
      case "UpdateOp": this.emitUpdateOp(expr); break;
      case "Call": this.emitCall(expr); break;
      case "New": this.emitNew(expr); break;
      case "PropertyAccess": this.emitPropertyAccess(expr); break;
      case "ElementAccess":
        this.emit(expr.object);
        this.emit(expr.index);
        this.w.emit(`callvirt instance ${JSV} ${JSV}::Get(${JSV})`);
        break;
      case "Assignment": this.emitAssignment(expr); break;
      case "Conditional": this.emitConditional(expr); break;
      case "Logical": this.emitLogical(expr); break;
      case "ObjectLiteral": this.emitObjectLiteral(expr); break;
      case "ArrayLiteral": this.emitArrayLiteral(expr); break;
      case "Function": this.emitFunctionExpression(expr); break;
      case "TemplateLiteral": this.emitTemplateLiteral(expr); break;
      case "TypeOf":
        this.emit(expr.operand);
        this.w.emit(`call ${JSV} ${JSRT}::TypeOf(${JSV})`);
        break;
      case "InstanceOf":
        this.emit(expr.left);
        this.emit(expr.right);
        this.w.emit(`call bool ${JSRT}::InstanceOf(${JSV}, ${JSV})`);
        this.w.emit(`call ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::FromBool(bool)`);
        break;
      default:
        this.w.emit(`// TODO expression: ${(expr as any).kind}`);
        this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);
    }
  }

  private emitLiteral(lit: { value: string | number | boolean | null | undefined }): void {
    if (lit.value === undefined) {
      this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);
    } else if (lit.value === null) {
      this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Null`);
    } else if (lit.value === true) {
      this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::True`);
    } else if (lit.value === false) {
      this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::False`);
    } else if (typeof lit.value === "number") {
      this.w.emit(`ldc.r8 ${lit.value}`);
      this.w.emit(`newobj instance void ${JSNUM}::.ctor(float64)`);
    } else if (typeof lit.value === "string") {
      this.w.emit(`ldstr "${escapeILString(lit.value)}"`);
      this.w.emit(`newobj instance void ${JSSTR}::.ctor(string)`);
    }
  }

  private emitBinaryOp(expr: { op: string; left: IRExpression; right: IRExpression }): void {
    this.emit(expr.left);
    this.emit(expr.right);

    const runtimeOps: Record<string, string> = {
      "+": "Add", "-": "Subtract", "*": "Multiply", "/": "Divide",
      "%": "Remainder", "**": "Exponentiate",
      "<": "LessThan", ">": "GreaterThan",
      "<=": "LessThanOrEqual", ">=": "GreaterThanOrEqual",
      "&": "BitwiseAnd", "|": "BitwiseOr", "^": "BitwiseXor",
      "<<": "LeftShift", ">>": "SignedRightShift", ">>>": "UnsignedRightShift",
    };

    if (runtimeOps[expr.op]) {
      this.w.emit(`call ${JSV} ${JSRT}::${runtimeOps[expr.op]}(${JSV}, ${JSV})`);
    } else if (expr.op === "===") {
      this.w.emit(`call bool ${JSRT}::StrictEquals(${JSV}, ${JSV})`);
      this.w.emit(`call ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::FromBool(bool)`);
    } else if (expr.op === "!==") {
      this.w.emit(`call bool ${JSRT}::StrictEquals(${JSV}, ${JSV})`);
      this.w.emit(`ldc.i4.0`);
      this.w.emit(`ceq`);
      this.w.emit(`call ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::FromBool(bool)`);
    } else if (expr.op === "==") {
      this.w.emit(`call bool ${JSRT}::AbstractEquals(${JSV}, ${JSV})`);
      this.w.emit(`call ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::FromBool(bool)`);
    } else if (expr.op === "!=") {
      this.w.emit(`call bool ${JSRT}::AbstractEquals(${JSV}, ${JSV})`);
      this.w.emit(`ldc.i4.0`);
      this.w.emit(`ceq`);
      this.w.emit(`call ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::FromBool(bool)`);
    }
  }

  private emitUnaryOp(expr: { op: string; operand: IRExpression }): void {
    this.emit(expr.operand);
    switch (expr.op) {
      case "-": this.w.emit(`call ${JSV} ${JSRT}::UnaryMinus(${JSV})`); break;
      case "+": this.w.emit(`call ${JSV} ${JSRT}::UnaryPlus(${JSV})`); break;
      case "!": this.w.emit(`call ${JSV} ${JSRT}::LogicalNot(${JSV})`); break;
      case "~": this.w.emit(`call ${JSV} ${JSRT}::BitwiseNot(${JSV})`); break;
      case "void":
        this.w.emit(`pop`);
        this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);
        break;
    }
  }

  private emitUpdateOp(expr: { op: "++" | "--"; prefix: boolean; operand: IRExpression }): void {
    if (expr.operand.kind === "Identifier") {
      if (expr.prefix) {
        this.emit(expr.operand);
        this.w.emit(`callvirt instance float64 ${JSV}::ToNumber()`);
        this.w.emit(`ldc.r8 ${expr.op === "++" ? "1" : "-1"}`);
        this.w.emit(`add`);
        this.w.emit(`newobj instance void ${JSNUM}::.ctor(float64)`);
        this.w.emit(`dup`);
        this.state.emitStoreTarget(expr.operand);
      } else {
        this.emit(expr.operand);
        this.w.emit(`dup`);
        this.w.emit(`callvirt instance float64 ${JSV}::ToNumber()`);
        this.w.emit(`ldc.r8 ${expr.op === "++" ? "1" : "-1"}`);
        this.w.emit(`add`);
        this.w.emit(`newobj instance void ${JSNUM}::.ctor(float64)`);
        this.state.emitStoreTarget(expr.operand);
      }
    }
  }

  private emitCall(call: { callee: IRExpression; thisArg: IRExpression | null; args: IRExpression[] }): void {
    // Push thisArg
    if (call.thisArg) {
      this.emit(call.thisArg);
    } else {
      this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);
    }

    // Push callee
    if (call.callee.kind === "PropertyAccess") {
      this.emit(call.callee.object);
      this.w.emit(`ldstr "${escapeILString(call.callee.property)}"`);
      this.w.emit(`newobj instance void ${JSSTR}::.ctor(string)`);
      this.w.emit(`callvirt instance ${JSV} ${JSV}::Get(${JSV})`);
    } else {
      this.emit(call.callee);
    }

    // Build args array
    this.w.emit(`ldc.i4 ${call.args.length}`);
    this.w.emit(`newarr [TsClr.Runtime]TsClr.Runtime.JSValue`);
    for (let i = 0; i < call.args.length; i++) {
      this.w.emit(`dup`);
      this.w.emit(`ldc.i4 ${i}`);
      this.emit(call.args[i]);
      this.w.emit(`stelem.ref`);
    }

    // Reorganize stack: [thisArg, func, argsArray] → func.Call(thisArg, args)
    const tmpArgs = "$call_args_" + this.w.newLabel("");
    const tmpFunc = "$call_func_" + this.w.newLabel("");
    const tmpThis = "$call_this_" + this.w.newLabel("");

    this.state.ensureLocal(tmpArgs, `${JSV}[]`);
    this.state.ensureLocal(tmpFunc, JSV);
    this.state.ensureLocal(tmpThis, JSV);

    this.state.storeLocal(tmpArgs);
    this.state.storeLocal(tmpFunc);
    this.state.storeLocal(tmpThis);

    this.state.loadLocal(tmpFunc);
    this.state.loadLocal(tmpThis);
    this.state.loadLocal(tmpArgs);
    this.w.emit(`callvirt instance ${JSV} ${JSV}::Call(${JSV}, ${JSV}[])`);
  }

  private emitNew(expr: { callee: IRExpression; args: IRExpression[] }): void {
    this.emit(expr.callee);

    this.w.emit(`ldc.i4 ${expr.args.length}`);
    this.w.emit(`newarr [TsClr.Runtime]TsClr.Runtime.JSValue`);
    for (let i = 0; i < expr.args.length; i++) {
      this.w.emit(`dup`);
      this.w.emit(`ldc.i4 ${i}`);
      this.emit(expr.args[i]);
      this.w.emit(`stelem.ref`);
    }

    this.w.emit(`ldnull`);
    this.w.emit(`callvirt instance ${JSV} ${JSV}::Construct(${JSV}[], ${JSV})`);
  }

  private emitPropertyAccess(expr: { object: IRExpression; property: string }): void {
    this.emit(expr.object);
    this.w.emit(`ldstr "${escapeILString(expr.property)}"`);
    this.w.emit(`newobj instance void ${JSSTR}::.ctor(string)`);
    this.w.emit(`callvirt instance ${JSV} ${JSV}::Get(${JSV})`);
  }

  private emitAssignment(expr: { op: string; target: IRExpression; value: IRExpression }): void {
    if (expr.op === "=") {
      this.emit(expr.value);
      this.w.emit(`dup`);
      this.state.emitStoreTarget(expr.target);
    } else {
      const binaryOp = expr.op.slice(0, -1);
      this.emit(expr.target);
      this.emit(expr.value);
      const runtimeOps: Record<string, string> = {
        "+": "Add", "-": "Subtract", "*": "Multiply", "/": "Divide", "%": "Remainder",
      };
      this.w.emit(`call ${JSV} ${JSRT}::${runtimeOps[binaryOp]}(${JSV}, ${JSV})`);
      this.w.emit(`dup`);
      this.state.emitStoreTarget(expr.target);
    }
  }

  private emitConditional(expr: { condition: IRExpression; consequent: IRExpression; alternate: IRExpression }): void {
    const altLabel = this.w.newLabel("COND_ALT");
    const endLabel = this.w.newLabel("COND_END");
    this.emit(expr.condition);
    this.state.emitToBoolean();
    this.w.emit(`brfalse ${altLabel}`);
    this.emit(expr.consequent);
    this.w.emit(`br ${endLabel}`);
    this.w.emit(`${altLabel}:`);
    this.emit(expr.alternate);
    this.w.emit(`${endLabel}:`);
  }

  private emitLogical(expr: { op: "&&" | "||" | "??"; left: IRExpression; right: IRExpression }): void {
    const shortCircuit = this.w.newLabel("SHORT");
    this.emit(expr.left);
    this.w.emit(`dup`);

    if (expr.op === "&&") {
      this.state.emitToBoolean();
      this.w.emit(`brfalse ${shortCircuit}`);
    } else if (expr.op === "||") {
      this.state.emitToBoolean();
      this.w.emit(`brtrue ${shortCircuit}`);
    } else {
      this.w.emit(`callvirt instance bool ${JSV}::get_IsNullOrUndefined()`);
      this.w.emit(`brfalse ${shortCircuit}`);
    }

    this.w.emit(`pop`);
    this.emit(expr.right);
    this.w.emit(`${shortCircuit}:`);
  }

  private emitObjectLiteral(expr: { properties: Array<{ key: string | IRExpression; value: IRExpression; isComputed: boolean; isSpread: boolean }> }): void {
    this.w.emit(`call class ${REALM} ${REALM}::get_Current()`);
    this.w.emit(`callvirt instance ${JSOBJ} ${REALM}::CreateObject()`);

    for (const prop of expr.properties) {
      if (prop.isSpread) continue;
      this.w.emit(`dup`);
      if (typeof prop.key === "string") {
        this.w.emit(`ldstr "${escapeILString(prop.key)}"`);
        this.w.emit(`newobj instance void ${JSSTR}::.ctor(string)`);
      } else {
        this.emit(prop.key);
      }
      this.emit(prop.value);
      this.w.emit(`callvirt instance bool ${JSV}::Set(${JSV}, ${JSV})`);
      this.w.emit(`pop`);
    }
  }

  private emitArrayLiteral(expr: { elements: (IRExpression | null)[] }): void {
    this.w.emit(`call class ${REALM} ${REALM}::get_Current()`);
    this.w.emit(`callvirt instance ${JSARR} ${REALM}::CreateArray()`);

    for (const elem of expr.elements) {
      this.w.emit(`dup`);
      if (elem) {
        this.emit(elem);
      } else {
        this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);
      }
      this.w.emit(`callvirt instance void [TsClr.Runtime]TsClr.Runtime.JSArray::Push(${JSV})`);
    }
  }

  emitFunctionExpression(expr: { name: string | null; params: IRParam[]; body: any[]; isArrow: boolean; closureCaptures: string[] }): void {
    const lambdaName = `$lambda_${expr.name ?? ""}_${this.state.nextFunctionId()}`;
    this.state.addPendingFunction(lambdaName, {
      kind: "FunctionDecl",
      name: lambdaName,
      params: expr.params,
      body: expr.body,
      isArrow: expr.isArrow,
      isGenerator: false, isAsync: false,
      closureCaptures: expr.closureCaptures || [],
      strategy: { mode: "dynamic", clrType: "" },
    });

    this.w.emit(`ldnull`);
    this.w.emit(`ldftn ${JSV} ${this.state.currentModuleClass}::${sanitizeName(lambdaName)}(${JSV}, ${JSV}[])`);
    this.w.emit(`newobj instance void ${FUNC3}::.ctor(object, native int)`);
    this.w.emit(`ldstr "${escapeILString(expr.name ?? "")}"`);
    this.w.emit(`ldc.i4 ${expr.params.length}`);
    this.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.JSFunction::.ctor(${FUNC3}, string, int32)`);

    // Set closure env on the JSFunction if inner function captures variables
    if (expr.closureCaptures && expr.closureCaptures.length > 0 && this.state.capturedVars.size > 0) {
      for (const name of expr.closureCaptures) {
        if (this.state.capturedVars.has(name) && this.state.hasLocal(name)) {
          this.state.loadLocal("$env");
          this.w.emit(`ldc.i4 ${this.state.capturedVars.get(name)}`);
          this.state.loadLocal(name);
          this.w.emit(`callvirt instance void ${CLOSURE_ENV}::Set(int32, ${JSV})`);
        }
      }

      this.w.emit(`dup`);
      this.state.loadLocal("$env");
      this.w.emit(`callvirt instance void [TsClr.Runtime]TsClr.Runtime.JSFunction::set_ClosureEnv(${CLOSURE_ENV})`);
    }
  }

  private emitTemplateLiteral(expr: { quasis: string[]; expressions: IRExpression[] }): void {
    this.w.emit(`ldstr "${escapeILString(expr.quasis[0])}"`);
    for (let i = 0; i < expr.expressions.length; i++) {
      this.emit(expr.expressions[i]);
      this.w.emit(`callvirt instance string ${JSV}::ToStringJS()`);
      this.w.emit(`call string [System.Runtime]System.String::Concat(string, string)`);
      if (expr.quasis[i + 1]) {
        this.w.emit(`ldstr "${escapeILString(expr.quasis[i + 1])}"`);
        this.w.emit(`call string [System.Runtime]System.String::Concat(string, string)`);
      }
    }
    this.w.emit(`newobj instance void ${JSSTR}::.ctor(string)`);
  }
}
