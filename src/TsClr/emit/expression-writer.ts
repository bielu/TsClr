/**
 * Expression emission handler.
 * Extracted from emitter.ts — pure mechanical refactoring.
 */

import type { IRExpression, IRParam, IRFunctionDecl, IRStatement } from "../ir/nodes";
import { DYNAMIC } from "../ir/nodes";
import { ILWriter, escapeILString, sanitizeName } from "./il-writer";
import { JSV, JSOBJ, JSARR, JSSTR, JSRT, REALM, FUNC3, CLOSURE_ENV, INLINE_CACHE, SYS_MATH, SYS_STRING, JSBIGINT, JSFN, ASYNC_HELPERS, GENERATOR_HELPERS, MODULE_RESOLVER } from "./constants";
import { EmitState, type ExpressionHandler } from "./emit-state";

// Names that are always resolved from the global object (not module fields)
const GLOBAL_NAMES = new Set([
  "console", "Math", "globalThis", "undefined", "NaN", "Infinity",
  "isNaN", "isFinite", "parseInt", "parseFloat",
  "Object", "Array", "Function", "String", "Number", "Boolean",
  "Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError",
  "JSON", "Date", "RegExp", "Map", "Set", "WeakMap", "WeakSet",
  "Promise", "Symbol", "Proxy", "Reflect", "WeakRef",
]);

export class ExpressionWriter implements ExpressionHandler {
  constructor(private s: EmitState) {}

  /** Get or create a module-level static string field for a property name constant */
  private emitPropertyNameLoad(name: string): void {
    if (!this.s.propertyNameConstants.has(name)) {
      const sanitized = name.replace(/[^a-zA-Z0-9_]/g, '_');
      const field = `'$pn_${sanitized}_${this.s.propertyNameConstants.size}'`;
      this.s.propertyNameConstants.set(name, field);
    }
    const field = this.s.propertyNameConstants.get(name)!;
    this.s.w.emit(`ldsfld string ${this.s.currentModuleClass}::${field}`);
  }

  /**
   * Emit an expression. ALWAYS produces a JSValue on the stack.
   * Static-typed expressions are auto-boxed at the end.
   * This is the safe method to call from statement/call/assignment emitters.
   */
  emit(expr: IRExpression): void {
    this.emitRaw(expr);

    // Auto-box: convert native types to JSValue when needed.
    const producesFloat64 =
      (expr.kind === "Literal" && expr.strategy?.clrType === "float64" && expr.strategy?.mode === "static") ||
      (expr.kind === "BinaryOp" && expr.strategy?.clrType === "float64" && expr.strategy?.mode === "static") ||
      (expr.kind === "BinaryOp" && this.s.isEffectivelyFloat64((expr as any).left) && this.s.isEffectivelyFloat64((expr as any).right)
        && ["+", "-", "*", "/", "%", "**"].includes((expr as any).op)) ||
      (expr.kind === "Identifier" && this.s.staticNumberLocals.has((expr as any).name)) ||
      (expr.kind === "UpdateOp" && (expr as any).operand?.kind === "Identifier" && this.s.staticNumberLocals.has((expr as any).operand.name));

    const producesBool =
      (expr.kind === "BinaryOp" && expr.strategy?.clrType === "bool" && expr.strategy?.mode === "static")
      || (expr.kind === "BinaryOp"
        && ["<", ">", "<=", ">=", "===", "!==", "==", "!="].includes((expr as any).op)
        && this.s.isEffectivelyFloat64((expr as any).left)
        && this.s.isEffectivelyFloat64((expr as any).right));

    if (producesFloat64) {
      this.s.emitBoxDouble();
    } else if (producesBool) {
      this.s.emitBoxBool();
    }
  }

  /**
   * Emit an expression in its native type (float64/string/bool for static, JSValue for dynamic).
   * Used internally by the static path in emitBinaryOp and emitAs* helpers.
   */
  emitRaw(expr: IRExpression): void {
    switch (expr.kind) {
      case "Literal":
        this.emitLiteral(expr);
        break;
      case "Identifier":
        this.emitIdentifier(expr);
        break;
      case "BinaryOp":
        this.emitBinaryOp(expr);
        break;
      case "UnaryOp":
        this.emitUnaryOp(expr);
        break;
      case "UpdateOp":
        this.emitUpdateOp(expr);
        break;
      case "Call":
        this.emitCall(expr);
        break;
      case "New":
        this.emitNew(expr);
        break;
      case "PropertyAccess":
        this.emitPropertyAccess(expr);
        break;
      case "ElementAccess":
        this.emit(expr.object);
        this.emit(expr.index);
        this.s.w.emit(`call ${JSV} ${JSV}::GetPropJSV(${JSV}, ${JSV})`);
        break;
      case "Assignment":
        this.emitAssignment(expr);
        break;
      case "Conditional":
        this.emitConditional(expr);
        break;
      case "Logical":
        this.emitLogical(expr);
        break;
      case "ObjectLiteral":
        this.emitObjectLiteral(expr);
        break;
      case "ArrayLiteral":
        this.emitArrayLiteral(expr);
        break;
      case "Function":
        this.emitFunctionExpression(expr);
        break;
      case "TemplateLiteral":
        this.emitTemplateLiteral(expr);
        break;
      case "TypeOf":
        this.emit(expr.operand);
        this.s.w.emit(`call ${JSV} ${JSRT}::TypeOf(${JSV})`);
        break;
      case "InstanceOf":
        this.emit(expr.left);
        this.emit(expr.right);
        this.s.w.emit(`call bool ${JSRT}::InstanceOf(${JSV}, ${JSV})`);
        this.s.emitBoxBool();
        break;
      default:
        this.s.w.emit(`// TODO expression: ${(expr as any).kind}`);
        this.s.emitLoadUndefined();
    }
  }

  private emitLiteral(lit: { value: string | number | boolean | null | undefined; strategy?: any; __bigint?: boolean }): void {
    // BigInt literal
    if ((lit as any).__bigint && typeof lit.value === "string") {
      this.s.w.emit(`ldstr "${escapeILString(lit.value)}"`);
      this.s.w.emit(`call ${JSBIGINT} ${JSBIGINT}::From(string)`);
      this.s.w.emit(`call ${JSV} ${JSV}::FromBigInt(${JSBIGINT})`);
      return;
    }

    if (lit.value === undefined) {
      this.s.emitLoadUndefined();
    } else if (lit.value === null) {
      this.s.emitLoadNull();
    } else if (typeof lit.value === "boolean") {
      if (lit.strategy?.mode === "static") {
        this.s.w.emit(lit.value ? `ldc.i4.1` : `ldc.i4.0`);
      } else {
        if (lit.value) { this.s.emitLoadTrue(); } else { this.s.emitLoadFalse(); }
      }
    } else if (typeof lit.value === "number") {
      this.s.w.emit(`ldc.r8 ${lit.value}`);
      // Only box if dynamic path
      if (lit.strategy?.mode !== "static") {
        this.s.emitBoxDouble();
      }
    } else if (typeof lit.value === "string") {
      this.s.w.emit(`ldstr "${escapeILString(lit.value)}"`);
      // Only box if dynamic path
      if (lit.strategy?.mode !== "static") {
        this.s.emitBoxString();
      }
    }
  }

  private emitIdentifier(id: { name: string; binding: string; strategy?: any }): void {
    if (id.name === "this") {
      // Check if 'this' is captured from an outer scope (arrow functions)
      if (this.s.readsClosure.includes("this")) {
        this.emitClosureRead("this");
      } else if (this.s.locals.has("this")) {
        this.s.loadLocal("this");
      } else if (this.s.isInModuleInit) {
        // In module-level code, 'this' is globalThis (or undefined in strict mode)
        this.s.emitRealmCurrent();
        this.s.w.emit(`callvirt instance ${JSOBJ} ${REALM}::get_GlobalObject()`);
        this.s.emitWrapObject();
      } else {
        this.s.w.emit(`ldarg.0`); // thisArg
      }
      return;
    }

    // Check if this variable is captured from an outer scope (read from ClosureEnv.Current)
    if (this.s.readsClosure.includes(id.name)) {
      this.emitClosureRead(id.name);
      return;
    }

    // If this variable is shared with inner closures (capturedVars) AND is a local,
    // read from ClosureEnv to see mutations made by callbacks.
    // Only apply for function-scoped vars (not module vars, not import bindings,
    // and not function params — params are synced to env at start so local is fine for reads).
    if (this.s.capturedVars.has(id.name) && this.s.locals.has("$env")
        && this.s.locals.has(id.name) && !this.s.moduleVarNames.has(id.name)
        && !this.s.importBindings.has(id.name)
        && !this.s.functionDeclNames.has(id.name)
        && id.name !== "this" && id.name !== "arguments") {
      const slot = this.s.capturedVars.get(id.name)!;
      this.s.loadLocal("$env");
      this.s.w.emit(`ldc.i4 ${slot}`);
      this.s.w.emit(`callvirt instance ${JSV} ${CLOSURE_ENV}::Get(int32)`);
      return;
    }

    // Check for local variable
    if (this.s.locals.has(id.name)) {
      this.s.loadLocal(id.name);
      return;
    }

    // Check for imported binding (cross-module)
    if (this.s.importBindings.has(id.name)) {
      const binding = this.s.importBindings.get(id.name)!;
      if (binding.isNative) {
        // Native module — resolve at runtime via ModuleResolver
        if (binding.exportName === "*") {
          // import * as fs from 'fs' — resolve entire module namespace
          this.s.w.emit(`call class ${MODULE_RESOLVER} ${MODULE_RESOLVER}::get_Current()`);
          this.s.w.emit(`ldstr "${escapeILString(binding.source ?? id.name)}"`);
          this.s.w.emit(`ldstr ""`);
          this.s.w.emit(`callvirt instance ${JSV} ${MODULE_RESOLVER}::Resolve(string, string)`);
        } else {
          // import { readFileSync } from 'fs' — resolve specific export
          this.s.w.emit(`call class ${MODULE_RESOLVER} ${MODULE_RESOLVER}::get_Current()`);
          this.s.w.emit(`ldstr "${escapeILString(binding.source ?? id.name)}"`);
          this.s.w.emit(`ldstr "${escapeILString(binding.exportName)}"`);
          this.s.w.emit(`ldstr ""`);
          this.s.w.emit(`callvirt instance ${JSV} ${MODULE_RESOLVER}::ResolveExport(string, string, string)`);
        }
        return;
      }
      this.s.w.emit(`call ${JSV} ${binding.moduleClass}::${sanitizeName("$GetExport$" + binding.exportName)}()`);
      return;
    }

    // Check for module-level variable (static field)
    if (this.s.moduleVarNames.has(id.name)) {
      this.s.w.emit(`ldsfld ${JSV} ${this.s.currentModuleClass}::${sanitizeName(id.name)}`);
      return;
    }

    // Resolve from global object
    this.s.emitRealmCurrent();
    this.s.w.emit(`callvirt instance ${JSOBJ} ${REALM}::get_GlobalObject()`);
    this.s.emitWrapObject();
    this.emitPropertyNameLoad(id.name);
    this.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);
  }

  /** Read a captured variable from ClosureEnv.Current */
  emitClosureRead(name: string): void {
    if (this.s.locals.has("$env_cache")) {
      this.s.loadLocal("$env_cache");
    } else {
      this.s.w.emit(`call ${CLOSURE_ENV} ${CLOSURE_ENV}::get_Current()`);
    }
    const slot = this.s.closureSlotMap.get(name);
    if (slot !== undefined) {
      this.s.w.emit(`ldc.i4 ${slot}`);
      this.s.w.emit(`callvirt instance ${JSV} ${CLOSURE_ENV}::Get(int32)`);
    } else {
      this.s.w.emit(`pop`);
      this.s.emitLoadUndefined();
    }
  }

  /** Write to a captured variable in ClosureEnv.Current */
  emitClosureWrite(name: string): void {
    const slot = this.s.closureSlotMap.get(name);
    if (slot !== undefined) {
      const tmp = "$cw_tmp_" + this.s.w.newLabel("");
      if (!this.s.locals.has(tmp)) this.s.addLocal(tmp, JSV);
      this.s.storeLocal(tmp);
      if (this.s.locals.has("$env_cache")) {
        this.s.loadLocal("$env_cache");
      } else {
        this.s.w.emit(`call ${CLOSURE_ENV} ${CLOSURE_ENV}::get_Current()`);
      }
      this.s.w.emit(`ldc.i4 ${slot}`);
      this.s.loadLocal(tmp);
      this.s.w.emit(`callvirt instance void ${CLOSURE_ENV}::Set(int32, ${JSV})`);
    }
  }

  private emitBinaryOp(expr: { op: string; left: IRExpression; right: IRExpression; strategy: any }): void {
    // In $fast variant, force static numeric path for arithmetic ops
    const isStaticNum = this.s.currentFastVariant
      || (this.s.isEffectivelyFloat64(expr.left) && this.s.isEffectivelyFloat64(expr.right));
    const ls = expr.left.strategy;
    const rs = expr.right.strategy;
    const isStaticStr = ls?.mode === "static" && ls.clrType === "string"
                     && rs?.mode === "static" && rs.clrType === "string";

    // === Static number path: raw CIL arithmetic ===
    if (isStaticNum) {
      const staticArith: Record<string, string> = {
        "+": "add", "-": "sub", "*": "mul", "/": "div", "%": "rem",
      };
      const staticCmp: Record<string, string> = {
        "<": "clt", ">": "cgt",
      };

      if (staticArith[expr.op]) {
        this.emitAsFloat64(expr.left);
        this.emitAsFloat64(expr.right);
        this.s.w.emit(staticArith[expr.op]);
        return;
      }
      if (expr.op === "**") {
        this.emitAsFloat64(expr.left);
        this.emitAsFloat64(expr.right);
        this.s.w.emit(`call float64 ${SYS_MATH}::Pow(float64, float64)`);
        return;
      }
      if (staticCmp[expr.op]) {
        this.emitAsFloat64(expr.left);
        this.emitAsFloat64(expr.right);
        this.s.w.emit(staticCmp[expr.op]);
        return;
      }
      if (expr.op === "<=") {
        this.emitAsFloat64(expr.left);
        this.emitAsFloat64(expr.right);
        this.s.w.emit(`cgt`);
        this.s.w.emit(`ldc.i4.0`);
        this.s.w.emit(`ceq`);
        return;
      }
      if (expr.op === ">=") {
        this.emitAsFloat64(expr.left);
        this.emitAsFloat64(expr.right);
        this.s.w.emit(`clt`);
        this.s.w.emit(`ldc.i4.0`);
        this.s.w.emit(`ceq`);
        return;
      }
      if (expr.op === "===" || expr.op === "==") {
        this.emitAsFloat64(expr.left);
        this.emitAsFloat64(expr.right);
        this.s.w.emit(`ceq`);
        return;
      }
      if (expr.op === "!==" || expr.op === "!=") {
        this.emitAsFloat64(expr.left);
        this.emitAsFloat64(expr.right);
        this.s.w.emit(`ceq`);
        this.s.w.emit(`ldc.i4.0`);
        this.s.w.emit(`ceq`);
        return;
      }
    }

    // === Static string concat ===
    if (isStaticStr && expr.op === "+") {
      this.emitAsString(expr.left);
      this.emitAsString(expr.right);
      this.s.w.emit(`call string ${SYS_STRING}::Concat(string, string)`);
      return;
    }

    // === Numeric fast path: both operands known numeric — skip ToPrimitive/BigInt ===
    if (this.s.isKnownNumeric(expr.left) && this.s.isKnownNumeric(expr.right)) {
      const numericOps: Record<string, string> = {
        "+": "AddNumeric", "-": "SubtractNumeric", "*": "MultiplyNumeric",
        "/": "DivideNumeric", "%": "RemainderNumeric",
      };
      if (numericOps[expr.op]) {
        this.emitAsJSValue(expr.left);
        this.emitAsJSValue(expr.right);
        this.s.w.emit(`call ${JSV} ${JSRT}::${numericOps[expr.op]}(${JSV}, ${JSV})`);
        return;
      }
    }

    // === Dynamic path: call JSRuntime operations ===
    this.emitAsJSValue(expr.left);
    this.emitAsJSValue(expr.right);

    const runtimeOps: Record<string, string> = {
      "+": "Add", "-": "Subtract", "*": "Multiply", "/": "Divide",
      "%": "Remainder", "**": "Exponentiate",
      "<": "LessThan", ">": "GreaterThan",
      "<=": "LessThanOrEqual", ">=": "GreaterThanOrEqual",
      "&": "BitwiseAnd", "|": "BitwiseOr", "^": "BitwiseXor",
      "<<": "LeftShift", ">>": "SignedRightShift", ">>>": "UnsignedRightShift",
    };

    if (runtimeOps[expr.op]) {
      this.s.w.emit(`call ${JSV} ${JSRT}::${runtimeOps[expr.op]}(${JSV}, ${JSV})`);
    } else if (expr.op === "===") {
      this.s.w.emit(`call bool ${JSRT}::StrictEquals(${JSV}, ${JSV})`);
      this.s.emitBoxBool();
    } else if (expr.op === "!==") {
      this.s.w.emit(`call bool ${JSRT}::StrictEquals(${JSV}, ${JSV})`);
      this.s.w.emit(`ldc.i4.0`);
      this.s.w.emit(`ceq`);
      this.s.emitBoxBool();
    } else if (expr.op === "==") {
      this.s.w.emit(`call bool ${JSRT}::AbstractEquals(${JSV}, ${JSV})`);
      this.s.emitBoxBool();
    } else if (expr.op === "!=") {
      this.s.w.emit(`call bool ${JSRT}::AbstractEquals(${JSV}, ${JSV})`);
      this.s.w.emit(`ldc.i4.0`);
      this.s.w.emit(`ceq`);
      this.s.emitBoxBool();
    } else if (expr.op === ",") {
      const tmpR = "$comma_r_" + this.s.w.newLabel("");
      if (!this.s.locals.has(tmpR)) this.s.addLocal(tmpR, JSV);
      this.s.storeLocal(tmpR); // store right
      this.s.w.emit(`pop`);        // discard left
      this.s.loadLocal(tmpR);  // push right back
    } else if (expr.op === "in") {
      const tmpKey = "$in_key_" + this.s.w.newLabel("");
      const tmpObj = "$in_obj_" + this.s.w.newLabel("");
      if (!this.s.locals.has(tmpKey)) this.s.addLocal(tmpKey, JSV);
      if (!this.s.locals.has(tmpObj)) this.s.addLocal(tmpObj, JSV);
      this.s.storeLocal(tmpObj);
      this.s.storeLocal(tmpKey);
      this.s.loadLocal(tmpObj);
      this.s.loadLocal(tmpKey);
      this.s.w.emit(`call bool ${JSV}::HasPropJSV(${JSV}, ${JSV})`);
      this.s.emitBoxBool();
    }
  }

  private emitUnaryOp(expr: { op: string; operand: IRExpression }): void {
    if (expr.op === "delete") {
      if (expr.operand.kind === "PropertyAccess") {
        this.emit(expr.operand.object);
        this.emitPropertyNameLoad(expr.operand.property);
        this.s.emitBoxString();
        this.s.w.emit(`call bool ${JSV}::DeleteProp(${JSV}, ${JSV})`);
        this.s.emitBoxBool();
      } else if (expr.operand.kind === "ElementAccess") {
        this.emit(expr.operand.object);
        this.emit(expr.operand.index);
        this.s.w.emit(`call bool ${JSV}::DeleteProp(${JSV}, ${JSV})`);
        this.s.emitBoxBool();
      } else {
        this.s.emitLoadTrue();
      }
      return;
    }

    this.emit(expr.operand);
    switch (expr.op) {
      case "-": this.s.w.emit(`call ${JSV} ${JSRT}::UnaryMinus(${JSV})`); break;
      case "+": this.s.w.emit(`call ${JSV} ${JSRT}::UnaryPlus(${JSV})`); break;
      case "!": this.s.w.emit(`call ${JSV} ${JSRT}::LogicalNot(${JSV})`); break;
      case "~": this.s.w.emit(`call ${JSV} ${JSRT}::BitwiseNot(${JSV})`); break;
      case "void":
        this.s.w.emit(`pop`);
        this.s.emitLoadUndefined();
        break;
    }
  }

  private emitUpdateOp(expr: { op: "++" | "--"; prefix: boolean; operand: IRExpression }): void {
    if (expr.operand.kind === "PropertyAccess") {
      this.emitUpdateOpPropertyAccess(expr as any);
      return;
    }
    if (expr.operand.kind !== "Identifier") return;

    const isStatic = this.s.staticNumberLocals.has(expr.operand.name);

    if (isStatic) {
      if (expr.prefix) {
        this.s.loadLocal(expr.operand.name);
        this.s.w.emit(`ldc.r8 ${expr.op === "++" ? "1" : "-1"}`);
        this.s.w.emit(`add`);
        this.s.w.emit(`dup`);
        this.s.storeLocal(expr.operand.name);
      } else {
        this.s.loadLocal(expr.operand.name);
        this.s.w.emit(`dup`);
        this.s.w.emit(`ldc.r8 ${expr.op === "++" ? "1" : "-1"}`);
        this.s.w.emit(`add`);
        this.s.storeLocal(expr.operand.name);
      }
    } else {
      if (expr.prefix) {
        this.emit(expr.operand);
        this.s.emitUnboxDouble();
        this.s.w.emit(`ldc.r8 ${expr.op === "++" ? "1" : "-1"}`);
        this.s.w.emit(`add`);
        this.s.emitBoxDouble();
        this.s.w.emit(`dup`);
        this.emitStoreTarget(expr.operand);
      } else {
        this.emit(expr.operand);
        this.s.w.emit(`dup`);
        this.s.emitUnboxDouble();
        this.s.w.emit(`ldc.r8 ${expr.op === "++" ? "1" : "-1"}`);
        this.s.w.emit(`add`);
        this.s.emitBoxDouble();
        this.emitStoreTarget(expr.operand);
      }
    }
  }

  private emitUpdateOpPropertyAccess(expr: { op: "++" | "--"; prefix: boolean; operand: { kind: "PropertyAccess"; object: IRExpression; property: string } }): void {
    // For prefix (e.g. ++this.#count): load value, ToNumber, add 1, dup, store back
    // For postfix (e.g. this.#count++): load value, ToNumber, dup (old), add 1, store back, (old on stack)
    const delta = expr.op === "++" ? "1" : "-1";

    if (expr.prefix) {
      // Load current value
      this.emit(expr.operand.object);
      this.emitPropertyNameLoad(expr.operand.property);
      this.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);
      // Compute new value
      this.s.emitUnboxDouble();
      this.s.w.emit(`ldc.r8 ${delta}`);
      this.s.w.emit(`add`);
      this.s.emitBoxDouble();
      // Dup for return value, then store back
      this.s.w.emit(`dup`);
      this.emitStoreTarget(expr.operand as any);
    } else {
      // Load current value and ToNumber
      this.emit(expr.operand.object);
      this.emitPropertyNameLoad(expr.operand.property);
      this.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);
      this.s.emitUnboxDouble();
      // Dup old numeric value
      this.s.w.emit(`dup`);
      // Compute new value
      this.s.w.emit(`ldc.r8 ${delta}`);
      this.s.w.emit(`add`);
      this.s.emitBoxDouble();
      // Store new value back
      this.emitStoreTarget(expr.operand as any);
      // Old numeric value is on stack, box it
      this.s.emitBoxDouble();
    }
  }

  private emitCall(call: { callee: IRExpression; thisArg: IRExpression | null; args: IRExpression[] }): void {
    // Runtime helper dispatch — map of $runtime_xxx names to emitters
    const runtimeHelpers: Record<string, () => void> = {
      "$runtime_keys": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${JSRT}::GetOwnKeys(${JSV})`);
      },
      "$runtime_awaitSync": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${ASYNC_HELPERS}::AwaitSync(${JSV})`);
      },
      "$runtime_createIterator": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${GENERATOR_HELPERS}::CreateIterator(${JSV})`);
      },
      "$runtime_createLazyIterator": () => {
        this.emit(call.args[0]); // body function
        this.emit(call.args[1]); // thisArg
        this.emit(call.args[2]); // arguments
        this.s.w.emit(`call ${JSV} ${GENERATOR_HELPERS}::CreateLazyIterator(${JSV}, ${JSV}, ${JSV})`);
      },
      "$runtime_createYieldCollector": () => {
        this.s.emitCreateArray();
        this.s.emitWrapObject();
      },
      "$runtime_getYieldFn": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${GENERATOR_HELPERS}::CreateYieldFunction(${JSV})`);
      },
      "$runtime_yieldDelegate": () => {
        this.emit(call.args[0]); // $yield function
        this.emit(call.args[1]); // iterable
        this.s.w.emit(`call ${JSV} ${GENERATOR_HELPERS}::YieldDelegate(${JSV}, ${JSV})`);
      },
      "$runtime_objectRest": () => {
        this.emit(call.args[0]);
        this.emit(call.args[1]);
        this.s.w.emit(`call ${JSV} ${JSRT}::ObjectRest(${JSV}, ${JSV})`);
      },
      "$runtime_copyProperties": () => {
        // CopyProperties(target, source) — copies parent fields to child object
        // target is "this" (a JSValue), source is the super call result (a JSValue)
        this.emit(call.args[0]); // this (JSValue)
        this.emit(call.args[1]); // superResult (JSValue)
        this.s.w.emit(`call void ${JSRT}::CopyPropertiesFromJSValue(${JSV}, ${JSV})`);
        this.s.emitLoadUndefined(); // runtime helpers must push a value
      },
    };

    if (call.callee.kind === "Identifier" && runtimeHelpers[call.callee.name]) {
      runtimeHelpers[call.callee.name]();
      return;
    }

    // Special: super(args) in a class constructor
    if (call.callee.kind === "Identifier" && call.callee.name === "super" && this.s.currentSuperClassName) {
      this.s.loadLocal("$obj");
      if (GLOBAL_NAMES.has(this.s.currentSuperClassName)) {
        // Builtin superclass — resolve from global object and call ConstructFunc
        this.s.emitRealmCurrent();
        this.s.w.emit(`callvirt instance ${JSOBJ} ${REALM}::get_GlobalObject()`);
        this.s.emitWrapObject();
        this.s.w.emit(`ldstr "${escapeILString(this.s.currentSuperClassName)}"`);
        this.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);
        this.emitJSValueArray(call.args);
        this.s.emitLoadUndefined();
        this.s.w.emit(`call ${JSV} ${JSV}::ConstructFunc(${JSV}, ${JSV}[], ${JSV})`);
      } else {
        this.s.emitLoadUndefined();
        // Handle super(...args) — if single spread arg of the raw args param, forward directly
        if (call.args.length === 1 && call.args[0].kind === "Spread"
            && call.args[0].argument.kind === "Identifier" && call.args[0].argument.name === "$passthrough_args") {
          // Forward raw args array from the constructor
          this.s.w.emit(`ldarg.1`); // args parameter
        } else {
          this.emitJSValueArray(call.args);
        }
        this.s.w.emit(`call ${JSV} ${this.s.currentModuleClass}::${sanitizeName("$new_" + this.s.currentSuperClassName)}(${JSV}, ${JSV}[])`);
      }
      this.s.w.emit(`call void ${JSRT}::CopyProperties(${JSOBJ}, ${JSV})`);
      this.s.loadLocal("$obj");
      this.s.emitWrapObject();
      return;
    }

    // === Fast-path recursive call optimization ===
    if (call.callee.kind === "Identifier" && !call.thisArg
        && this.s.currentFunctionName === call.callee.name
        && this.s.currentFastVariant
        && !call.args.some(a => a.kind === "Spread")) {
      for (const arg of call.args) {
        this.emitAsFloat64(arg);
      }
      const paramTypes = call.args.map(() => "float64").join(", ");
      this.s.w.emit(`call float64 ${this.s.currentModuleClass}::${sanitizeName(call.callee.name + "$fast")}(${paramTypes})`);
      return;
    }

    // === Devirtualized direct call for known module-level function declarations ===
    if (call.callee.kind === "Identifier" && !call.thisArg
        && this.s.functionDeclNames.has(call.callee.name)
        && this.s.moduleVarNames.has(call.callee.name)
        && !GLOBAL_NAMES.has(call.callee.name)
        && !this.s.importBindings.has(call.callee.name)
        && !call.args.some(a => a.kind === "Spread")) {
      if (call.args.length <= 6) {
        // Buffered arg path — avoid JSValue[] allocation
        this.s.w.emit(`ldsfld ${JSV} ${this.s.currentModuleClass}::${sanitizeName(call.callee.name)}`);
        this.s.emitLoadUndefined();
        for (const arg of call.args) {
          this.emit(arg);
        }
        this.emitCallFuncN(call.args.length);
      } else {
        // Direct static call with array for 7+ args
        this.s.emitLoadUndefined();
        this.emitJSValueArray(call.args);
        this.s.w.emit(`call ${JSV} ${this.s.currentModuleClass}::${sanitizeName(call.callee.name)}(${JSV}, ${JSV}[])`);
      }
      return;
    }

    // Push thisArg and callee
    if (call.callee.kind === "PropertyAccess") {
      // Method call: obj.method(args) — obj is the thisArg
      if (call.thisArg) {
        this.emit(call.thisArg);
      } else {
        // For method calls, use the object as this
        this.emit(call.callee.object);
      }
      // Re-emit object to get the method from it
      this.emit(call.callee.object);
      this.emitPropertyNameLoad(call.callee.property);
      this.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);
    } else {
      // Regular call: func(args) — no receiver
      if (call.thisArg) {
        this.emit(call.thisArg);
      } else {
        this.s.emitLoadUndefined();
      }
      this.emit(call.callee);
    }

    // Build args and invoke
    const hasSpread = call.args.some(a => a.kind === "Spread");

    // Arity-specific fast path: 0-6 args without spread
    if (!hasSpread && call.args.length <= 6) {
      // Stack currently: [thisArg, func]
      // We need: [func, thisArg, arg0, arg1, ...] for static call
      const tmpFunc = "$call_func_" + this.s.w.newLabel("");
      const tmpThis = "$call_this_" + this.s.w.newLabel("");
      if (!this.s.locals.has(tmpFunc)) this.s.addLocal(tmpFunc, JSV);
      if (!this.s.locals.has(tmpThis)) this.s.addLocal(tmpThis, JSV);

      this.s.storeLocal(tmpFunc);
      this.s.storeLocal(tmpThis);

      this.s.loadLocal(tmpFunc);
      this.s.loadLocal(tmpThis);
      for (const arg of call.args) {
        this.emit(arg);
      }

      this.emitCallFuncN(call.args.length);
      return;
    }

    if (hasSpread) {
      this.s.emitCreateArray();
      for (const arg of call.args) {
        this.s.w.emit(`dup`);
        if (arg.kind === "Spread") {
          this.emit(arg.argument);
          this.s.w.emit(`call void ${JSRT}::SpreadIntoArray(${JSARR}, ${JSV})`);
        } else {
          this.emit(arg);
          this.s.emitArrayPush();
        }
      }
      this.s.w.emit(`call ${JSV}[] ${JSRT}::ArrayToArgs(${JSARR})`);
    } else {
      this.emitJSValueArray(call.args);
    }

    // Stack: [thisArg, func, argsArray]
    const tmpArgs = "$call_args_" + this.s.w.newLabel("");
    const tmpFunc = "$call_func_" + this.s.w.newLabel("");
    const tmpThis = "$call_this_" + this.s.w.newLabel("");

    if (!this.s.locals.has(tmpArgs)) this.s.addLocal(tmpArgs, `${JSV}[]`);
    if (!this.s.locals.has(tmpFunc)) this.s.addLocal(tmpFunc, JSV);
    if (!this.s.locals.has(tmpThis)) this.s.addLocal(tmpThis, JSV);

    this.s.storeLocal(tmpArgs);
    this.s.storeLocal(tmpFunc);
    this.s.storeLocal(tmpThis);

    this.s.loadLocal(tmpFunc);
    this.s.loadLocal(tmpThis);
    this.s.loadLocal(tmpArgs);
    this.s.w.emit(`call ${JSV} ${JSV}::CallFunc(${JSV}, ${JSV}, ${JSV}[])`);
  }

  private emitNew(expr: { callee: IRExpression; args: IRExpression[] }): void {
    // Special: $runtime_regex
    if (expr.callee.kind === "Identifier" && expr.callee.name === "$runtime_regex") {
      this.emit(expr.args[0]);
      this.s.w.emit(`call string ${JSV}::ToStr(${JSV})`);
      if (expr.args.length > 1) {
        this.emit(expr.args[1]);
        this.s.w.emit(`call string ${JSV}::ToStr(${JSV})`);
      } else {
        this.s.w.emit(`ldstr ""`);
      }
      this.s.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.CilBinding.JSRegExp::.ctor(string, string)`);
      this.s.emitWrapObject();
      return;
    }

    this.emit(expr.callee);

    this.emitJSValueArray(expr.args);

    this.s.emitLoadUndefined();
    this.s.w.emit(`call ${JSV} ${JSV}::ConstructFunc(${JSV}, ${JSV}[], ${JSV})`);
  }

  private emitPropertyAccess(expr: { object: IRExpression; property: string }): void {
    this.emit(expr.object);
    this.emitPropertyNameLoad(expr.property);

    // Use inline-cached property access for hot paths
    const cacheField = `'$ic_${this.s.inlineCacheCounter++}'`;
    this.s.inlineCacheFields.push(cacheField);
    this.s.w.emit(`ldsfld ${INLINE_CACHE} ${this.s.currentModuleClass}::${cacheField}`);
    this.s.w.emit(`call ${JSV} ${JSV}::GetPropCached(${JSV}, string, ${INLINE_CACHE})`);
  }

  private emitAssignment(expr: { op: string; target: IRExpression; value: IRExpression }): void {
    if (expr.op === "=") {
      this.emit(expr.value);
      this.s.w.emit(`dup`);
      this.emitStoreTarget(expr.target);
    } else {
      const binaryOp = expr.op.slice(0, -1);
      this.emit(expr.target);
      this.emit(expr.value);
      const runtimeOps: Record<string, string> = {
        "+": "Add", "-": "Subtract", "*": "Multiply", "/": "Divide", "%": "Remainder",
      };
      this.s.w.emit(`call ${JSV} ${JSRT}::${runtimeOps[binaryOp]}(${JSV}, ${JSV})`);
      this.s.w.emit(`dup`);
      this.emitStoreTarget(expr.target);
    }
  }

  emitStoreTarget(target: IRExpression): void {
    if (target.kind === "Identifier") {
      if (this.s.readsClosure.includes(target.name)) {
        this.emitClosureWrite(target.name);
        return;
      }
      if (this.s.locals.has(target.name)) {
        if (this.s.staticNumberLocals.has(target.name)) {
          this.s.emitUnboxDouble();
        }
        this.s.storeLocal(target.name);
        if (this.s.capturedVars.has(target.name) && this.s.locals.has("$env")) {
          this.s.loadLocal("$env");
          this.s.w.emit(`ldc.i4 ${this.s.capturedVars.get(target.name)}`);
          this.s.loadLocal(target.name);
          this.s.w.emit(`callvirt instance void ${CLOSURE_ENV}::Set(int32, ${JSV})`);
        }
      } else if (this.s.moduleVarNames.has(target.name)) {
        this.s.w.emit(`stsfld ${JSV} ${this.s.currentModuleClass}::${sanitizeName(target.name)}`);
      } else {
        // Fallback: write to global scope (variable not captured or declared locally)
        const tmp = "$gstore_" + this.s.w.newLabel("");
        if (!this.s.locals.has(tmp)) this.s.addLocal(tmp, JSV);
        this.s.storeLocal(tmp);
        this.s.w.emit(`call class [TsClr.Runtime]TsClr.Runtime.Environment.Realm [TsClr.Runtime]TsClr.Runtime.Environment.Realm::get_Current()`);
        this.s.w.emit(`callvirt instance class [TsClr.Runtime]TsClr.Runtime.CilBinding.JSObject [TsClr.Runtime]TsClr.Runtime.Environment.Realm::get_GlobalObject()`);
        this.s.w.emit(`call ${JSV} ${JSV}::FromObject(class [TsClr.Runtime]TsClr.Runtime.CilBinding.JSObject)`);
        this.s.w.emit(`ldstr "${escapeILString(target.name)}"`);
        this.s.loadLocal(tmp);
        this.s.w.emit(`call bool ${JSV}::SetProp(${JSV}, string, ${JSV})`);
        this.s.w.emit(`pop`);
      }
    } else if (target.kind === "PropertyAccess") {
      const tmp = "$store_tmp_" + this.s.w.newLabel("");
      if (!this.s.locals.has(tmp)) this.s.addLocal(tmp, JSV);
      this.s.storeLocal(tmp);
      this.emit(target.object);
      this.emitPropertyNameLoad(target.property);
      this.s.loadLocal(tmp);
      this.s.emitSetPropAndPop();
    } else if (target.kind === "ElementAccess") {
      const tmp = "$store_tmp_" + this.s.w.newLabel("");
      if (!this.s.locals.has(tmp)) this.s.addLocal(tmp, JSV);
      this.s.storeLocal(tmp);
      this.emit(target.object);
      if (this.s.isKnownNumeric(target.index)) {
        this.emitAsFloat64(target.index);
        this.s.w.emit(`conv.i4`);
        this.s.loadLocal(tmp);
        this.s.w.emit(`call void ${JSV}::SetElement(${JSV}, int32, ${JSV})`);
      } else {
        this.emit(target.index);
        this.s.loadLocal(tmp);
        this.s.emitSetPropJSVAndPop();
      }
    }
  }

  private emitConditional(expr: { condition: IRExpression; consequent: IRExpression; alternate: IRExpression }): void {
    const altLabel = this.s.w.newLabel("COND_ALT");
    const endLabel = this.s.w.newLabel("COND_END");

    this.emit(expr.condition);
    this.s.emitToBoolean();
    this.s.w.emit(`brfalse ${altLabel}`);
    this.emit(expr.consequent);
    this.s.w.emit(`br ${endLabel}`);
    this.s.w.emit(`${altLabel}:`);
    this.emit(expr.alternate);
    this.s.w.emit(`${endLabel}:`);
  }

  private emitLogical(expr: { op: "&&" | "||" | "??"; left: IRExpression; right: IRExpression }): void {
    const shortCircuit = this.s.w.newLabel("SHORT");

    this.emit(expr.left);
    this.s.w.emit(`dup`);

    if (expr.op === "&&") {
      this.s.emitToBoolean();
      this.s.w.emit(`brfalse ${shortCircuit}`);
    } else if (expr.op === "||") {
      this.s.emitToBoolean();
      this.s.w.emit(`brtrue ${shortCircuit}`);
    } else { // ??
      this.s.w.emit(`call bool ${JSV}::get_IsNullOrUndefined(${JSV})`);
      this.s.w.emit(`brfalse ${shortCircuit}`);
    }

    this.s.w.emit(`pop`);
    this.emit(expr.right);
    this.s.w.emit(`${shortCircuit}:`);
  }

  private emitObjectLiteral(expr: { properties: Array<{ key: string | IRExpression; value: IRExpression; isComputed: boolean; isSpread: boolean }> }): void {
    // Count non-spread, non-accessor properties for capacity hint
    const propCount = expr.properties.filter(p => !p.isSpread && typeof p.key === "string"
        && !((p.key as string).startsWith("$getter$") || (p.key as string).startsWith("$setter$"))).length;

    if (propCount > 0) {
      this.s.emitCreateObject(propCount);
    } else {
      this.s.emitCreateObject();
    }

    // Collect getters/setters by property name so we can pair them
    const accessors = new Map<string, { getter?: any; setter?: any }>();
    const normalProps: typeof expr.properties = [];

    for (const prop of expr.properties) {
      if (typeof prop.key === "string" && prop.key.startsWith("$getter$")) {
        const name = prop.key.slice(8);
        if (!accessors.has(name)) accessors.set(name, {});
        accessors.get(name)!.getter = prop.value;
      } else if (typeof prop.key === "string" && prop.key.startsWith("$setter$")) {
        const name = prop.key.slice(8);
        if (!accessors.has(name)) accessors.set(name, {});
        accessors.get(name)!.setter = prop.value;
      } else {
        normalProps.push(prop);
      }
    }

    for (const prop of normalProps) {
      if (prop.isSpread) {
        this.s.w.emit(`dup`);
        this.emit(prop.value);
        this.s.w.emit(`call void ${JSRT}::CopyProperties(${JSOBJ}, ${JSV})`);
        continue;
      }
      // For complex property values (calls, nested objects), emit to a temp
      // local first to avoid deep stack nesting that causes InvalidProgramException.
      const needsTemp = prop.value.kind === "Call" || prop.value.kind === "New"
        || prop.value.kind === "ObjectLiteral" || prop.value.kind === "ArrayLiteral";
      if (needsTemp) {
        const tmpVal = "$objprop_" + this.s.w.newLabel("");
        if (!this.s.locals.has(tmpVal)) this.s.addLocal(tmpVal, JSV);
        this.emit(prop.value);
        this.s.storeLocal(tmpVal);
        this.s.w.emit(`dup`);
        this.s.emitWrapObject();
        if (typeof prop.key === "string") {
          this.emitPropertyNameLoad(prop.key);
          this.s.loadLocal(tmpVal);
          this.s.emitSetPropAndPop();
        } else {
          this.emit(prop.key);
          this.s.loadLocal(tmpVal);
          this.s.emitSetPropJSVAndPop();
        }
      } else {
        this.s.w.emit(`dup`);
        this.s.emitWrapObject();
        if (typeof prop.key === "string") {
          this.emitPropertyNameLoad(prop.key);
          this.emit(prop.value);
          this.s.emitSetPropAndPop();
        } else {
          this.emit(prop.key);
          this.emit(prop.value);
          this.s.emitSetPropJSVAndPop();
        }
      }
    }

    // Emit accessor properties via DefineAccessor runtime call
    for (const [name, acc] of accessors) {
      this.s.w.emit(`dup`);
      this.s.emitWrapObject();
      this.s.w.emit(`ldstr "${escapeILString(name)}"`);
      if (acc.getter) {
        this.emit(acc.getter);
      } else {
        this.s.emitLoadUndefined();
      }
      if (acc.setter) {
        this.emit(acc.setter);
      } else {
        this.s.emitLoadUndefined();
      }
      this.s.w.emit(`call void ${JSRT}::DefineAccessor(${JSV}, string, ${JSV}, ${JSV})`);
    }

    // Wrap the final JSObject to JSValue
    this.s.emitWrapObject();
  }

  private emitArrayLiteral(expr: { elements: (IRExpression | null)[] }): void {
    const hasSpread = expr.elements.some(e => e && e.kind === "Spread");

    if (!hasSpread) {
      // Optimized path: build a JSValue[] then call Realm.CreateArray(JSValue[])
      const arrTmp = "$arr_" + this.s.w.newLabel("");
      this.s.addLocal(arrTmp, `${JSV}[]`);

      this.s.w.emit(`ldc.i4 ${expr.elements.length}`);
      this.s.emitNewJSValueArray();
      this.s.storeLocal(arrTmp);

      for (let i = 0; i < expr.elements.length; i++) {
        this.s.loadLocal(arrTmp);
        this.s.w.emit(`ldc.i4 ${i}`);
        if (expr.elements[i]) {
          this.emit(expr.elements[i]!);
        } else {
          this.s.emitLoadUndefined();
        }
        this.s.w.emit(`stelem ${JSV}`);
      }

      this.s.emitRealmCurrent();
      this.s.loadLocal(arrTmp);
      this.s.emitCreateArrayFromElements();
      this.s.emitWrapObject();
      return;
    }

    // Fallback path for arrays with spread elements
    this.s.emitCreateArray();

    for (const elem of expr.elements) {
      this.s.w.emit(`dup`);
      if (elem && elem.kind === "Spread") {
        this.emit(elem.argument);
        this.s.w.emit(`call void ${JSRT}::SpreadIntoArray(${JSARR}, ${JSV})`);
      } else if (elem) {
        this.emit(elem);
        this.s.emitArrayPush();
      } else {
        this.s.emitLoadUndefined();
        this.s.emitArrayPush();
      }
    }

    // Wrap the final JSArray to JSValue
    this.s.emitWrapObject();
  }

  private emitFunctionExpression(expr: { name: string | null; params: IRParam[]; body: IRStatement[]; isArrow: boolean; closureCaptures: string[] }): void {
    const lambdaName = `$lambda_${expr.name ?? ""}_${this.s.functionCounter++}`;

    // Build closure slot map for this lambda
    let lambdaSlotMap: Map<string, number> | undefined;
    if (expr.closureCaptures && expr.closureCaptures.length > 0) {
      lambdaSlotMap = new Map();
      for (const name of expr.closureCaptures) {
        if (this.s.capturedVars.has(name)) {
          lambdaSlotMap.set(name, this.s.capturedVars.get(name)!);
        }
      }
    }

    this.s.pendingFunctions.push({
      name: lambdaName,
      decl: {
        kind: "FunctionDecl",
        name: lambdaName,
        params: expr.params,
        body: expr.body,
        isArrow: expr.isArrow,
        isGenerator: false, isAsync: false,
        closureCaptures: expr.closureCaptures || [],
        strategy: DYNAMIC,
      },
      closureSlotMap: lambdaSlotMap,
    });

    const hasClosure = expr.closureCaptures && expr.closureCaptures.length > 0 && this.s.capturedVars.size > 0;

    this.s.w.emit(`ldnull`);
    this.s.w.emit(`ldftn ${JSV} ${this.s.currentModuleClass}::${sanitizeName(lambdaName)}(${JSV}, ${JSV}[])`);
    this.s.w.emit(`newobj instance void ${FUNC3}::.ctor(object, native int)`);
    this.s.w.emit(`ldstr "${escapeILString(expr.name ?? "")}"`);
    this.s.w.emit(`ldc.i4 ${expr.params.length}`);
    this.s.emitNewJSFunctionFromStack();

    if (hasClosure) {
      this.s.w.emit(`dup`);
      this.s.loadLocal("$env");
      this.s.w.emit(`callvirt instance void ${JSFN}::set_ClosureEnv(${CLOSURE_ENV})`);
    }

    // Wrap JSFunction to JSValue
    this.s.emitWrapObject();
  }

  private emitTemplateLiteral(expr: { quasis: string[]; expressions: IRExpression[]; strategy?: any }): void {
    this.s.w.emit(`ldstr "${escapeILString(expr.quasis[0])}"`);
    for (let i = 0; i < expr.expressions.length; i++) {
      this.emit(expr.expressions[i]);
      this.s.w.emit(`call string ${JSV}::ToStr(${JSV})`);
      this.s.w.emit(`call string ${SYS_STRING}::Concat(string, string)`);
      if (expr.quasis[i + 1]) {
        this.s.w.emit(`ldstr "${escapeILString(expr.quasis[i + 1])}"`);
        this.s.w.emit(`call string ${SYS_STRING}::Concat(string, string)`);
      }
    }
    if (expr.strategy?.mode !== "static") {
      this.s.emitBoxString();
    }
  }

  /** Emit a JSValue[] from expressions. Array left on stack. */
  private emitJSValueArray(exprs: IRExpression[]): void {
    this.s.w.emit(`ldc.i4 ${exprs.length}`);
    this.s.emitNewJSValueArray();
    for (let i = 0; i < exprs.length; i++) {
      this.s.w.emit(`dup`);
      this.s.w.emit(`ldc.i4 ${i}`);
      this.emit(exprs[i]);
      this.s.w.emit(`stelem ${JSV}`);
    }
  }

  /** Emit a CallFuncN call. Stack must have [func, thisArg] already. */
  private emitCallFuncN(argCount: number): void {
    const callNames = ["CallFunc0", "CallFunc1", "CallFunc2", "CallFunc3", "CallFunc4", "CallFunc5", "CallFunc6"];
    const params = [JSV, JSV, ...Array(argCount).fill(JSV)].join(", ");
    this.s.w.emit(`call ${JSV} ${JSV}::${callNames[argCount]}(${params})`);
  }

  // === Static/dynamic boundary conversion ===

  /** Emit expression and ensure the result is a raw float64 on the stack */
  emitAsFloat64(expr: IRExpression): void {
    if (this.s.currentFastVariant) {
      this.emitRaw(expr);
      return;
    }
    if (this.s.isEffectivelyFloat64(expr)) {
      this.emitRaw(expr);
      return;
    }
    this.emit(expr);
    this.s.emitUnboxDouble();
  }

  /** Emit expression and ensure the result is a raw string on the stack */
  emitAsString(expr: IRExpression): void {
    if (expr.strategy?.mode === "static" && expr.strategy.clrType === "string") {
      this.emitRaw(expr);
    } else {
      this.emit(expr);
      this.s.w.emit(`call string ${JSV}::ToStr(${JSV})`);
    }
  }

  /** Emit expression and ensure the result is a JSValue on the stack */
  emitAsJSValue(expr: IRExpression): void {
    this.emit(expr);
  }
}
