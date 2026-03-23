/**
 * Statement emission handler.
 * Extracted from emitter.ts — pure mechanical refactoring.
 */

import type { IRExpression, IRStatement, IRFunctionDecl, IRClassDecl } from "../ir/nodes";
import { DYNAMIC } from "../ir/nodes";

/** Rewrite super(args) calls to $superVar.call(this, ...args) and
 *  super.method(args) to $superVar.prototype.method.call(this, ...args) */
function rewriteSuperCalls(stmts: IRStatement[], superVarName: string): IRStatement[] {
  return stmts.map(s => rewriteSuperInStmt(s, superVarName));
}

function rewriteSuperInStmt(stmt: IRStatement, sv: string): IRStatement {
  switch (stmt.kind) {
    case "ExpressionStmt":
      return { ...stmt, expression: rewriteSuperInExpr(stmt.expression, sv) };
    case "VarDecl":
      return stmt.init ? { ...stmt, init: rewriteSuperInExpr(stmt.init, sv) } : stmt;
    case "Return":
      return stmt.value ? { ...stmt, value: rewriteSuperInExpr(stmt.value, sv) } : stmt;
    case "If":
      return {
        ...stmt,
        condition: rewriteSuperInExpr(stmt.condition, sv),
        then: rewriteSuperInStmt(stmt.then, sv),
        else_: stmt.else_ ? rewriteSuperInStmt(stmt.else_, sv) : stmt.else_,
      };
    case "Block":
      return { ...stmt, body: rewriteSuperCalls(stmt.body, sv) };
    case "While": case "DoWhile":
      return { ...stmt, condition: rewriteSuperInExpr(stmt.condition, sv), body: rewriteSuperInStmt(stmt.body, sv) };
    case "For":
      return {
        ...stmt,
        init: stmt.init ? rewriteSuperInStmt(stmt.init, sv) : stmt.init,
        condition: stmt.condition ? rewriteSuperInExpr(stmt.condition, sv) : stmt.condition,
        update: stmt.update ? rewriteSuperInExpr(stmt.update, sv) : stmt.update,
        body: rewriteSuperInStmt(stmt.body, sv),
      };
    case "ForOf":
      return { ...stmt, body: rewriteSuperInStmt(stmt.body, sv) };
    case "Throw":
      return { ...stmt, value: rewriteSuperInExpr(stmt.value, sv) };
    default:
      return stmt;
  }
}

function rewriteSuperInExpr(expr: IRExpression, sv: string): IRExpression {
  // super(args) → $super(args) with this as thisArg (direct call, no .call indirection)
  if (expr.kind === "Call" && expr.callee.kind === "Identifier" && expr.callee.name === "super") {
    return {
      kind: "Call", strategy: DYNAMIC,
      callee: { kind: "Identifier", name: sv, binding: "local", strategy: DYNAMIC },
      thisArg: { kind: "Identifier", name: "this", binding: "local", strategy: DYNAMIC },
      args: expr.args.map(a => rewriteSuperInExpr(a, sv)),
    };
  }

  // super.method(args) → $super.prototype.method.call(this, ...args)
  if (expr.kind === "Call" && expr.callee.kind === "PropertyAccess"
      && expr.callee.object.kind === "Identifier" && expr.callee.object.name === "super") {
    return {
      kind: "Call", strategy: DYNAMIC,
      callee: {
        kind: "PropertyAccess", property: "call", strategy: DYNAMIC,
        object: {
          kind: "PropertyAccess", property: expr.callee.property, strategy: DYNAMIC,
          object: {
            kind: "PropertyAccess", property: "prototype", strategy: DYNAMIC,
            object: { kind: "Identifier", name: sv, binding: "local", strategy: DYNAMIC },
          },
        },
      },
      thisArg: null,
      args: [
        { kind: "Identifier", name: "this", binding: "local", strategy: DYNAMIC },
        ...expr.args.map(a => rewriteSuperInExpr(a, sv)),
      ],
    };
  }

  // super.prop (non-call) → $super.prototype.prop
  if (expr.kind === "PropertyAccess" && expr.object.kind === "Identifier" && expr.object.name === "super") {
    return {
      kind: "PropertyAccess", property: expr.property, strategy: DYNAMIC,
      object: {
        kind: "PropertyAccess", property: "prototype", strategy: DYNAMIC,
        object: { kind: "Identifier", name: sv, binding: "local", strategy: DYNAMIC },
      },
    };
  }

  // Recurse into subexpressions
  switch (expr.kind) {
    case "Call":
      return { ...expr, callee: rewriteSuperInExpr(expr.callee, sv), args: expr.args.map(a => rewriteSuperInExpr(a, sv)) };
    case "BinaryOp":
      return { ...expr, left: rewriteSuperInExpr(expr.left, sv), right: rewriteSuperInExpr(expr.right, sv) };
    case "UnaryOp":
      return { ...expr, operand: rewriteSuperInExpr(expr.operand, sv) };
    case "Assignment":
      return { ...expr, target: rewriteSuperInExpr(expr.target, sv), value: rewriteSuperInExpr(expr.value, sv) };
    case "PropertyAccess":
      return { ...expr, object: rewriteSuperInExpr(expr.object, sv) };
    case "ElementAccess":
      return { ...expr, object: rewriteSuperInExpr(expr.object, sv), index: rewriteSuperInExpr(expr.index, sv) };
    case "Conditional":
      return { ...expr, condition: rewriteSuperInExpr(expr.condition, sv), consequent: rewriteSuperInExpr(expr.consequent, sv), alternate: rewriteSuperInExpr(expr.alternate, sv) };
    case "ObjectLiteral":
      return { ...expr, properties: expr.properties.map((p: any) => ({ ...p, value: rewriteSuperInExpr(p.value, sv) })) };
    case "ArrayLiteral":
      return { ...expr, elements: expr.elements.map((e: any) => e ? rewriteSuperInExpr(e, sv) : e) };
    case "New":
      return { ...expr, callee: rewriteSuperInExpr(expr.callee, sv), args: expr.args.map((a: any) => rewriteSuperInExpr(a, sv)) };
    default:
      return expr;
  }
}
import { escapeILString, sanitizeName } from "./il-writer";
import { JSV, JSSTR, JSRT, JSFN, CLOSURE_ENV, FUNC3, JSEXCEPTION, ASYNC_HELPERS } from "./constants";
import { EmitState, type StatementHandler } from "./emit-state";

export class StatementWriter implements StatementHandler {
  constructor(private s: EmitState) {}

  emit(stmt: IRStatement): void {
    // Emit source location for debugging
    const loc = (stmt as any).loc;
    if (loc) {
      this.s.w.emitComment(`${loc.file}:${loc.line}`);
    }

    switch (stmt.kind) {
      case "Block":
        for (const s of stmt.body) this.emit(s);
        break;
      case "VarDecl":
        this.emitVarDecl(stmt);
        break;
      case "ExpressionStmt":
        // For assignments in statement position, avoid dup+pop of large JSValue struct
        if (stmt.expression.kind === "Assignment" && (stmt.expression as any).op === "=") {
          const assign = stmt.expression as any;
          this.s.expressions.emit(assign.value);
          this.s.expressions.emitStoreTarget(assign.target);
        } else {
          this.s.expressions.emit(stmt.expression);
          this.s.w.emit(`pop`);
        }
        break;
      case "Return":
        if (this.s.currentFastVariant) {
          // Fast variant: return float64 directly
          if (stmt.value) {
            this.s.expressions.emitAsFloat64(stmt.value);
          } else {
            this.s.w.emit(`ldc.r8 0`);
          }
        } else {
          if (stmt.value) {
            this.s.expressions.emit(stmt.value);
          } else {
            this.s.emitLoadUndefined();
          }
        }
        if (!this.s.currentFastVariant && this.s.tryDepth > 0 && this.s.returnLabel) {
          // Inside try/catch — can't use ret directly, must leave to return label
          this.s.storeLocal("$retval");
          this.s.w.emit(`leave ${this.s.returnLabel}`);
        } else {
          this.s.w.emit(`ret`);
        }
        break;
      case "If":
        this.emitIf(stmt);
        break;
      case "While":
        this.emitWhile(stmt);
        break;
      case "DoWhile":
        this.emitDoWhile(stmt);
        break;
      case "For":
        this.emitFor(stmt);
        break;
      case "ForOf":
        this.emitForOf(stmt);
        break;
      case "Throw":
        this.s.expressions.emit(stmt.value);
        this.s.w.emit(`newobj instance void ${JSEXCEPTION}::.ctor(${JSV})`);
        this.s.w.emit(`throw`);
        break;
      case "TryCatchFinally":
        this.emitTryCatch(stmt);
        break;
      case "FunctionDecl":
        // Function declarations at non-module level become local functions
        this.emitLocalFunctionDecl(stmt);
        break;
      case "ClassDecl":
        // Class declarations at non-module level — emit as constructor function
        this.emitLocalClassDecl(stmt as any);
        break;
      case "Break":
        {
          // Use 'leave' instead of 'br' when inside a try/catch block (CIL requirement)
          const branchOp = this.s.tryDepth > 0 ? "leave" : "br";
          if (stmt.label && this.s.labeledLoops.has(stmt.label)) {
            this.s.w.emit(`${branchOp} ${this.s.labeledLoops.get(stmt.label)!.breakLabel}`);
          } else if (this.s.loopBreakStack.length > 0) {
            this.s.w.emit(`${branchOp} ${this.s.loopBreakStack[this.s.loopBreakStack.length - 1]}`);
          } else {
            this.s.w.emit(`${branchOp} BREAK_TARGET`);
          }
        }
        break;
      case "Continue":
        {
          const branchOp = this.s.tryDepth > 0 ? "leave" : "br";
          if (stmt.label && this.s.labeledLoops.has(stmt.label)) {
            this.s.w.emit(`${branchOp} ${this.s.labeledLoops.get(stmt.label)!.continueLabel}`);
          } else if (this.s.loopContinueStack.length > 0) {
            this.s.w.emit(`${branchOp} ${this.s.loopContinueStack[this.s.loopContinueStack.length - 1]}`);
          } else {
            this.s.w.emit(`${branchOp} CONTINUE_TARGET`);
          }
        }
        break;
      default:
        this.s.w.emit(`// TODO: ${(stmt as any).kind}`);
    }
  }

  private emitVarDecl(decl: { kind: "VarDecl"; name: string; init: IRExpression | null; strategy: any }): void {
    // Check if we can promote to a native float64 local
    if (decl.init && this.s.canPromoteToFloat64(decl.name, decl.strategy)) {
      this.s.addLocal(decl.name, "float64");
      this.s.staticNumberLocals.add(decl.name);
      // Emit the init value as raw float64
      this.s.expressions.emitAsFloat64(decl.init);
      this.s.storeLocal(decl.name);
      return;
    }

    // Standard dynamic path
    if (decl.init) {
      this.s.expressions.emit(decl.init);
    } else {
      this.s.emitLoadUndefined();
    }

    if (this.s.moduleVarNames.has(decl.name)) {
      this.s.w.emit(`stsfld ${JSV} ${this.s.currentModuleClass}::${sanitizeName(decl.name)}`);
    } else {
      if (!this.s.locals.has(decl.name)) {
        this.s.addLocal(decl.name, JSV);
      }
      this.s.storeLocal(decl.name);

      if (this.s.capturedVars.has(decl.name) && this.s.locals.has("$env")) {
        this.s.syncVarToEnv(decl.name);
      }
    }
  }

  private emitIf(stmt: { condition: IRExpression; then: IRStatement; else_: IRStatement | null }): void {
    const elseLabel = this.s.w.newLabel("IF_ELSE");
    const endLabel = this.s.w.newLabel("IF_END");

    // For conditions where both operands are known float64, use native comparison (no JSValue boxing)
    const isStaticBool = stmt.condition.kind === "BinaryOp"
      && this.s.isEffectivelyFloat64((stmt.condition as any).left)
      && this.s.isEffectivelyFloat64((stmt.condition as any).right)
      && ["<", ">", "<=", ">=", "===", "!==", "==", "!="].includes((stmt.condition as any).op);
    if (isStaticBool) {
      this.s.expressions.emitRaw(stmt.condition); // produces int32 (0 or 1) — works with brfalse/brtrue
    } else {
      this.s.expressions.emit(stmt.condition);
      this.s.emitToBoolean();
    }

    if (stmt.else_) {
      this.s.w.emit(`brfalse ${elseLabel}`);
      this.emit(stmt.then);
      this.s.w.emit(`br ${endLabel}`);
      this.s.w.emit(`${elseLabel}:`);
      this.emit(stmt.else_);
      this.s.w.emit(`${endLabel}:`);
    } else {
      this.s.w.emit(`brfalse ${endLabel}`);
      this.emit(stmt.then);
      this.s.w.emit(`${endLabel}:`);
    }
  }

  private emitWhile(stmt: { condition: IRExpression; body: IRStatement; label?: string }): void {
    const condLabel = this.s.w.newLabel("WHILE_COND");
    const bodyLabel = this.s.w.newLabel("WHILE_BODY");
    const endLabel = this.s.w.newLabel("WHILE_END");

    this.s.loopBreakStack.push(endLabel);
    this.s.loopContinueStack.push(condLabel);
    if (stmt.label) {
      this.s.labeledLoops.set(stmt.label, { breakLabel: endLabel, continueLabel: condLabel });
    }

    this.s.w.emit(`br ${condLabel}`);
    this.s.w.emit(`${bodyLabel}:`);
    this.emit(stmt.body);
    this.s.w.emit(`${condLabel}:`);
    this.s.expressions.emit(stmt.condition);
    this.s.emitToBoolean();
    this.s.w.emit(`brtrue ${bodyLabel}`);
    this.s.w.emit(`${endLabel}:`);

    this.s.loopBreakStack.pop();
    this.s.loopContinueStack.pop();
    if (stmt.label) {
      this.s.labeledLoops.delete(stmt.label);
    }
  }

  private emitDoWhile(stmt: { condition: IRExpression; body: IRStatement; label?: string }): void {
    const bodyLabel = this.s.w.newLabel("DO_BODY");
    const condLabel = this.s.w.newLabel("DO_COND");
    const endLabel = this.s.w.newLabel("DO_END");

    this.s.loopBreakStack.push(endLabel);
    this.s.loopContinueStack.push(condLabel);
    if (stmt.label) {
      this.s.labeledLoops.set(stmt.label, { breakLabel: endLabel, continueLabel: condLabel });
    }

    this.s.w.emit(`${bodyLabel}:`);
    this.emit(stmt.body);
    this.s.w.emit(`${condLabel}:`);
    this.s.expressions.emit(stmt.condition);
    this.s.emitToBoolean();
    this.s.w.emit(`brtrue ${bodyLabel}`);
    this.s.w.emit(`${endLabel}:`);

    this.s.loopBreakStack.pop();
    this.s.loopContinueStack.pop();
    if (stmt.label) {
      this.s.labeledLoops.delete(stmt.label);
    }
  }

  private emitFor(stmt: { init: IRStatement | null; condition: IRExpression | null; update: IRExpression | null; body: IRStatement; label?: string }): void {
    const condLabel = this.s.w.newLabel("FOR_COND");
    const bodyLabel = this.s.w.newLabel("FOR_BODY");
    const endLabel = this.s.w.newLabel("FOR_END");
    const updateLabel = stmt.update ? this.s.w.newLabel("FOR_UPD") : condLabel;

    // Register break/continue targets — continue should jump to the update, not the condition
    this.s.loopBreakStack.push(endLabel);
    this.s.loopContinueStack.push(updateLabel);
    if (stmt.label) {
      this.s.labeledLoops.set(stmt.label, { breakLabel: endLabel, continueLabel: updateLabel });
    }

    // Detect per-iteration let scoping: is the init a let/const VarDecl that's captured?
    const perIterationVars = this.getPerIterationVars(stmt.init);

    if (stmt.init) this.emit(stmt.init);
    this.s.w.emit(`br ${condLabel}`);
    this.s.w.emit(`${bodyLabel}:`);

    // Per-iteration scoping: create a fresh env at the start of each iteration
    if (perIterationVars.length > 0 && this.s.locals.has("$env")) {
      // Save old env reference, create new env, copy ALL captured vars from old env
      const oldEnvLocal = "$env_prev_" + this.s.w.newLabel("");
      if (!this.s.locals.has(oldEnvLocal)) this.s.addLocal(oldEnvLocal, CLOSURE_ENV);
      this.s.loadLocal("$env");
      this.s.storeLocal(oldEnvLocal);

      const envSize = this.s.capturedVars.size;
      this.s.w.emit(`ldc.i4 ${envSize}`);
      this.s.w.emit(`ldnull`);
      this.s.w.emit(`newobj instance void ${CLOSURE_ENV}::.ctor(int32, ${CLOSURE_ENV})`);
      this.s.storeLocal("$env");

      // Copy non-per-iteration captured vars from the old env, then sync per-iteration vars from locals
      const perIterSet = new Set(perIterationVars);
      for (const [varName, slot] of this.s.capturedVars) {
        if (perIterSet.has(varName)) {
          // Per-iteration var: sync from the local (has current iteration's value)
          this.s.syncVarToEnv(varName);
        } else {
          // Non-per-iteration var: copy from old env (retains value across iterations)
          this.s.loadLocal("$env");
          this.s.w.emit(`ldc.i4 ${slot}`);
          this.s.loadLocal(oldEnvLocal);
          this.s.w.emit(`ldc.i4 ${slot}`);
          this.s.w.emit(`callvirt instance ${JSV} ${CLOSURE_ENV}::Get(int32)`);
          this.s.w.emit(`callvirt instance void ${CLOSURE_ENV}::Set(int32, ${JSV})`);
        }
      }
    }

    this.emit(stmt.body);

    if (stmt.update) {
      this.s.w.emit(`${updateLabel}:`);
      // For per-iteration vars, temporarily remove them from capturedVars
      // so the update doesn't sync to the (per-iteration) env
      const savedSlots = new Map<string, number>();
      for (const varName of perIterationVars) {
        if (this.s.capturedVars.has(varName)) {
          savedSlots.set(varName, this.s.capturedVars.get(varName)!);
          this.s.capturedVars.delete(varName);
        }
      }

      // For assignments in update position, avoid dup+pop of large JSValue struct
      if (stmt.update.kind === "Assignment" && (stmt.update as any).op === "=") {
        const assign = stmt.update as any;
        this.s.expressions.emit(assign.value);
        this.s.expressions.emitStoreTarget(assign.target);
      } else {
        this.s.expressions.emit(stmt.update);
        this.s.w.emit(`pop`);
      }

      // Restore capturedVars
      for (const [name, slot] of savedSlots) {
        this.s.capturedVars.set(name, slot);
      }
    }
    this.s.w.emit(`${condLabel}:`);
    if (stmt.condition) {
      // Use static comparison if both operands are float64 — produces int32 directly
      const isStaticCond = stmt.condition.kind === "BinaryOp"
        && this.s.isEffectivelyFloat64((stmt.condition as any).left)
        && this.s.isEffectivelyFloat64((stmt.condition as any).right)
        && ["<", ">", "<=", ">=", "===", "!=="].includes((stmt.condition as any).op);

      if (isStaticCond) {
        this.s.expressions.emitRaw(stmt.condition); // produces int32 (0/1)
      } else {
        this.s.expressions.emit(stmt.condition);
        this.s.emitToBoolean();
      }
      this.s.w.emit(`brtrue ${bodyLabel}`);
    } else {
      this.s.w.emit(`br ${bodyLabel}`); // infinite loop
    }
    this.s.w.emit(`${endLabel}:`);

    // Unregister break/continue targets
    this.s.loopBreakStack.pop();
    this.s.loopContinueStack.pop();
    if (stmt.label) {
      this.s.labeledLoops.delete(stmt.label);
    }
  }

  /** Find variables declared in a for-init that are captured by closures in the body */
  private getPerIterationVars(init: IRStatement | null): string[] {
    if (!init) return [];
    const vars: string[] = [];
    if (init.kind === "Block") {
      for (const s of init.body) {
        if (s.kind === "VarDecl" && s.declKind === "let" && this.s.capturedVars.has(s.name)) {
          vars.push(s.name);
        }
      }
    } else if (init.kind === "VarDecl" && init.declKind === "let" && this.s.capturedVars.has(init.name)) {
      vars.push(init.name);
    }
    return vars;
  }

  private emitForOf(stmt: { variable: string; iterable: IRExpression; body: IRStatement; label?: string; isAwait?: boolean }): void {
    // Iterator protocol: get iterator, call .next() in a loop, check .done
    if (!this.s.locals.has(stmt.variable)) {
      this.s.addLocal(stmt.variable, JSV);
    }
    const iterLocal = "$forof_iter_" + this.s.w.newLabel("");
    const resultLocal = "$forof_result_" + this.s.w.newLabel("");
    this.s.addLocal(iterLocal, JSV);
    this.s.addLocal(resultLocal, JSV);

    // Get the iterator: JSRuntime.GetIterator(iterable)
    this.s.expressions.emit(stmt.iterable);
    this.s.w.emit(`call ${JSV} ${JSRT}::GetIterator(${JSV})`);
    this.s.storeLocal(iterLocal);

    // Hoist: resolve iterator.next() function once before the loop
    const nextFnLocal = "$forof_nextFn_" + this.s.w.newLabel("");
    this.s.addLocal(nextFnLocal, JSV);
    this.s.loadLocal(iterLocal);
    this.s.w.emit(`ldstr "next"`);
    this.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);
    this.s.storeLocal(nextFnLocal);

    const condLabel = this.s.w.newLabel("FOROF_COND");
    const bodyLabel = this.s.w.newLabel("FOROF_BODY");
    const endLabel = this.s.w.newLabel("FOROF_END");

    this.s.loopBreakStack.push(endLabel);
    this.s.loopContinueStack.push(condLabel);
    if (stmt.label) {
      this.s.labeledLoops.set(stmt.label, { breakLabel: endLabel, continueLabel: condLabel });
    }

    this.s.w.emit(`${condLabel}:`);
    // result = nextFn.call(iterator) — uses hoisted next function + 0-arg Call overload
    this.s.loadLocal(nextFnLocal);
    this.s.loadLocal(iterLocal);
    this.s.w.emit(`call ${JSV} ${JSV}::CallFunc0(${JSV}, ${JSV})`);
    this.s.storeLocal(resultLocal);

    // Check result.done
    this.s.loadLocal(resultLocal);
    this.s.w.emit(`ldstr "done"`);
    this.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);
    this.s.w.emit(`call bool ${JSV}::ToBool(${JSV})`);
    this.s.w.emit(`brtrue ${endLabel}`);

    // variable = result.value
    this.s.loadLocal(resultLocal);
    this.s.w.emit(`ldstr "value"`);
    this.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);
    // for-await-of: unwrap the Promise value
    if (stmt.isAwait) {
      this.s.w.emit(`call ${JSV} ${ASYNC_HELPERS}::AwaitSync(${JSV})`);
    }
    this.s.storeLocal(stmt.variable);

    // Sync to ClosureEnv if the loop variable is captured by inner closures
    if (this.s.capturedVars.has(stmt.variable)) {
      const slot = this.s.capturedVars.get(stmt.variable)!;
      this.s.loadLocal("$env");
      this.s.w.emit(`ldc.i4 ${slot}`);
      this.s.loadLocal(stmt.variable);
      this.s.w.emit(`callvirt instance void ${CLOSURE_ENV}::Set(int32, ${JSV})`);
    }

    this.emit(stmt.body);

    this.s.w.emit(`br ${condLabel}`);
    this.s.w.emit(`${endLabel}:`);

    this.s.loopBreakStack.pop();
    this.s.loopContinueStack.pop();
    if (stmt.label) {
      this.s.labeledLoops.delete(stmt.label);
    }
  }

  private emitTryCatch(stmt: { tryBlock: IRStatement[]; catchParam: string | null; catchBlock: IRStatement[] | null; finallyBlock: IRStatement[] | null }): void {
    const endTry = this.s.w.newLabel("END_TRY");

    // Track try depth so return statements use leave instead of ret
    this.s.tryDepth++;
    if (!this.s.returnLabel) {
      this.s.returnLabel = this.s.w.newLabel("FUNC_RETURN");
      if (!this.s.locals.has("$retval")) this.s.addLocal("$retval", JSV);
    }

    if (stmt.catchBlock && stmt.finallyBlock) {
      // CIL requires nested try for try/catch/finally
      this.s.w.emit(`.try`);
      this.s.w.emit(`{`);
      this.s.w.indent();

      this.s.w.emit(`.try`);
      this.s.w.emit(`{`);
      this.s.w.indent();
      for (const s of stmt.tryBlock) this.emit(s);
      this.s.w.emit(`leave ${endTry}`);
      this.s.w.dedent();
      this.s.w.emit(`}`);

      this.s.w.emit(`catch ${JSEXCEPTION}`);
      this.s.w.emit(`{`);
      this.s.w.indent();
      if (stmt.catchParam) {
        if (!this.s.locals.has(stmt.catchParam)) this.s.addLocal(stmt.catchParam, JSV);
        this.s.w.emit(`callvirt instance ${JSV} ${JSEXCEPTION}::get_ErrorValue()`);
        this.s.storeLocal(stmt.catchParam);
      } else {
        this.s.w.emit(`pop`);
      }
      for (const s of stmt.catchBlock) this.emit(s);
      this.s.w.emit(`leave ${endTry}`);
      this.s.w.dedent();
      this.s.w.emit(`}`);

      this.s.w.emit(`leave ${endTry}`);
      this.s.w.dedent();
      this.s.w.emit(`}`);

      this.s.w.emit(`finally`);
      this.s.w.emit(`{`);
      this.s.w.indent();
      for (const s of stmt.finallyBlock) this.emit(s);
      this.s.w.emit(`endfinally`);
      this.s.w.dedent();
      this.s.w.emit(`}`);
    } else {
      this.s.w.emit(`.try`);
      this.s.w.emit(`{`);
      this.s.w.indent();
      for (const s of stmt.tryBlock) this.emit(s);
      this.s.w.emit(`leave ${endTry}`);
      this.s.w.dedent();
      this.s.w.emit(`}`);

      if (stmt.catchBlock) {
        this.s.w.emit(`catch ${JSEXCEPTION}`);
        this.s.w.emit(`{`);
        this.s.w.indent();
        if (stmt.catchParam) {
          if (!this.s.locals.has(stmt.catchParam)) this.s.addLocal(stmt.catchParam, JSV);
          this.s.w.emit(`callvirt instance ${JSV} ${JSEXCEPTION}::get_ErrorValue()`);
          this.s.storeLocal(stmt.catchParam);
        } else {
          this.s.w.emit(`pop`);
        }
        for (const s of stmt.catchBlock) this.emit(s);
        this.s.w.emit(`leave ${endTry}`);
        this.s.w.dedent();
        this.s.w.emit(`}`);
      }

      if (stmt.finallyBlock) {
        this.s.w.emit(`finally`);
        this.s.w.emit(`{`);
        this.s.w.indent();
        for (const s of stmt.finallyBlock) this.emit(s);
        this.s.w.emit(`endfinally`);
        this.s.w.dedent();
        this.s.w.emit(`}`);
      }
    }

    this.s.w.emit(`${endTry}:`);
    this.s.tryDepth--;
  }

  private emitLocalFunctionDecl(fn: IRFunctionDecl): void {
    // Create a JSFunction from the module-level static method
    const lambdaName = `$lambda_${fn.name}_${this.s.functionCounter++}`;

    // Build closure slot map for captures
    let lambdaSlotMap: Map<string, number> | undefined;
    if (fn.closureCaptures && fn.closureCaptures.length > 0) {
      lambdaSlotMap = new Map();
      for (const name of fn.closureCaptures) {
        if (this.s.capturedVars.has(name)) {
          lambdaSlotMap.set(name, this.s.capturedVars.get(name)!);
        }
      }
    }

    this.s.pendingFunctions.push({ name: lambdaName, decl: fn, closureSlotMap: lambdaSlotMap });

    this.s.w.emit(`ldnull`);
    this.s.w.emit(`ldftn ${JSV} ${this.s.currentModuleClass}::${sanitizeName(lambdaName)}(${JSV}, ${JSV}[])`);
    this.s.w.emit(`newobj instance void ${FUNC3}::.ctor(object, native int)`);
    this.s.w.emit(`ldstr "${escapeILString(fn.name)}"`);
    this.s.w.emit(`ldc.i4 ${fn.params.length}`);
    this.s.emitNewJSFunctionFromStack();

    // If the function captures variables from the enclosing scope, set the ClosureEnv
    const hasClosure = fn.closureCaptures && fn.closureCaptures.length > 0 && this.s.capturedVars.size > 0;
    if (hasClosure && this.s.locals.has("$env")) {
      this.s.w.emit(`dup`);
      this.s.loadLocal("$env");
      this.s.w.emit(`callvirt instance void ${JSFN}::set_ClosureEnv(${CLOSURE_ENV})`);
    }

    this.s.emitWrapObject();
    this.s.storeLocal(fn.name);
  }

  private emitLocalClassDecl(cls: IRClassDecl): void {
    // Emit a class declaration inside a function body.
    const ctorBody = cls.constructor?.body ?? [];
    const ctorParams = cls.constructor?.params ?? [];
    const hasSuperClass = cls.superClass !== null;
    const superVarName = `$super_${cls.name}_${this.s.functionCounter++}`;

    // If there's a superclass, evaluate and store it in a local var
    if (hasSuperClass) {
      if (!this.s.locals.has(superVarName)) this.s.addLocal(superVarName, JSV);
      this.s.expressions.emit(cls.superClass!);
      this.s.storeLocal(superVarName);
    }

    // Build property initialization statements
    const propInits: IRStatement[] = cls.properties.map(p => ({
      kind: "ExpressionStmt" as const,
      expression: {
        kind: "Assignment" as const,
        op: "=" as const,
        target: {
          kind: "PropertyAccess" as const,
          object: { kind: "Identifier" as const, name: "this", binding: "local", strategy: DYNAMIC },
          property: p.name,
          strategy: DYNAMIC,
        },
        value: p.init ?? { kind: "Identifier" as const, name: "undefined", binding: "global", strategy: DYNAMIC },
        strategy: DYNAMIC,
      },
    }));

    // Rewrite super(args) → $super_X.call(this, args) in the constructor body
    const rewrittenBody = hasSuperClass ? rewriteSuperCalls(ctorBody, superVarName) : ctorBody;

    // For the constructor to access the super variable, register it as a module-level var
    // (static field) so it's accessible from the separate constructor method.
    if (hasSuperClass && !this.s.moduleVarNames.has(superVarName)) {
      this.s.moduleVarNames.add(superVarName);
      // Defer field emission to end of class
      this.s.deferredStaticFields.push(`.field public static ${JSV} ${sanitizeName(superVarName)}`);
      // Store the current local value to the static field
      this.s.loadLocal(superVarName);
      this.s.w.emit(`stsfld ${JSV} ${this.s.currentModuleClass}::${sanitizeName(superVarName)}`);
    }

    // Create a FunctionDecl for the constructor
    const ctorDecl: IRFunctionDecl = {
      kind: "FunctionDecl",
      name: cls.name,
      params: ctorParams,
      body: [...propInits, ...rewrittenBody],
      isArrow: false,
      isGenerator: false,
      isAsync: false,
      closureCaptures: [],
      strategy: DYNAMIC,
    };

    // Emit as a local function declaration
    this.emitLocalFunctionDecl(ctorDecl);

    // Set up prototype chain inheritance: Cls.prototype.__proto__ = Super.prototype
    if (hasSuperClass) {
      // Use JSRuntime helper to set prototype chain
      this.s.loadLocal(cls.name);
      this.s.w.emit(`ldstr "prototype"`);
      this.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);
      this.s.loadLocal(superVarName);
      this.s.w.emit(`ldstr "prototype"`);
      this.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);
      // SetProp: target.SetPrototype(proto) via static helper
      this.s.w.emit(`call void [TsClr.Runtime]TsClr.Runtime.Operations.JSRuntime::SetPrototypeOf(${JSV}, ${JSV})`);
    }

    // Add methods to prototype
    if (cls.methods.length > 0) {
      this.s.loadLocal(cls.name);
      this.s.w.emit(`ldstr "prototype"`);
      this.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);
      for (const method of cls.methods) {
        this.s.w.emit(`dup`);
        this.s.w.emit(`ldstr "${escapeILString(method.name)}"`);
        const methodBody = hasSuperClass ? rewriteSuperCalls(method.body, superVarName) : method.body;
        this.s.expressions.emit({
          kind: "Function",
          name: method.name,
          params: method.params,
          body: methodBody,
          isArrow: false,
          isGenerator: false,
          isAsync: false,
          closureCaptures: hasSuperClass ? [superVarName] : [],
          strategy: DYNAMIC,
        });
        this.s.emitSetPropAndPop();
      }
      this.s.w.emit(`pop`);
    }

    // Sync to ClosureEnv if captured
    if (this.s.capturedVars.has(cls.name) && this.s.locals.has("$env")) {
      this.s.syncVarToEnv(cls.name);
    }
  }
}
