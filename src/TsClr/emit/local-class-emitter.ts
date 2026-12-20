/**
 * Local class declaration emission.
 * Handles class declarations inside function bodies (class expressions via IIFE).
 * Manages constructor, prototype methods, accessors, static members, and super calls.
 */

import type { IRStatement, IRFunctionDecl, IRClassDecl, IRClassProperty, IRExpression } from "../ir/nodes";
import { DYNAMIC, fieldValues } from "../ir/nodes";
import { inDefaults, returningThis, thisRef, rewriteSuperCalls, rewriteSuperStaticAccess } from "./super-rewriter";
import { escapeILString, sanitizeName } from "./il-writer";
import { JSV, JSRT } from "./constants";
import { EmitState } from "./emit-state";
import { collectDeclarations } from "../lowering/scopes";

/** Collect all Identifier names referenced in an IR tree */
function collectRefs(stmts: any[]): Set<string> {
  const refs = new Set<string>();
  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (node.kind === 'Identifier') refs.add(node.name);
    for (const val of fieldValues(node)) {
      if (Array.isArray(val)) val.forEach(walk);
      else if (val && typeof val === 'object' && val.kind) walk(val);
    }
  };
  stmts.forEach(walk);
  return refs;
}

/** The names a member reads from outside: those it refers to, without its own parameters and locals */
function outerRefs(params: { name: string }[], body: IRStatement[]): Set<string> {
  const refs = collectRefs([...params, ...body]);
  const own = new Set(params.map(p => p.name));
  for (const stmt of body) collectDeclarations(stmt, own);
  for (const name of own) refs.delete(name);
  return refs;
}

export class LocalClassEmitter {
  /** Names of the values of a class being emitted (what it extends, its computed field names) held in the closure environment rather than in a static field */
  private envLocals = new Set<string>();

  constructor(
    private s: EmitState,
    private emitLocalFunctionDecl: (fn: IRFunctionDecl) => void,
  ) {}

  emit(cls: IRClassDecl): void {
    const ctorBody = cls.constructor?.body ?? [];
    const ctorParams = cls.constructor?.params ?? [];
    const hasSuperClass = cls.superClass !== null;
    // In a function that closures share a frame with, the value lives in that frame, one per evaluation of the class;
    // otherwise in a static field, one per class in the source
    const envName = `$super_${cls.name}`;
    const superInEnv = hasSuperClass && this.s.capturedVars.has(envName) && this.s.locals.has("$env");
    const superVarName = superInEnv ? envName : `$super_${cls.name}_${this.s.functionCounter++}`;
    if (superInEnv) this.envLocals.add(superVarName);

    if (hasSuperClass) {
      if (!this.s.locals.has(superVarName)) this.s.addLocal(superVarName, JSV);
      this.s.expressions.emit(cls.superClass!);
      // Validate the heritage value is a valid constructor (ES §15.7.11 step 5)
      this.s.w.emit(`dup`);
      this.s.w.emit(`call void ${JSRT}::ValidateClassHeritage(${JSV})`);
      this.s.storeLocal(superVarName);
      if (superInEnv) this.s.syncVarToEnv(superVarName);
    }

    // Evaluate computed field keys at class definition time (ES §14.5.14 step 27).
    // Per spec, ToPropertyKey is called during ClassDefinitionEvaluation, not in the constructor.
    // This means errors from ToPrimitive/toString must throw during class definition.
    const computedKeyLocals = new Map<IRClassProperty, string>();
    const keyNames: string[] = [];
    for (const [index, p] of cls.properties.entries()) {
      if (p.isComputed && p.computedKey) {
        const envKey = `$cpk_${cls.name}_${index}`;
        const keyInEnv = this.s.capturedVars.has(envKey) && this.s.locals.has("$env");
        const keyLocal = keyInEnv ? envKey : `$cpk_${cls.name}_${this.s.functionCounter++}`;
        if (keyInEnv) { this.envLocals.add(keyLocal); keyNames.push(keyLocal); }
        if (!this.s.locals.has(keyLocal)) this.s.addLocal(keyLocal, JSV);
        this.s.expressions.emit(p.computedKey);
        // Call ToPropertyKey to trigger ToPrimitive/toString, then wrap back as JSValue
        this.s.w.emit(`call string [TsClr.Runtime]TsClr.Runtime.CilBinding.JSObject::ToPropertyKey(${JSV})`);
        this.s.w.emit(`call ${JSV} ${JSV}::FromString(string)`);
        this.s.storeLocal(keyLocal);
        if (keyInEnv) this.s.syncVarToEnv(keyLocal);
        // Store as module-level static for constructor access
        if (!keyInEnv && !this.s.moduleVarNames.has(keyLocal)) {
          this.s.moduleVarNames.add(keyLocal);
          this.s.deferredStaticFields.push(`.field public static ${JSV} ${sanitizeName(keyLocal)}`);
          this.s.loadLocal(keyLocal);
          this.s.w.emit(`stsfld ${JSV} ${this.s.currentModuleClass}::${sanitizeName(keyLocal)}`);
        }
        computedKeyLocals.set(p, keyLocal);
      }
    }
    // Also evaluate computed keys for static fields at definition time
    const staticComputedKeyLocals = new Map<IRClassProperty, string>();
    if (cls.staticProperties) {
      for (const sp of cls.staticProperties) {
        if (sp.isComputed && sp.computedKey) {
          const keyLocal = `$cpk_${cls.name}_s_${this.s.functionCounter++}`;
          if (!this.s.locals.has(keyLocal)) this.s.addLocal(keyLocal, JSV);
          this.s.expressions.emit(sp.computedKey);
          this.s.w.emit(`call string [TsClr.Runtime]TsClr.Runtime.CilBinding.JSObject::ToPropertyKey(${JSV})`);
          this.s.w.emit(`call ${JSV} ${JSV}::FromString(string)`);
          this.s.storeLocal(keyLocal);
          staticComputedKeyLocals.set(sp, keyLocal);
        }
      }
    }

    const propInits = this.buildPropertyInits(cls, computedKeyLocals);
    const rewrittenBody = hasSuperClass ? rewriteSuperCalls(ctorBody, superVarName) : ctorBody;

    if (hasSuperClass && !superInEnv && !this.s.moduleVarNames.has(superVarName)) {
      this.s.moduleVarNames.add(superVarName);
      this.s.deferredStaticFields.push(`.field public static ${JSV} ${sanitizeName(superVarName)}`);
      this.s.loadLocal(superVarName);
      this.s.w.emit(`stsfld ${JSV} ${this.s.currentModuleClass}::${sanitizeName(superVarName)}`);
    }

    const allLocalCaptures = this.buildLocalCaptures(hasSuperClass, superVarName);

    // Build and emit constructor
    // A derived class initialises its fields when super() returns, a base class before its body: otherwise a field
    // the parent declares (with or without a value) overwrites the one a subclass gave it
    let ctorFullBody: IRStatement[] = [...propInits, ...rewrittenBody];
    if (hasSuperClass) {
      const callsSuper = (stmt: IRStatement) => JSON.stringify(stmt).includes('"callee":{"kind":"Identifier","name":"super"');
      const superAt = ctorBody.findIndex(callsSuper);
      if (superAt >= 0) ctorFullBody = [...rewrittenBody.slice(0, superAt + 1), ...propInits, ...rewrittenBody.slice(superAt + 1)];
    }
    if (hasSuperClass) ctorFullBody = [...returningThis(ctorFullBody), { kind: "Return", value: thisRef() }];
    const ctorCaptures = this.buildCtorCaptures(new Set([...collectRefs(propInits), ...outerRefs(ctorParams, rewrittenBody)]), allLocalCaptures, superVarName);
    // Also include any captures detected by the closure analyzer (e.g., class self-name reference)
    if (cls.constructor?.closureCaptures) {
      for (const cap of cls.constructor.closureCaptures) {
        if (!ctorCaptures.includes(cap)) ctorCaptures.push(cap);
      }
    }
    for (const cap of cls.fieldCaptures ?? []) {
      if (!ctorCaptures.includes(cap)) ctorCaptures.push(cap);
    }
    const ctorDecl: IRFunctionDecl = {
      kind: "FunctionDecl", name: cls.name, params: ctorParams,
      body: ctorFullBody, isArrow: false, isGenerator: false, isAsync: false,
      closureCaptures: ctorCaptures, strategy: DYNAMIC,
    };
    this.emitLocalFunctionDecl(ctorDecl);

    // super() in a subclass may run this constructor on the subclass instance
    this.s.loadLocal(cls.name);
    this.s.w.emit(`call void ${JSRT}::MarkCompiledClass(${JSV})`);

    // Members that refer to the class read it from the closure environment
    if (this.s.capturedVars.has(cls.name) && this.s.locals.has("$env")) {
      this.s.syncVarToEnv(cls.name);
    }

    // Prototype chain
    if (hasSuperClass) {
      // The constructor inherits from the parent constructor, which gives it the static members
      this.s.loadLocal(cls.name);
      this.s.loadLocal(superVarName);
      this.s.w.emit(`call void [TsClr.Runtime]TsClr.Runtime.Operations.JSRuntime::SetPrototypeOf(${JSV}, ${JSV})`);
      this.s.loadLocal(cls.name);
      this.s.w.emit(`ldstr "prototype"`);
      this.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);
      this.s.loadLocal(superVarName);
      this.s.w.emit(`ldstr "prototype"`);
      this.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);
      this.s.w.emit(`call void [TsClr.Runtime]TsClr.Runtime.Operations.JSRuntime::SetPrototypeOf(${JSV}, ${JSV})`);
    }

    this.emitPrototypeMethods(cls, hasSuperClass, superVarName, allLocalCaptures);
    this.emitStaticMembers(cls, superVarName, staticComputedKeyLocals, allLocalCaptures);
    this.envLocals.delete(superVarName);
    for (const name of keyNames) this.envLocals.delete(name);
  }

  private buildPropertyInits(cls: IRClassDecl, computedKeyLocals?: Map<IRClassProperty, string>): IRStatement[] {
    return cls.properties.map(p => {
      if (p.isComputed && p.computedKey) {
        const keyLocal = computedKeyLocals?.get(p);
        // If we pre-computed the key at class definition time, use the stored key as an element access index
        const index: IRExpression = keyLocal
          ? { kind: "Identifier" as const, name: keyLocal, binding: "module", strategy: DYNAMIC }
          : p.computedKey;
        return {
          kind: "ExpressionStmt" as const,
          expression: {
            kind: "Assignment" as const, op: "=" as const,
            target: {
              kind: "ElementAccess" as const,
              object: { kind: "Identifier" as const, name: "this", binding: "local", strategy: DYNAMIC },
              index, strategy: DYNAMIC,
            },
            value: p.init ?? { kind: "Identifier" as const, name: "undefined", binding: "global", strategy: DYNAMIC },
            strategy: DYNAMIC,
          },
        };
      }
      return {
        kind: "ExpressionStmt" as const,
        expression: {
          kind: "Assignment" as const, op: "=" as const,
          target: {
            kind: "PropertyAccess" as const,
            object: { kind: "Identifier" as const, name: "this", binding: "local", strategy: DYNAMIC },
            property: p.name, strategy: DYNAMIC,
          },
          value: p.init ?? { kind: "Identifier" as const, name: "undefined", binding: "global", strategy: DYNAMIC },
          strategy: DYNAMIC,
        },
      };
    });
  }

  private buildLocalCaptures(hasSuperClass: boolean, superVarName: string): string[] {
    const allLocalCaptures: string[] = hasSuperClass ? [superVarName] : [];
    if (this.s.locals.has("$env")) {
      for (const [name] of this.s.capturedVars) {
        if (name === "this" || name === "arguments") continue;
        if (this.s.locals.has(name)) {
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
    return allLocalCaptures;
  }

  private buildCtorCaptures(ctorRefs: Set<string>, allLocalCaptures: string[], superVarName: string): string[] {
    let captures: string[] = [];
    if (this.s.readsClosure.length > 0 && this.s.locals.has("$env") && this.s.capturedVars.size > 0) {
      const readsFromOuter = new Set(this.s.readsClosure);
      captures = allLocalCaptures.filter(n =>
        ctorRefs.has(n) && (readsFromOuter.has(n) || n === superVarName)
      );
    }
    // What the class extends and its computed field names are in this function's own environment, one set per evaluation of the class
    for (const name of this.envLocals) {
      if (ctorRefs.has(name) && !captures.includes(name)) captures.push(name);
    }
    return captures;
  }

  private emitPrototypeMethods(cls: IRClassDecl, hasSuperClass: boolean, superVarName: string, allLocalCaptures: string[]): void {
    if (cls.methods.length === 0) return;

    const { normalMethods, accessors } = this.separateAccessors(cls.methods);

    this.s.loadLocal(cls.name);
    this.s.w.emit(`ldstr "prototype"`);
    this.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);

    for (const method of normalMethods) {
      this.s.w.emit(`dup`);
      const onParent = (body: IRStatement[]) => hasSuperClass ? rewriteSuperCalls(body, superVarName) : body;
      const methodBody = onParent(method.body);
      const methodParams = inDefaults(method.params, onParent);
      const methodRefs = allLocalCaptures.length > 0 ? outerRefs(methodParams, methodBody) : new Set<string>();
      const methodCaptures = allLocalCaptures.filter(n => methodRefs.has(n) && (n !== superVarName || this.envLocals.has(n)));
      if (method.isComputed && method.computedKey) {
        this.s.expressions.emit(method.computedKey);
        this.s.expressions.emit({
          kind: "Function", name: method.name, params: methodParams,
          body: methodBody, isArrow: false, isGenerator: method.isGenerator ?? false,
          isAsync: method.isAsync ?? false, closureCaptures: methodCaptures, strategy: DYNAMIC,
        });
        this.s.emitSetPropNonEnumJSV();
      } else {
        this.s.w.emit(`ldstr "${escapeILString(method.name)}"`);
        this.s.expressions.emit({
          kind: "Function", name: method.name, params: methodParams,
          body: methodBody, isArrow: false, isGenerator: method.isGenerator ?? false,
          isAsync: method.isAsync ?? false, closureCaptures: methodCaptures, strategy: DYNAMIC,
        });
        this.s.emitSetPropNonEnum();
      }
    }

    this.emitAccessors(accessors, hasSuperClass, superVarName, allLocalCaptures, cls.name);
    this.s.w.emit(`pop`);
  }

  private emitAccessors(
    accessors: Map<string, { getter?: any; setter?: any }>,
    hasSuperClass: boolean, superVarName: string,
    allLocalCaptures: string[], className: string,
  ): void {
    for (const [name, acc] of accessors) {
      const isComputedAccessor = !!(acc.getter?.isComputed || acc.setter?.isComputed);
      const computedKey = acc.getter?.computedKey || acc.setter?.computedKey;

      this.s.loadLocal(className);
      this.s.w.emit(`ldstr "prototype"`);
      this.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);
      if (isComputedAccessor && computedKey) {
        this.s.expressions.emit(computedKey);
      } else {
        this.s.w.emit(`ldstr "${escapeILString(name)}"`);
      }

      for (const type of ["getter", "setter"] as const) {
        const accMethod = acc[type];
        if (accMethod) {
          const body = hasSuperClass ? rewriteSuperCalls(accMethod.body, superVarName) : accMethod.body;
          const refs = allLocalCaptures.length > 0 ? outerRefs(accMethod.params, body) : new Set<string>();
          const captures = allLocalCaptures.filter(n => refs.has(n) && (n !== superVarName || this.envLocals.has(n)));
          this.s.expressions.emit({
            kind: "Function", name: `${type === "getter" ? "get" : "set"} ${name}`,
            params: accMethod.params, body,
            isArrow: false, isGenerator: false, isAsync: false,
            closureCaptures: captures, strategy: DYNAMIC,
          });
        } else {
          this.s.emitLoadUndefined();
        }
      }

      if (isComputedAccessor && computedKey) {
        this.s.w.emit(`call void ${JSRT}::DefineAccessorJSV(${JSV}, ${JSV}, ${JSV}, ${JSV})`);
      } else {
        this.s.w.emit(`call void ${JSRT}::DefineAccessor(${JSV}, string, ${JSV}, ${JSV})`);
      }
    }
  }

  private emitStaticMembers(cls: IRClassDecl, superVarName: string, staticComputedKeyLocals?: Map<IRClassProperty, string>, allLocalCaptures: string[] = []): void {
    const capturesOf = (params: { name: string }[], body: any[]) => {
      const refs = allLocalCaptures.length > 0 ? outerRefs(params, body) : new Set<string>();
      return allLocalCaptures.filter(n => refs.has(n) && (n !== superVarName || this.envLocals.has(n)));
    };
    if (cls.staticMethods && cls.staticMethods.length > 0) {
      const { normalMethods: normalStatics, accessors: staticAccessors } = this.separateAccessors(cls.staticMethods);

      for (const sm of normalStatics) {
        this.s.loadLocal(cls.name);
        if (sm.isComputed && sm.computedKey) {
          this.s.expressions.emit(sm.computedKey);
          // Static computed property named "prototype" is a TypeError (ES §14.5.14)
          this.s.w.emit(`dup`);
          this.s.w.emit(`call string ${JSV}::ToStr(${JSV})`);
          this.s.w.emit(`ldstr "prototype"`);
          this.s.w.emit(`call bool [System.Runtime]System.String::op_Equality(string, string)`);
          const notProto = this.s.w.newLabel("NOT_PROTO");
          this.s.w.emit(`brfalse ${notProto}`);
          this.s.w.emit(`ldstr "Classes may not have a static property named 'prototype'"`);
          this.s.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.CilBinding.JSTypeError::.ctor(string)`);
          this.s.w.emit(`throw`);
          this.s.w.emit(`${notProto}:`);
        } else {
          this.s.w.emit(`ldstr "${escapeILString(sm.name)}"`);
        }
        const onParent = (body: IRStatement[]) => cls.superClass ? rewriteSuperStaticAccess(body, cls.name) : body;
        const smBody = onParent(sm.body);
        const smParams = inDefaults(sm.params, onParent);
        this.s.expressions.emit({
          kind: "Function", name: sm.name, params: smParams, body: smBody,
          isArrow: false, isGenerator: sm.isGenerator ?? false,
          isAsync: sm.isAsync ?? false, closureCaptures: capturesOf(smParams, smBody), strategy: DYNAMIC,
        });
        if (sm.isComputed && sm.computedKey) {
          this.s.emitSetPropNonEnumJSV();
        } else {
          this.s.emitSetPropNonEnum();
        }
      }

      for (const [name, acc] of staticAccessors) {
        const isComputedSAcc = !!(acc.getter?.isComputed || acc.setter?.isComputed);
        const computedSKey = acc.getter?.computedKey || acc.setter?.computedKey;
        this.s.loadLocal(cls.name);
        if (isComputedSAcc && computedSKey) {
          this.s.expressions.emit(computedSKey);
          // Static computed accessor named "prototype" is a TypeError
          this.s.w.emit(`dup`);
          this.s.w.emit(`call string ${JSV}::ToStr(${JSV})`);
          this.s.w.emit(`ldstr "prototype"`);
          this.s.w.emit(`call bool [System.Runtime]System.String::op_Equality(string, string)`);
          const notProtoAcc = this.s.w.newLabel("NOT_PROTO_ACC");
          this.s.w.emit(`brfalse ${notProtoAcc}`);
          this.s.w.emit(`ldstr "Classes may not have a static property named 'prototype'"`);
          this.s.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.CilBinding.JSTypeError::.ctor(string)`);
          this.s.w.emit(`throw`);
          this.s.w.emit(`${notProtoAcc}:`);
        } else {
          this.s.w.emit(`ldstr "${escapeILString(name)}"`);
        }
        for (const type of ["getter", "setter"] as const) {
          const accMethod = acc[type];
          if (accMethod) {
            const accBody = cls.superClass ? rewriteSuperStaticAccess(accMethod.body, cls.name) : accMethod.body;
            this.s.expressions.emit({
              kind: "Function", name: `${type === "getter" ? "get" : "set"} ${name}`,
              params: accMethod.params, body: accBody,
              isArrow: false, isGenerator: false, isAsync: false,
              closureCaptures: capturesOf(accMethod.params, accBody), strategy: DYNAMIC,
            });
          } else {
            this.s.emitLoadUndefined();
          }
        }
        if (isComputedSAcc && computedSKey) {
          this.s.w.emit(`call void ${JSRT}::DefineAccessorJSV(${JSV}, ${JSV}, ${JSV}, ${JSV})`);
        } else {
          this.s.w.emit(`call void ${JSRT}::DefineAccessor(${JSV}, string, ${JSV}, ${JSV})`);
        }
      }
    }

    if (cls.staticProperties && cls.staticProperties.length > 0) {
      for (const sp of cls.staticProperties) {
        if (sp.isBlock) {
          this.s.expressions.emit(sp.init!);
          this.s.w.emit(`pop`);
          continue;
        }
        this.s.loadLocal(cls.name);
        const precomputedKey = staticComputedKeyLocals?.get(sp);
        if (sp.isComputed && sp.computedKey) {
          if (precomputedKey) {
            this.s.loadLocal(precomputedKey);
          } else {
            this.s.expressions.emit(sp.computedKey);
          }
          // Static computed field named "prototype" is a TypeError (ES §14.5.14)
          this.s.w.emit(`dup`);
          this.s.w.emit(`call string ${JSV}::ToStr(${JSV})`);
          this.s.w.emit(`ldstr "prototype"`);
          this.s.w.emit(`call bool [System.Runtime]System.String::op_Equality(string, string)`);
          const notProtoField = this.s.w.newLabel("NOT_PROTO_F");
          this.s.w.emit(`brfalse ${notProtoField}`);
          this.s.w.emit(`ldstr "Classes may not have a static property named 'prototype'"`);
          this.s.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.CilBinding.JSTypeError::.ctor(string)`);
          this.s.w.emit(`throw`);
          this.s.w.emit(`${notProtoField}:`);
        } else {
          this.s.w.emit(`ldstr "${escapeILString(sp.name)}"`);
        }
        if (sp.init) {
          this.s.expressions.emit(sp.init);
        } else {
          this.s.emitLoadUndefined();
        }
        if (sp.isComputed && sp.computedKey) {
          this.s.emitSetPropJSVAndPop();
        } else {
          this.s.emitSetPropAndPop();
        }
      }
    }
  }

  private separateAccessors(methods: any[]): { normalMethods: any[]; accessors: Map<string, { getter?: any; setter?: any }> } {
    const accessors = new Map<string, { getter?: any; setter?: any }>();
    const normalMethods: any[] = [];
    for (const method of methods) {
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
    return { normalMethods, accessors };
  }
}
