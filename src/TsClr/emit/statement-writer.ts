/**
 * Statement emission handler.
 * Extracted from emitter.ts — pure mechanical refactoring.
 */

import type { IRExpression, IRStatement, IRFunctionDecl, IRClassDecl } from "../ir/nodes";
import { DYNAMIC } from "../ir/nodes";

/** Rewrite super(args) calls to $superVar.call(this, ...args) and
 *  super.method(args) to $superVar.prototype.method.call(this, ...args) */
export function rewriteSuperCalls(stmts: IRStatement[], superVarName: string): IRStatement[] {
  return stmts.map(s => rewriteSuperInStmt(s, superVarName));
}

function rewriteSuperInStmt(stmt: IRStatement, sv: string): IRStatement {
  switch (stmt.kind) {
    case "ExpressionStmt":
      // If this is a super() call, wrap it to capture result and CopyProperties to this
      if (stmt.expression.kind === "Call" && stmt.expression.callee.kind === "Identifier" && stmt.expression.callee.name === "super") {
        const superCall = rewriteSuperInExpr(stmt.expression, sv);
        // Create: var $superResult = $sv(args); Object.assign(this, $superResult) — as a Block
        return {
          kind: "Block",
          body: [
            { kind: "VarDecl", name: "$superResult", declKind: "const" as const, init: superCall, strategy: DYNAMIC },
            {
              kind: "ExpressionStmt",
              expression: {
                kind: "Call", strategy: DYNAMIC,
                callee: { kind: "Identifier", name: "$runtime_copyProperties", binding: "local", strategy: DYNAMIC },
                thisArg: null,
                args: [
                  { kind: "Identifier", name: "this", binding: "local", strategy: DYNAMIC },
                  { kind: "Identifier", name: "$superResult", binding: "local", strategy: DYNAMIC },
                ],
              },
            },
          ],
        };
      }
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
  // super(args) → $super(args) with this as thisArg (direct call)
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
    if (!stmt) return; // EmptyStatement (e.g., `if (false);`)
    // Emit source location for debugging
    const loc = (stmt as any).loc;
    if (loc) {
      this.s.w.emitComment(`${loc.file}:${loc.line}`);
    }

    // Generic labeled statement support: any statement with a .label property
    // gets a break target label (loops handle their own labels separately)
    const stmtLabel = (stmt as any).label as string | undefined;
    const isLoop = stmt.kind === "For" || stmt.kind === "ForOf" || stmt.kind === "While" || stmt.kind === "DoWhile";
    let genericLabelEnd: string | null = null;
    if (stmtLabel && !isLoop && !this.s.labeledLoops.has(stmtLabel)) {
      genericLabelEnd = `LABEL_END_${stmtLabel}_${this.s.functionCounter++}`;
      this.s.labeledLoops.set(stmtLabel, { breakLabel: genericLabelEnd, continueLabel: genericLabelEnd });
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

    // Emit generic label end target
    if (genericLabelEnd) {
      this.s.w.emit(`${genericLabelEnd}:`);
      if (stmtLabel) this.s.labeledLoops.delete(stmtLabel);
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
    let perIterSavedSlots: Map<string, number> | null = null;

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
      perIterSavedSlots = new Map<string, number>();
      const savedSlots = perIterSavedSlots;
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
      // Temporarily remove per-iteration vars from capturedVars for the condition check
      // so the condition reads from locals (with updated values) not from ClosureEnv (stale)
      for (const varName of perIterationVars) {
        if (this.s.capturedVars.has(varName)) {
          savedSlots.set(varName, this.s.capturedVars.get(varName)!);
          this.s.capturedVars.delete(varName);
        }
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
    // Restore per-iteration vars in capturedVars for the body
    if (perIterSavedSlots) {
      for (const [name, slot] of perIterSavedSlots) {
        this.s.capturedVars.set(name, slot);
      }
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
    const propInits: IRStatement[] = cls.properties.map(p => {
      if (p.isComputed && p.computedKey) {
        // For computed properties like [x] = value, use ElementAccess assignment
        return {
          kind: "ExpressionStmt" as const,
          expression: {
            kind: "Assignment" as const,
            op: "=" as const,
            target: {
              kind: "ElementAccess" as const,
              object: { kind: "Identifier" as const, name: "this", binding: "local", strategy: DYNAMIC },
              index: p.computedKey,
              strategy: DYNAMIC,
            },
            value: p.init ?? { kind: "Identifier" as const, name: "undefined", binding: "global", strategy: DYNAMIC },
            strategy: DYNAMIC,
          },
        };
      }
      return {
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
      };
    });

    // Keep super() as-is — the expression-writer's super handler will use CopyProperties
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

    // Build closure captures available for constructor and methods
    const allLocalCaptures: string[] = hasSuperClass ? [superVarName] : [];
    if (this.s.locals.has("$env") && !this.s.isInModuleInit) {
      for (const [name] of this.s.capturedVars) {
        if (name === "this" || name === "arguments") continue;
        if (this.s.locals.has(name) && !this.s.moduleVarNames.has(name)) {
          allLocalCaptures.push(name);
        }
      }
      for (const name of this.s.readsClosure) {
        if (name === "this" || name === "arguments") continue;
        if (!allLocalCaptures.includes(name) && this.s.closureSlotMap.has(name)) {
          allLocalCaptures.push(name);
        }
      }
    }

    // Simple reference collector for a statement/expression tree
    const collectRefs = (stmts: any[]): Set<string> => {
      const refs = new Set<string>();
      const walk = (node: any) => {
        if (!node || typeof node !== 'object') return;
        if (node.kind === 'Identifier') refs.add(node.name);
        for (const key of Object.keys(node)) {
          const val = node[key];
          if (Array.isArray(val)) val.forEach(walk);
          else if (val && typeof val === 'object' && val.kind) walk(val);
        }
      };
      stmts.forEach(walk);
      return refs;
    };

    // Create a FunctionDecl for the constructor.
    // The constructor may need closure captures for variables from OUTER scopes
    // (e.g., Symbols used as computed property keys like cacheKey in Response2).
    // Only capture variables that are already relayed through this scope via readsClosure
    // — NOT variables from capturedVars (which would create a circular dependency).
    const ctorFullBody = [...propInits, ...rewrittenBody];
    let ctorCaptures: string[] = [];
    if (this.s.readsClosure.length > 0 && this.s.locals.has("$env") && this.s.capturedVars.size > 0) {
      const ctorRefs = collectRefs(ctorFullBody);
      const readsFromOuter = new Set(this.s.readsClosure);
      ctorCaptures = allLocalCaptures.filter(n =>
        ctorRefs.has(n) && (readsFromOuter.has(n) || n === superVarName)
      );
    }
    const ctorDecl: IRFunctionDecl = {
      kind: "FunctionDecl",
      name: cls.name,
      params: ctorParams,
      body: ctorFullBody,
      isArrow: false,
      isGenerator: false,
      isAsync: false,
      closureCaptures: ctorCaptures,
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

    // Add methods to prototype — separate accessors from regular methods
    if (cls.methods.length > 0) {
      const accessors = new Map<string, { getter?: typeof cls.methods[0]; setter?: typeof cls.methods[0] }>();
      const normalMethods: typeof cls.methods = [];
      for (const method of cls.methods) {
        if (method.name.startsWith("$getter$") || method.name.startsWith("$setter$")) {
          const isGetter = method.name.startsWith("$getter$");
          const realName = method.name.slice(8);
          if (!accessors.has(realName)) accessors.set(realName, {});
          if (isGetter) accessors.get(realName)!.getter = method;
          else accessors.get(realName)!.setter = method;
        } else {
          normalMethods.push(method);
        }
      }

      this.s.loadLocal(cls.name);
      this.s.w.emit(`ldstr "prototype"`);
      this.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);

      for (const method of normalMethods) {
        this.s.w.emit(`dup`);
        const methodBody = hasSuperClass ? rewriteSuperCalls(method.body, superVarName) : method.body;
        const methodRefs = allLocalCaptures.length > 0 ? collectRefs(methodBody) : new Set<string>();
        // Exclude superVarName from closure captures — it's a module-level static field
        // and will be resolved via moduleVarNames, not through the closure environment.
        const methodCaptures = allLocalCaptures.filter(n => methodRefs.has(n) && n !== superVarName);
        if (method.isComputed && method.computedKey) {
          this.s.expressions.emit(method.computedKey);
          this.s.expressions.emit({
            kind: "Function",
            name: method.name,
            params: method.params,
            body: methodBody,
            isArrow: false, isGenerator: method.isGenerator ?? false, isAsync: method.isAsync ?? false,
            closureCaptures: methodCaptures,
            strategy: DYNAMIC,
          });
          this.s.emitSetPropJSVAndPop();
        } else {
          this.s.w.emit(`ldstr "${escapeILString(method.name)}"`);
          this.s.expressions.emit({
            kind: "Function",
            name: method.name,
            params: method.params,
            body: methodBody,
            isArrow: false, isGenerator: method.isGenerator ?? false, isAsync: method.isAsync ?? false,
            closureCaptures: methodCaptures,
            strategy: DYNAMIC,
          });
          this.s.emitSetPropNonEnum(); // class methods are non-enumerable per ES spec
        }
      }

      // Install accessor properties (get/set) using DefineAccessor
      for (const [name, acc] of accessors) {
        const isComputedAccessor = !!(acc.getter?.isComputed || acc.setter?.isComputed);
        const computedKey = acc.getter?.computedKey || acc.setter?.computedKey;
        // Load prototype as JSValue for DefineAccessor
        this.s.loadLocal(cls.name);
        this.s.w.emit(`ldstr "prototype"`);
        this.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);
        if (isComputedAccessor && computedKey) {
          this.s.expressions.emit(computedKey);
        } else {
          this.s.w.emit(`ldstr "${escapeILString(name)}"`);
        }
        if (acc.getter) {
          const body = hasSuperClass ? rewriteSuperCalls(acc.getter.body, superVarName) : acc.getter.body;
          const getterRefs = allLocalCaptures.length > 0 ? collectRefs(body) : new Set<string>();
          const getterCaptures = allLocalCaptures.filter(n => getterRefs.has(n) && n !== superVarName);
          this.s.expressions.emit({
            kind: "Function", name: `get ${name}`,
            params: acc.getter.params, body,
            isArrow: false, isGenerator: false, isAsync: false,
            closureCaptures: getterCaptures,
            strategy: DYNAMIC,
          });
        } else {
          this.s.emitLoadUndefined();
        }
        if (acc.setter) {
          const body = hasSuperClass ? rewriteSuperCalls(acc.setter.body, superVarName) : acc.setter.body;
          const setterRefs = allLocalCaptures.length > 0 ? collectRefs(body) : new Set<string>();
          const setterCaptures = allLocalCaptures.filter(n => setterRefs.has(n) && n !== superVarName);
          this.s.expressions.emit({
            kind: "Function", name: `set ${name}`,
            params: acc.setter.params, body,
            isArrow: false, isGenerator: false, isAsync: false,
            closureCaptures: setterCaptures,
            strategy: DYNAMIC,
          });
        } else {
          this.s.emitLoadUndefined();
        }
        if (isComputedAccessor && computedKey) {
          this.s.w.emit(`call void ${JSRT}::DefineAccessorJSV(${JSV}, ${JSV}, ${JSV}, ${JSV})`);
        } else {
          this.s.w.emit(`call void ${JSRT}::DefineAccessor(${JSV}, string, ${JSV}, ${JSV})`);
        }
      }

      this.s.w.emit(`pop`);
    }

    // Install static methods on the constructor
    if (cls.staticMethods && cls.staticMethods.length > 0) {
      const staticAccessors = new Map<string, { getter?: typeof cls.staticMethods[0]; setter?: typeof cls.staticMethods[0] }>();
      const normalStatics: typeof cls.staticMethods = [];
      for (const sm of cls.staticMethods) {
        if (sm.name.startsWith("$getter$") || sm.name.startsWith("$setter$")) {
          const isGetter = sm.name.startsWith("$getter$");
          const realName = sm.name.slice(8);
          if (!staticAccessors.has(realName)) staticAccessors.set(realName, {});
          if (isGetter) staticAccessors.get(realName)!.getter = sm;
          else staticAccessors.get(realName)!.setter = sm;
        } else {
          normalStatics.push(sm);
        }
      }

      for (const sm of normalStatics) {
        this.s.loadLocal(cls.name);
        if (sm.isComputed && sm.computedKey) {
          this.s.expressions.emit(sm.computedKey);
        } else {
          this.s.w.emit(`ldstr "${escapeILString(sm.name)}"`);
        }
        this.s.expressions.emit({
          kind: "Function", name: sm.name,
          params: sm.params, body: sm.body,
          isArrow: false, isGenerator: sm.isGenerator ?? false, isAsync: sm.isAsync ?? false,
          closureCaptures: [], strategy: DYNAMIC,
        });
        if (sm.isComputed && sm.computedKey) {
          this.s.emitSetPropJSVAndPop();
        } else {
          this.s.emitSetPropAndPop();
        }
      }

      for (const [name, acc] of staticAccessors) {
        const isComputedSAcc = !!(acc.getter?.isComputed || acc.setter?.isComputed);
        const computedSKey = acc.getter?.computedKey || acc.setter?.computedKey;
        this.s.loadLocal(cls.name);
        if (isComputedSAcc && computedSKey) {
          this.s.expressions.emit(computedSKey);
        } else {
          this.s.w.emit(`ldstr "${escapeILString(name)}"`);
        }
        if (acc.getter) {
          this.s.expressions.emit({
            kind: "Function", name: `get ${name}`,
            params: acc.getter.params, body: acc.getter.body,
            isArrow: false, isGenerator: false, isAsync: false,
            closureCaptures: [], strategy: DYNAMIC,
          });
        } else {
          this.s.emitLoadUndefined();
        }
        if (acc.setter) {
          this.s.expressions.emit({
            kind: "Function", name: `set ${name}`,
            params: acc.setter.params, body: acc.setter.body,
            isArrow: false, isGenerator: false, isAsync: false,
            closureCaptures: [], strategy: DYNAMIC,
          });
        } else {
          this.s.emitLoadUndefined();
        }
        if (isComputedSAcc && computedSKey) {
          this.s.w.emit(`call void ${JSRT}::DefineAccessorJSV(${JSV}, ${JSV}, ${JSV}, ${JSV})`);
        } else {
          this.s.w.emit(`call void ${JSRT}::DefineAccessor(${JSV}, string, ${JSV}, ${JSV})`);
        }
      }
    }

    // Install static properties on the constructor
    if (cls.staticProperties && cls.staticProperties.length > 0) {
      for (const sp of cls.staticProperties) {
        this.s.loadLocal(cls.name);
        this.s.w.emit(`ldstr "${escapeILString(sp.name)}"`);
        if (sp.init) {
          this.s.expressions.emit(sp.init);
        } else {
          this.s.emitLoadUndefined();
        }
        this.s.emitSetPropAndPop();
      }
    }

    // Sync to ClosureEnv if captured
    if (this.s.capturedVars.has(cls.name) && this.s.locals.has("$env")) {
      this.s.syncVarToEnv(cls.name);
    }
  }
}
