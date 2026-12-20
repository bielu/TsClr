/**
 * Class-as-function emission handler.
 * Extracted from function-writer.ts — pure mechanical refactoring.
 */

import type { IRClassDecl } from "../ir/nodes";
import { DYNAMIC } from "../ir/nodes";
import { escapeILString, sanitizeName } from "./il-writer";
import { JSV, JSOBJ, JSRT, JSFN, FUNC3, CLOSURE_ENV } from "./constants";
import { EmitState, expectedArgumentCount, referencesArguments } from "./emit-state";
import { findCapturedVars } from "./closure-analysis";
import { defaultsAndBody } from "../lowering/scopes";
import { returningThis, rewriteSuperCalls, rewriteSuperPropertyAccess, bodyHasSuperInArrows } from "./super-rewriter";

function isSuperCallStatement(stmt: any): boolean {
  return stmt.kind === "ExpressionStmt" && stmt.expression.kind === "Call"
    && stmt.expression.callee.kind === "Identifier" && stmt.expression.callee.name === "super";
}

export class ClassWriter {
  constructor(private s: EmitState) {}

  emitClassAsFunction(cls: IRClassDecl): void {
    const ctorParams = cls.constructor?.params ?? [];

    // The constructor is a function of its own: the const names of whatever was emitted before it (the module's init, another
    // module) are not consts here, and a field initializer may assign to a `let` of the same name
    const savedConstLocals = this.s.constLocals;
    const { bodyLines } = this.s.emitWithDeferredBody(() => {
      this.s.constLocals = new Set();
      this.s.locals = new Map();
      this.s.localCount = 0;
      this.s.currentLocals = [];
      this.s.staticNumberLocals = new Set();

      const objLocal = this.s.addLocal("$obj", JSOBJ);
      this.s.prescanLocals(cls.constructor?.body ?? []);

      if (cls.superClass && cls.superClass.kind === "Identifier") {
        this.s.currentSuperClassName = cls.superClass.name;
      } else {
        this.s.currentSuperClassName = null;
      }

      // 'new' and super() pass the instance in, so a parent initialises the same
      // object as its subclass; otherwise create one
      this.s.w.emit(`ldarg.0`);
      this.s.w.emit(`ldsfld ${JSV} ${this.s.currentModuleClass}::${sanitizeName(cls.name)}`);
      this.s.w.emit(`call class [TsClr.Runtime]TsClr.Runtime.CilBinding.JSObject ${JSRT}::InstanceFor(${JSV}, ${JSV})`);
      this.s.storeLocal("$obj");

      // Create 'this' local early — needed by arrow functions in property initializers
      this.s.addLocal("this", JSV);
      this.s.loadLocal("$obj");
      this.s.emitWrapObject();
      this.s.storeLocal("this");

      // new.target: what `new` was applied to (arrows in the constructor capture it from here)
      this.s.addLocal("$newTarget", JSV);
      this.s.w.emit(`call ${JSV} ${JSFN}::get_CurrentNewTarget()`);
      this.s.storeLocal("$newTarget");

      // Make the class name accessible inside the constructor (named class expression self-reference)
      this.s.addLocal(cls.name, JSV);
      this.s.w.emit(`ldsfld ${JSV} ${this.s.currentModuleClass}::${sanitizeName(cls.name)}`);
      this.s.storeLocal(cls.name);

      for (const p of ctorParams) this.s.addLocal(p.name, JSV);

      // Track whether super() has been called (for double-call guard)
      const hasSuperClass = cls.superClass && cls.superClass.kind === "Identifier";
      const needsSuperCalledCapture = hasSuperClass && cls.constructor
        && bodyHasSuperInArrows(defaultsAndBody(cls.constructor));
      if (hasSuperClass) {
        this.s.addLocal("$superCalled", JSV);
        this.s.w.emit(`ldc.i4.0`);
        this.s.w.emit(`call ${JSV} ${JSV}::FromBool(bool)`);
        this.s.storeLocal("$superCalled");
      }

      // Check if inner closures (in constructor body OR property initializers) capture variables
      const parentCaptured = this.s.capturedVars;
      {
        this.s.capturedVars = new Map();
        if (cls.constructor) findCapturedVars(defaultsAndBody(cls.constructor), this.s.capturedVars);
        // Property initializers with arrow functions may capture 'this' and other variables
        for (const prop of cls.properties) {
          if (prop.init) findCapturedVars([{ kind: "ExpressionStmt", expression: prop.init } as any], this.s.capturedVars);
        }
        // An arrow that reads new.target takes it from the constructor's (the capture analysis does not know the name)
        const mentionsNewTarget = (nodes: unknown) => JSON.stringify(nodes).includes('"$newTarget"');
        if (!this.s.capturedVars.has("$newTarget")
            && (mentionsNewTarget(cls.constructor ? defaultsAndBody(cls.constructor) : []) || cls.properties.some(p => p.init && mentionsNewTarget(p.init)))) {
          this.s.capturedVars.set("$newTarget", this.s.capturedVars.size);
        }
        // If arrows capture super(), also capture $superCalled for the double-call guard
        if (needsSuperCalledCapture && !this.s.capturedVars.has("$superCalled")) {
          this.s.capturedVars.set("$superCalled", this.s.capturedVars.size);
        }

        // Class bodies are strict, so `arguments` is a copy of what was passed
        const usesArguments = cls.constructor
          && (referencesArguments(defaultsAndBody(cls.constructor)) || this.s.capturedVars.has("arguments"));
        if (usesArguments) {
          if (!this.s.locals.has("arguments")) this.s.addLocal("arguments", JSV);
          this.s.w.emit(`ldarg.1`);
          this.s.w.emit(`call ${JSV} ${JSRT}::CreateStrictArgumentsObject(${JSV}[])`);
          this.s.storeLocal("arguments");
        }

        if (this.s.capturedVars.size > 0) {
          const envLocal = this.s.addLocal("$env", CLOSURE_ENV);
          this.s.w.emit(`ldc.i4 ${this.s.capturedVars.size}`);
          this.s.w.emit(`ldnull`);
          this.s.w.emit(`newobj instance void ${CLOSURE_ENV}::.ctor(int32, ${CLOSURE_ENV})`);
          this.s.storeLocal("$env");

          // Sync 'this' to env if captured by arrow functions
          if (this.s.capturedVars.has("this")) {
            this.s.syncVarToEnv("this");
          }
          if (usesArguments && this.s.capturedVars.has("arguments")) {
            this.s.syncVarToEnv("arguments");
          }
          // Sync $newTarget to env if an arrow in the constructor uses new.target
          if (this.s.capturedVars.has("$newTarget")) {
            this.s.syncVarToEnv("$newTarget");
          }
          // Sync $superCalled to env if captured
          if (needsSuperCalledCapture && this.s.capturedVars.has("$superCalled")) {
            this.s.syncVarToEnv("$superCalled");
          }
        }
      }

      // After the closure environment, because a default value can make closures and call them
      for (let i = 0; i < ctorParams.length; i++) {
        if (ctorParams[i].isRest) {
          this.s.w.emit(`ldarg.1`);
          this.s.w.emit(`ldc.i4 ${i}`);
          this.s.w.emit(`call ${JSV} ${JSRT}::CreateRestArray(${JSV}[], int32)`);
        } else {
          this.s.emitExtractParam(i, ctorParams[i].defaultValue ?? undefined, this.s.expressions);
        }
        this.s.storeLocal(ctorParams[i].name);
        if (this.s.capturedVars.has(ctorParams[i].name)) this.s.syncVarToEnv(ctorParams[i].name);
      }

      const emitFields = () => {
        for (const prop of cls.properties) {
          this.s.loadLocal("$obj");
          this.s.emitWrapObject();
          if (prop.isComputed && prop.computedKey) {
            // Use pre-computed key stored at class definition time (module init)
            const precomputedName = (prop as any)._precomputedKeyField;
            if (precomputedName) {
              this.s.w.emit(`ldsfld ${JSV} ${this.s.currentModuleClass}::${sanitizeName(precomputedName)}`);
            } else {
              this.s.expressions.emit(prop.computedKey);
            }
          } else {
            this.s.w.emit(`ldstr "${escapeILString(prop.name)}"`);
          }
          if (prop.init) {
            this.s.expressions.emit(prop.init);
          } else {
            this.s.emitLoadUndefined();
          }
          if (prop.isComputed && prop.computedKey) {
            this.s.emitSetPropJSVAndPop();
          } else if (prop.name.startsWith("__priv_")) {
            this.s.emitSetPropNonEnum();
          } else {
            this.s.emitSetPropAndPop();
          }
        }
      };

      // In a derived class, fields are initialised when super() returns; otherwise
      // super() would overwrite them with the parent's fields of the same name
      if (!hasSuperClass || !cls.constructor) emitFields();

      if (cls.constructor) {
        // Rewrite super.method() calls in constructor body (but NOT super() constructor calls,
        // which are handled specially by the expression-writer)
        const ctorBody = cls.superClass && cls.superClass.kind === "Identifier"
          ? returningThis(rewriteSuperPropertyAccess(cls.constructor.body, cls.superClass.name))
          : cls.constructor.body;
        // Hoist function declarations and share them through the ClosureEnv, as in function bodies
        const declarations = ctorBody.filter(s => s.kind === "FunctionDecl");
        for (const stmt of declarations) {
          this.s.statements.emit(stmt);
        }
        for (const stmt of declarations) {
          const name = (stmt as { name: string }).name;
          if (this.s.capturedVars.has(name) && this.s.locals.has("$env")) {
            this.s.syncVarToEnv(name);
          }
        }
        // super() nested in another statement: initialise the fields after the body
        const superAt = ctorBody.findIndex(isSuperCallStatement);
        ctorBody.forEach((stmt, i) => {
          if (stmt.kind !== "FunctionDecl") this.s.statements.emit(stmt);
          if (hasSuperClass && i === superAt) emitFields();
        });
        if (hasSuperClass && superAt < 0) emitFields();

        this.s.capturedVars = parentCaptured;
      }

      this.s.loadLocal("$obj");
      this.s.emitWrapObject();
      this.s.w.emit(`ret`);
      this.s.emitReturnLabel();
    });

    // Write the method with header (deferred pattern)
    const sig = `.method public hidebysig static ${JSV}\n  ${sanitizeName("$new_" + cls.name)}(${JSV} 'thisArg', ${JSV}[] 'args') cil managed`;
    this.s.emitMethodWithBody(sig, bodyLines);
    this.s.constLocals = savedConstLocals;

    // Also emit a JSFunction constructor wrapper
    this.s.w.emit(`.method public hidebysig static ${JSV}`);
    this.s.w.emit(`  ${sanitizeName("$ctor_" + cls.name)}(${JSV} 'thisArg', ${JSV}[] 'args') cil managed`);
    this.s.w.emit(`{`);
    this.s.w.indent();
    this.s.w.emit(`.maxstack 4`);
    this.s.w.emit(`ldarg.0`);
    this.s.w.emit(`ldarg.1`);
    this.s.w.emit(`call ${JSV} ${this.s.currentModuleClass}::${sanitizeName("$new_" + cls.name)}(${JSV}, ${JSV}[])`);
    this.s.w.emit(`ret`);
    this.s.w.dedent();
    this.s.w.emit(`}`);
    this.s.w.emitBlank();
  }
}
