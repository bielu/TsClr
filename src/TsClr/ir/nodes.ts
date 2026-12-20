/**
 * TsClr Intermediate Representation node types.
 * Spec reference: 01-architecture.md §4
 *
 * The IR is a lowered, typed AST that sits between the TypeScript AST and CIL emission.
 * Each expression is annotated with an emission strategy (static or dynamic path).
 */

// === Emission Strategy ===

export type EmissionMode = "static" | "dynamic";

export interface EmissionStrategy {
  mode: EmissionMode;
  clrType: string; // e.g., "float64", "string", "bool", "JSValue"
}

// Helpers
export const DYNAMIC: EmissionStrategy = { mode: "dynamic", clrType: "class [TsClr.Runtime]TsClr.Runtime.JSValue" };

// === Source Location ===
export interface SourceLocation {
  file: string;
  line: number;
  column: number;
}
export const STATIC_NUMBER: EmissionStrategy = { mode: "static", clrType: "float64" };
export const STATIC_STRING: EmissionStrategy = { mode: "static", clrType: "string" };
export const STATIC_BOOL: EmissionStrategy = { mode: "static", clrType: "bool" };
export const STATIC_INT: EmissionStrategy = { mode: "static", clrType: "int32" };
export const STATIC_VOID: EmissionStrategy = { mode: "static", clrType: "void" };

// === Module ===

export interface IRModule {
  kind: "Module";
  name: string;
  fileName: string;
  imports: IRImport[];
  exports: IRExport[];
  body: IRStatement[];
  isStrict: boolean;
  /** `require()` calls linked to modules of this compilation, by specifier */
  requires?: Map<string, { target: string; commonJs: boolean }>;
}

export interface IRImport {
  kind: "Import";
  source: string;
  bindings: IRImportBinding[];
  /** `export * from`: the bindings are filled in once every module is known */
  star?: boolean;
  /** Module of this compilation that the import was linked to */
  target?: string;
}

export interface IRImportBinding {
  local: string;
  imported: string; // "*" for namespace, "default" for default
}

/** The local name behind the default export of a CommonJS module: its module.exports */
export const CJS_EXPORTS = "$cjs_module_exports";
/** Holds `module` in a CommonJS module that declares a variable of that name */
export const CJS_MODULE = "$cjs_module";

export interface IRExport {
  kind: "Export";
  local: string;
  exported: string;
  isDefault: boolean;
}

// === Statements ===

export type IRStatement =
  | IRVarDecl
  | IRFunctionDecl
  | IRClassDecl
  | IRExpressionStmt
  | IRReturn
  | IRIf
  | IRWhile
  | IRDoWhile
  | IRFor
  | IRForOf
  | IRBlock
  | IRThrow
  | IRTryCatchFinally
  | IRBreak
  | IRContinue;

export interface IRVarDecl {
  kind: "VarDecl";
  name: string;
  declKind: "let" | "const" | "var";
  init: IRExpression | null;
  strategy: EmissionStrategy;
  /** If true, this variable is scoped to its enclosing block (let/const inside bare {}) */
  blockScoped?: boolean;
  loc?: SourceLocation;
}

export interface IRFunctionDecl {
  kind: "FunctionDecl";
  name: string;
  params: IRParam[];
  body: IRStatement[];
  isArrow: boolean;
  isGenerator: boolean;
  isAsync: boolean;
  isStrict?: boolean;
  closureCaptures: string[]; // names of captured variables
  strategy: EmissionStrategy;
  loc?: SourceLocation;
}

export interface IRParam {
  name: string;
  defaultValue: IRExpression | null;
  isRest: boolean;
  /** Its default value is worked out in the body, after the parameters before it are taken apart */
  hasDefaultInBody?: boolean;
  strategy?: EmissionStrategy;
}

export interface IRClassDecl {
  kind: "ClassDecl";
  name: string;
  superClass: IRExpression | null;
  constructor: IRFunctionDecl | null;
  methods: IRClassMethod[];
  properties: IRClassProperty[];
  staticMethods: IRClassMethod[];
  staticProperties: IRClassProperty[];
  /** Variables of the functions around the class that its field initializers read (they run in the constructor) */
  fieldCaptures?: string[];
  /** The same for what runs where the class is defined: the static fields and the class it extends */
  definitionCaptures?: string[];
  decorators?: IRExpression[];
}

export interface IRClassMethod {
  name: string;
  params: IRParam[];
  body: IRStatement[];
  isComputed: boolean;
  computedKey?: IRExpression | null;
  isGenerator?: boolean;
  isAsync?: boolean;
}

export interface IRClassProperty {
  name: string;
  init: IRExpression | null;
  isComputed: boolean;
  computedKey?: IRExpression | null;
  /** A `static { }` block among the static fields: init calls it, and its value is dropped */
  isBlock?: boolean;
}

export interface IRExpressionStmt {
  kind: "ExpressionStmt";
  expression: IRExpression;
  loc?: SourceLocation;
}

export interface IRReturn {
  kind: "Return";
  value: IRExpression | null;
  loc?: SourceLocation;
}

export interface IRIf {
  kind: "If";
  condition: IRExpression;
  then: IRStatement;
  else_: IRStatement | null;
  loc?: SourceLocation;
}

export interface IRWhile {
  kind: "While";
  condition: IRExpression;
  body: IRStatement;
  label?: string;
  loc?: SourceLocation;
}

export interface IRDoWhile {
  kind: "DoWhile";
  condition: IRExpression;
  body: IRStatement;
  label?: string;
  loc?: SourceLocation;
}

export interface IRFor {
  kind: "For";
  init: IRStatement | null;
  condition: IRExpression | null;
  update: IRExpression | null;
  body: IRStatement;
  label?: string;
  loc?: SourceLocation;
}

export interface IRForOf {
  kind: "ForOf";
  variable: string;
  iterable: IRExpression;
  body: IRStatement;
  label?: string;
  isAwait?: boolean;
  loc?: SourceLocation;
}

export interface IRBlock {
  kind: "Block";
  body: IRStatement[];
  /** Set for a lowered switch: unlabelled `break` jumps past this block */
  isBreakTarget?: boolean;
}

export interface IRThrow {
  kind: "Throw";
  value: IRExpression;
  loc?: SourceLocation;
}

export interface IRTryCatchFinally {
  kind: "TryCatchFinally";
  tryBlock: IRStatement[];
  catchParam: string | null;
  /** The variable gets any .NET exception, in a wrapper for $runtime_rethrow */
  catchesAny?: boolean;
  catchBlock: IRStatement[] | null;
  finallyBlock: IRStatement[] | null;
  loc?: SourceLocation;
}

export interface IRBreak {
  kind: "Break";
  label: string | null;
}

export interface IRContinue {
  kind: "Continue";
  label: string | null;
}

// === Expressions ===

export type IRExpression =
  | IRLiteral
  | IRIdentifier
  | IRBinaryOp
  | IRUnaryOp
  | IRUpdateOp
  | IRCall
  | IRNew
  | IRPropertyAccess
  | IRElementAccess
  | IRAssignment
  | IRConditional
  | IRLogical
  | IRObjectLiteral
  | IRArrayLiteral
  | IRFunction
  | IRTemplateLiteral
  | IRSpread
  | IRTypeOf
  | IRInstanceOf
  | IRBoxing
  | IRUnboxing;

export interface IRLiteral {
  kind: "Literal";
  value: string | number | boolean | null | undefined;
  strategy: EmissionStrategy;
}

export interface IRIdentifier {
  kind: "Identifier";
  name: string;
  binding: "local" | "closure" | "global" | "module";
  strategy: EmissionStrategy;
}

export interface IRBinaryOp {
  kind: "BinaryOp";
  op: string; // "+", "-", "*", "/", "%", "**", "&", "|", "^", "<<", ">>", ">>>", "===", "!==", "==", "!=", "<", ">", "<=", ">="
  left: IRExpression;
  right: IRExpression;
  strategy: EmissionStrategy;
}

export interface IRUnaryOp {
  kind: "UnaryOp";
  /** For the operator `hold`: the temporary that keeps the operand's value, read through an identifier of that name */
  heldAs?: string;
  op: string; // "-", "+", "!", "~", "void", "delete", "hold"
  operand: IRExpression;
  strategy: EmissionStrategy;
}

export interface IRUpdateOp {
  kind: "UpdateOp";
  op: "++" | "--";
  prefix: boolean;
  operand: IRExpression;
  strategy: EmissionStrategy;
}

export interface IRCall {
  kind: "Call";
  /** The callee's name is a parameter or local of an enclosing function */
  calleeIsShadowed?: boolean;
  callee: IRExpression;
  thisArg: IRExpression | null; // null for standalone calls
  args: IRExpression[];
  strategy: EmissionStrategy;
}

export interface IRNew {
  kind: "New";
  callee: IRExpression;
  args: IRExpression[];
  strategy: EmissionStrategy;
}

export interface IRPropertyAccess {
  kind: "PropertyAccess";
  object: IRExpression;
  property: string;
  strategy: EmissionStrategy;
}

export interface IRElementAccess {
  kind: "ElementAccess";
  object: IRExpression;
  index: IRExpression;
  strategy: EmissionStrategy;
}

export interface IRAssignment {
  kind: "Assignment";
  op: "=" | "+=" | "-=" | "*=" | "/=" | "%=";
  target: IRExpression; // must be Identifier, PropertyAccess, or ElementAccess
  value: IRExpression;
  strategy: EmissionStrategy;
}

export interface IRConditional {
  kind: "Conditional";
  condition: IRExpression;
  consequent: IRExpression;
  alternate: IRExpression;
  strategy: EmissionStrategy;
}

export interface IRLogical {
  kind: "Logical";
  op: "&&" | "||" | "??";
  left: IRExpression;
  right: IRExpression;
  strategy: EmissionStrategy;
}

export interface IRObjectLiteral {
  kind: "ObjectLiteral";
  properties: IRObjectProperty[];
  strategy: EmissionStrategy;
}

export interface IRObjectProperty {
  key: string | IRExpression; // string for static keys, expression for computed
  value: IRExpression;
  isComputed: boolean;
  isSpread: boolean;
  /** `__proto__: value`, which sets the prototype and defines no property */
  isPrototype?: boolean;
  computedKey?: IRExpression | null; // for computed getters/setters: the key expression
}

export interface IRArrayLiteral {
  kind: "ArrayLiteral";
  elements: (IRExpression | null)[]; // null for holes
  strategy: EmissionStrategy;
}

export interface IRFunction {
  kind: "Function";
  name: string | null;
  params: IRParam[];
  body: IRStatement[];
  isArrow: boolean;
  isGenerator: boolean;
  isAsync: boolean;
  isStrict?: boolean;
  closureCaptures: string[];
  strategy: EmissionStrategy;
}

export interface IRTemplateLiteral {
  kind: "TemplateLiteral";
  quasis: string[]; // the static text parts
  expressions: IRExpression[]; // the interpolated expressions
  strategy: EmissionStrategy;
}

export interface IRSpread {
  kind: "Spread";
  argument: IRExpression;
  strategy: EmissionStrategy;
}

export interface IRTypeOf {
  kind: "TypeOf";
  operand: IRExpression;
  strategy: EmissionStrategy;
}

export interface IRInstanceOf {
  kind: "InstanceOf";
  left: IRExpression;
  right: IRExpression;
  strategy: EmissionStrategy;
}

export interface IRBoxing {
  kind: "Boxing";
  inner: IRExpression;
  fromType: string; // CLR type to box from
  strategy: EmissionStrategy;
}

export interface IRUnboxing {
  kind: "Unboxing";
  inner: IRExpression;
  toType: string; // CLR type to unbox to
  strategy: EmissionStrategy;
}

/**
 * In `a.b()` the object `a` is one node at two places: the object of the callee and the receiver. Code that visits both sees
 * it twice, and twice as often again for each further call of a chain (`a.b().c()`), so it has to ask here first.
 */
export function sharesReceiver(call: IRCall): boolean {
  const { callee, thisArg } = call;
  return thisArg !== null && (callee.kind === "PropertyAccess" || callee.kind === "ElementAccess") && callee.object === thisArg;
}

/** What a call evaluates, each part once */
export function callParts(call: IRCall): IRExpression[] {
  return call.thisArg && !sharesReceiver(call) ? [call.callee, call.thisArg, ...call.args] : [call.callee, ...call.args];
}

/** The call with its parts rewritten. A receiver that was the callee's object stays that: the emitter evaluates it once only then. */
export function mapCall(call: IRCall, rewrite: (e: IRExpression) => IRExpression): IRCall {
  const callee = rewrite(call.callee);
  const thisArg = sharesReceiver(call) && (callee.kind === "PropertyAccess" || callee.kind === "ElementAccess") ? callee.object
    : call.thisArg && rewrite(call.thisArg);
  return { ...call, callee, thisArg, args: call.args.map(rewrite) };
}

/** The values of a node's fields, for code that visits nodes of any kind; a receiver shared with the callee is left out */
export function fieldValues(node: any): any[] {
  if (node.kind !== "Call" || !sharesReceiver(node)) return Object.values(node);
  return Object.entries(node).filter(([key]) => key !== "thisArg").map(([, value]) => value);
}
