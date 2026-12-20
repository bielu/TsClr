/**
 * Pre-pass: the errors of `let`, `const` and `class` that depend on when code runs. Reading one before its declaration has run
 * is a ReferenceError, and assigning to a constant is a TypeError.
 *
 * Nearly every use can be shown to come after the declaration, and those stay as they are: a text without any other use is
 * returned unchanged, so a program pays only for the uses in doubt. A variable with such a use is declared at the start of its
 * block with a value that stands for "not initialised", and the uses in doubt check for it.
 *
 * Left out: variables at the top level of a module, whose reads the emitter checks itself (moduleTDZVars), those of a switch,
 * parameters, names in a destructuring assignment, and patterns with a default value that is not a literal. They behave as before.
 */

import * as ts from "../syntax";

/** What a use does with the variable: read it, replace its value (`x = 1`), or both (`x += 1`, `x++`) */
type Access = "read" | "assign" | "update";

interface Use {
  name: string;
  node: ts.Node;
  scope: Scope;
  access: Access;
  /** For an assignment or update, the whole expression */
  whole?: ts.Node;
}

interface Variable {
  name: string;
  kind: "let" | "const" | "class" | "other";
  scope: Scope;
  /** The declaration that can be taken apart into a variable and an assignment, when it can */
  declaration?: ts.VariableDeclaration | ts.ClassDeclaration;
  /** Where the variable has its value */
  initialised: number;
  uses: Use[];
}

interface Scope {
  parent?: Scope;
  /** The function this scope is in, undefined at the top level */
  owner?: ts.Node;
  variables: Map<string, Variable>;
  /** The first statement after directives: declarations can be added before it */
  first?: ts.Node;
}

const { SyntaxKind } = ts;
const isFunction = (node: ts.Node): boolean => ts.isFunctionLike(node) || node.kind === SyntaxKind.ClassStaticBlockDeclaration;

/** The expression inside parentheses and type assertions */
function inner(node: ts.Node): ts.Node {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)
    || ts.isTypeAssertionExpression(node)) node = node.expression;
  return node;
}

class Analysis {
  readonly uses: Use[] = [];
  readonly variables: Variable[] = [];
  /** The variable that holds a function or class, by which a program gets at it */
  private readonly holders = new Map<ts.Node, Variable>();

  constructor(file: ts.SourceFile) {
    const top: Scope = { variables: new Map() };
    this.statements(file.statements, top);
    for (const use of this.uses) {
      for (let scope: Scope | undefined = use.scope; scope; scope = scope.parent) {
        const variable = scope.variables.get(use.name);
        if (variable) { variable.uses.push(use); break; }
      }
    }
  }

  private declare(scope: Scope, name: string, kind: Variable["kind"], initialised = 0, declaration?: Variable["declaration"]): Variable {
    const known = scope.variables.get(name);
    if (known) return known; // a function or var declared twice
    const variable: Variable = { name, kind, scope, declaration, initialised, uses: [] };
    scope.variables.set(name, variable);
    this.variables.push(variable);
    return variable;
  }

  private names(name: ts.BindingName, use: (id: ts.Identifier) => void): void {
    if (ts.isIdentifier(name)) use(name);
    else for (const element of name.elements) if (ts.bindsName(element)) this.names(element.name, use);
  }

  private functionScope(scope: Scope): Scope {
    while (scope.parent && scope.parent.owner === scope.owner) scope = scope.parent;
    return scope;
  }

  /** Declares what a list of statements declares, then visits them */
  private statements(list: readonly ts.Node[], scope: Scope, movable = scope.parent !== undefined): void {
    scope.first = list.find(s => !(ts.isExpressionStatement(s) && ts.isStringLiteral(s.expression)));
    for (const statement of list) {
      if (ts.isVariableStatement(statement)) {
        const ambient = !!ts.getModifiers(statement)?.length;
        this.variableList(statement.declarationList, scope, movable && !ambient);
      } else if (ts.isFunctionDeclaration(statement)) {
        if (statement.name) this.holders.set(statement, this.declare(scope, statement.name.text, "other"));
      } else if (ts.isClassDeclaration(statement) && statement.name) {
        const plain = movable && !statement.modifiers?.length;
        const variable = this.declare(scope, statement.name.text, plain ? "class" : "other", statement.end, plain ? statement : undefined);
        this.holders.set(statement, variable);
      } else if (ts.isImportDeclaration(statement)) {
        const clause = statement.importClause;
        if (clause?.name) this.declare(scope, clause.name.text, "other");
        const bindings = clause?.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings)) this.declare(scope, bindings.name.text, "other");
        else if (bindings) for (const element of bindings.elements) this.declare(scope, element.name.text, "other");
      } else if (ts.isEnumDeclaration(statement) || ts.isModuleDeclaration(statement) || statement.kind === SyntaxKind.ImportEqualsDeclaration) {
        const { name } = statement as ts.EnumDeclaration;
        if (ts.isIdentifier(name)) this.declare(scope, name.text, "other");
      }
    }
    for (const statement of list) this.visit(statement, scope);
  }

  private variableList(list: ts.VariableDeclarationList, scope: Scope, movable: boolean): void {
    const kind = list.flags & ts.NodeFlags.Const ? "const" : list.flags & ts.NodeFlags.Let ? "let" : "other";
    // `using` sets both flags; its variable is left alone
    const isUsing = (list.flags & ts.NodeFlags.BlockScoped) === (ts.NodeFlags.Const | ts.NodeFlags.Let);
    for (const declaration of list.declarations) {
      this.names(declaration.name, id => {
        if (kind === "other") { this.declare(this.functionScope(scope), id.text, "other"); return; }
        const { initializer } = declaration;
        const apart = movable && !isUsing && (id === declaration.name || isPlainPattern(declaration.name as ts.BindingPattern));
        const variable = this.declare(scope, id.text, isUsing ? "other" : kind, declaration.end, apart ? declaration : undefined);
        if (initializer && id === declaration.name && (isFunction(initializer) || ts.isClassExpression(initializer))) this.holders.set(initializer, variable);
      });
    }
  }

  private visitChildren(node: ts.Node, scope: Scope): void {
    ts.forEachChild(node, child => { this.visit(child, scope); return undefined; });
  }

  private nested(scope: Scope, owner = scope.owner): Scope {
    return { parent: scope, owner, variables: new Map() };
  }

  /** The name of a member is code only when it is computed */
  private memberName(name: ts.Node | undefined, scope: Scope): void {
    if (name && ts.isComputedPropertyName(name)) this.visit(name.expression, scope);
  }

  private bindingDefaults(name: ts.BindingName, scope: Scope): void {
    if (ts.isIdentifier(name)) return;
    for (const element of name.elements) {
      if (!ts.bindsName(element)) continue;
      this.memberName(element.propertyName, scope);
      if (element.initializer) this.visit(element.initializer, scope);
      this.bindingDefaults(element.name, scope);
    }
  }

  private visitFunction(node: any, scope: Scope): void {
    this.memberName(node.name, scope);
    for (const decorator of ts.getDecorators(node) ?? []) this.visit(decorator.expression, scope);
    const body = ts.bodyOf(node as ts.Node);
    if (!body) return;
    const own = this.nested(scope, node);
    if (ts.isFunctionExpression(node) && node.name) this.declare(own, node.name.text, "other");
    const parameters = node.parameters ?? [];
    for (const parameter of parameters) this.names(parameter.name, id => this.declare(own, id.text, "other"));
    for (const parameter of parameters) {
      for (const decorator of ts.getDecorators(parameter) ?? []) this.visit(decorator.expression, scope);
      this.bindingDefaults(parameter.name, own);
      if (parameter.initializer) this.visit(parameter.initializer, own);
    }
    if (ts.isBlock(body)) this.statements(body.statements, this.nested(own));
    else this.visit(body, own);
  }

  private visitClass(node: ts.ClassDeclaration | ts.ClassExpression, scope: Scope): void {
    for (const decorator of ts.getDecorators(node) ?? []) this.visit(decorator.expression, scope);
    const own = this.nested(scope);
    if (node.name) this.declare(own, node.name.text, "other");
    for (const clause of node.heritageClauses ?? []) {
      if (clause.token === SyntaxKind.ExtendsKeyword) for (const type of clause.types) this.visit((type as ts.ExpressionWithTypeArguments).expression, own);
    }
    for (const member of node.members) {
      if (ts.isPropertyDeclaration(member)) {
        this.memberName(member.name, own);
        for (const decorator of ts.getDecorators(member) ?? []) this.visit(decorator.expression, own);
        if (!member.initializer) continue;
        // A field gets its value when an object is made, a static one with the class
        const isStatic = ts.getModifiers(member)?.some(m => m.kind === SyntaxKind.StaticKeyword);
        this.visit(member.initializer, isStatic ? own : this.nested(own, member));
      } else this.visit(member, own);
    }
  }

  private use(node: ts.Identifier, scope: Scope, access: Access = "read", whole?: ts.Node): void {
    this.uses.push({ name: node.text, node, scope, access, whole });
  }

  /** What a destructuring assignment or a loop assigns to: the names in it are not read, and stay unchecked */
  private visitTarget(node: ts.Node, scope: Scope): void {
    node = inner(node);
    if (ts.isIdentifier(node)) return;
    if (ts.isBinaryExpression(node)) { // with a default value
      this.visitTarget(node.left, scope);
      this.visit(node.right, scope);
    } else if (ts.isSpreadElement(node) || ts.isSpreadAssignment(node)) this.visitTarget(node.expression, scope);
    else if (ts.isArrayLiteralExpression(node)) for (const element of node.elements) this.visitTarget(element, scope);
    else if (ts.isObjectLiteralExpression(node)) for (const property of node.properties) this.visitTarget(property, scope);
    else if (ts.isPropertyAssignment(node)) {
      this.memberName(node.name, scope);
      this.visitTarget(node.initializer, scope);
    } else if (ts.isShorthandPropertyAssignment(node)) {
      if (node.objectAssignmentInitializer) this.visit(node.objectAssignmentInitializer, scope);
    } else this.visit(node, scope);
  }

  private visit(node: ts.Node, scope: Scope): void {
    if (node.flags & ts.NodeFlags.Reparsed) return; // what a documentation comment says
    if (ts.isIdentifier(node)) return this.use(node, scope);
    if (isFunction(node)) return this.visitFunction(node, scope);
    if (ts.isClassLike(node)) return this.visitClass(node as ts.ClassDeclaration, scope);
    switch (node.kind) {
      case SyntaxKind.InterfaceDeclaration: case SyntaxKind.TypeAliasDeclaration: case SyntaxKind.ImportDeclaration:
      case SyntaxKind.ImportEqualsDeclaration: case SyntaxKind.ExportDeclaration: case SyntaxKind.MetaProperty:
      case SyntaxKind.BreakStatement: case SyntaxKind.ContinueStatement: case SyntaxKind.TypeParameter: case SyntaxKind.EnumDeclaration:
        return;
      case SyntaxKind.ExpressionWithTypeArguments:
        return this.visit((node as ts.ExpressionWithTypeArguments).expression, scope);
      case SyntaxKind.PropertyAccessExpression:
        return this.visit((node as ts.PropertyAccessExpression).expression, scope);
      case SyntaxKind.LabeledStatement:
        return this.visit((node as ts.LabeledStatement).statement, scope);
      case SyntaxKind.PropertyAssignment:
        this.memberName((node as ts.PropertyAssignment).name, scope);
        return this.visit((node as ts.PropertyAssignment).initializer, scope);
      case SyntaxKind.ShorthandPropertyAssignment: {
        const { name, objectAssignmentInitializer } = node as ts.ShorthandPropertyAssignment;
        this.use(name as ts.Identifier, scope, "read", node);
        if (objectAssignmentInitializer) this.visit(objectAssignmentInitializer, scope);
        return;
      }
      case SyntaxKind.Block:
        return this.statements((node as ts.Block).statements, this.nested(scope));
      case SyntaxKind.ModuleDeclaration: {
        const { body } = node as ts.ModuleDeclaration;
        // A function of its own when compiled, with exported names that are properties
        if (body && ts.isModuleBlock(body)) this.statements(body.statements, this.nested(scope, node), false);
        return;
      }
      case SyntaxKind.CaseBlock: {
        const clauses = (node as ts.CaseBlock).clauses;
        const own = this.nested(scope);
        for (const clause of clauses) if (!ts.isDefaultClause(clause)) this.visit(clause.expression, own);
        return this.statements(clauses.flatMap(clause => [...clause.statements]), own, false);
      }
      case SyntaxKind.CatchClause: {
        const { variableDeclaration, block } = node as ts.CatchClause;
        const own = this.nested(scope);
        if (variableDeclaration) {
          this.names(variableDeclaration.name, id => this.declare(own, id.text, "other"));
          this.bindingDefaults(variableDeclaration.name, own);
        }
        return this.visit(block, own);
      }
      case SyntaxKind.ForStatement: case SyntaxKind.ForInStatement: case SyntaxKind.ForOfStatement: {
        const own = this.nested(scope);
        const { initializer } = node as ts.ForStatement;
        if (initializer && ts.isVariableDeclarationList(initializer)) this.variableList(initializer, own, false);
        ts.forEachChild(node, child => {
          if (child === initializer && !ts.isForStatement(node) && !ts.isVariableDeclarationList(child)) this.visitTarget(child, own);
          else this.visit(child, own);
          return undefined;
        });
        return;
      }
      case SyntaxKind.VariableStatement:
        return this.visit((node as ts.VariableStatement).declarationList, scope);
      case SyntaxKind.VariableDeclarationList: {
        const list = node as ts.VariableDeclarationList;
        // a var in a statement of a block was not declared with the block
        if (!(list.flags & ts.NodeFlags.BlockScoped)) this.variableList(list, scope, false);
        for (const { name, initializer } of list.declarations) {
          this.bindingDefaults(name, scope);
          if (initializer) this.visit(initializer, scope);
        }
        return;
      }
      case SyntaxKind.BinaryExpression: {
        const { left, operatorToken, right } = node as ts.BinaryExpression;
        const target = inner(left);
        if (operatorToken.kind === SyntaxKind.EqualsToken && !ts.isIdentifier(target)) this.visitTarget(target, scope);
        else if (ts.isIdentifier(target) && isAssignment(operatorToken.kind)) {
          this.use(target, scope, operatorToken.kind === SyntaxKind.EqualsToken ? "assign" : "update", node);
        } else this.visit(left, scope);
        return this.visit(right, scope);
      }
      case SyntaxKind.PrefixUnaryExpression: case SyntaxKind.PostfixUnaryExpression: {
        const { operator, operand } = node as ts.PrefixUnaryExpression;
        const target = inner(operand);
        if (ts.isIdentifier(target) && (operator === SyntaxKind.PlusPlusToken || operator === SyntaxKind.MinusMinusToken)) {
          return this.use(target, scope, "update", node);
        }
        return this.visit(operand, scope);
      }
    }
    if (ts.isTypeNode(node)) return;
    this.visitChildren(node, scope);
  }

  /**
   * The earliest place in the text of the variable's block from which a use can run. A use in a function runs when the function is
   * called, which takes a use of what holds it; one that is passed on may be called at once.
   */
  earliest(use: Use, variable: Variable, seen = new Set<Variable>()): number {
    const own = variable.scope.owner;
    if (use.scope.owner === own) return use.node.getStart();
    // the function directly in that of the variable which contains the use
    let scope: Scope | undefined = use.scope;
    while (scope && scope.parent?.owner !== own) scope = scope.parent;
    while (scope && scope.owner === own) scope = scope.parent;
    let holding = scope?.owner;
    // a method or field runs no earlier than something has the class
    if (holding && !this.holders.has(holding) && holding.parent && ts.isClassLike(holding.parent)) holding = holding.parent;
    if (!holding) return 0;
    const holder = this.holders.get(holding);
    if (!holder) return holding.getStart();
    if (seen.has(holder)) return Infinity; // only used by itself so far
    seen.add(holder);
    return Math.min(Infinity, ...holder.uses.map(other => {
      const inScope = this.sameOwner(other, variable);
      return inScope ? this.earliest(other, variable, seen) : 0;
    }));
  }

  /** Whether a use lies in the function of the variable or in one inside it */
  private sameOwner(use: Use, variable: Variable): boolean {
    for (let scope: Scope | undefined = use.scope; scope; scope = scope.parent) if (scope === variable.scope) return true;
    return false;
  }
}

/** Whether the names of a pattern can be changed: no default value uses one of them, or is a function that gets its name from one */
function isPlainPattern(pattern: ts.BindingPattern): boolean {
  return pattern.elements.every(element => !ts.bindsName(element) || (!element.initializer || isConstant(element.initializer))
    && (ts.isIdentifier(element.name) || isPlainPattern(element.name)));
}

/** A literal, also an empty object or array */
function isConstant(node: ts.Node): boolean {
  if (ts.isObjectLiteralExpression(node)) return node.properties.length === 0;
  if (ts.isArrayLiteralExpression(node)) return node.elements.length === 0;
  return ts.isStringLiteralLike(node) || ts.isNumericLiteral(node) || ts.isAsExpression(node) && isConstant(node.expression)
    || [SyntaxKind.TrueKeyword, SyntaxKind.FalseKeyword, SyntaxKind.NullKeyword].includes(node.kind);
}

function isAssignment(operator: number): boolean {
  return operator >= SyntaxKind.FirstAssignment && operator <= SyntaxKind.LastAssignment;
}

/**
 * Text to put in place of a range; an empty range inserts. At one place, what closes an expression comes first, the innermost one
 * before the others, then new statements, then what opens an expression, the outermost first.
 */
interface Edit { from: number; to: number; text: string; phase: "close" | "statement" | "open"; around: ts.Node }

function rewrite(file: ts.SourceFile, source: string): string {
  const analysis = new Analysis(file);
  const edits: Edit[] = [];
  const open = (around: ts.Node, from: number, to: number, text: string) => { edits.push({ from, to, text, phase: "open", around }); };
  const close = (around: ts.Node, text: string, from = around.end) => { edits.push({ from, to: around.end, text, phase: "close", around }); };
  const statement = (around: ts.Node, at: number, text: string) => { edits.push({ from: at, to: at, text, phase: "statement", around }); };

  for (const variable of analysis.variables) {
    if (variable.kind === "const") for (const use of variable.uses) if (use.access !== "read") assignToConstant(use);
  }

  // Declarations with a use in doubt; the names of one pattern go together
  const moved = new Set<ts.Node>();
  for (const variable of analysis.variables) {
    if (!variable.declaration) continue;
    for (const use of variable.uses) {
      if (analysis.earliest(use, variable) >= variable.initialised) continue;
      moved.add(variable.declaration);
      if (variable.kind !== "const" || use.access === "read") check(use);
    }
  }
  const lists = new Set<ts.VariableDeclarationList>();
  for (const { declaration, scope, name } of analysis.variables) {
    if (!declaration || !moved.has(declaration)) continue;
    statement(scope.first!, scope.first!.getStart(), `let ${name} = $runtime_uninitialized(); `);
    if (ts.isClassDeclaration(declaration)) {
      statement(declaration, declaration.getStart(), `${name} = `);
      close(declaration, ";");
    } else lists.add(declaration.parent as ts.VariableDeclarationList);
  }
  for (const list of lists) takeApart(list);

  return edits.length === 0 ? source : apply(source, edits);

  function assignToConstant({ name, whole }: Use): void {
    if (!ts.isBinaryExpression(whole!)) { open(whole!, whole!.getStart(), whole!.end, `$runtime_assignedToConstant(${name})`); return; }
    const { operatorToken: { kind }, right } = whole;
    const before = LOGICAL.has(kind) ? `${name} ${LOGICAL.get(kind)} $runtime_assignedToConstant(`
      : `$runtime_assignedToConstant(${kind === SyntaxKind.EqualsToken ? "" : name + ", "}`;
    open(whole, whole.getStart(), right.getStart(), before);
    close(whole, ")");
  }

  function check({ name, node, whole, access }: Use): void {
    if (access === "read") {
      const checked = `$runtime_initialized(${name}, "${name}")`;
      open(node, node.getStart(), node.end, whole ? `${name}: ${checked}` : isConstructed(node) ? `(${checked})` : checked);
    } else if (access === "update") {
      open(whole!, whole!.getStart(), whole!.getStart(), `$runtime_initialized(${name}, "${name}", `);
      close(whole!, ")");
    } else {
      // the value is worked out first
      const at = (whole as ts.BinaryExpression).right.getStart();
      open(whole!, at, at, "$runtime_assigned(");
      close(whole!, `, ${name}, "${name}")`);
    }
  }

  /** const a = 1, { b } = c; with some of the names declared before becomes a statement for each */
  function takeApart(list: ts.VariableDeclarationList): void {
    const keyword = list.flags & ts.NodeFlags.Const ? "const " : "let ";
    let from = list.getStart();
    for (const declaration of list.declarations) {
      const { name, initializer } = declaration;
      const isMoved = moved.has(declaration), isPattern = !ts.isIdentifier(name);
      open(declaration, from, name.getStart(), (from === list.getStart() ? "" : "; ") + (isMoved && !isPattern ? "" : keyword));
      from = declaration.end;
      if (!isMoved) continue;
      if (isPattern) close(declaration, renamed(name));
      else if (initializer) open(declaration, name.end, initializer.getStart(), " = ");
      else close(declaration, " = void 0", name.end);
    }
    if (source[list.end] !== ";") close(list, ";");
  }

  /** The pattern stays a declaration, of other names, whose values the statements returned here pass on */
  function renamed(pattern: ts.BindingPattern): string {
    let assignments = "";
    for (const element of pattern.elements) {
      if (!ts.bindsName(element)) continue;
      const { name } = element;
      if (!ts.isIdentifier(name)) { assignments += renamed(name); continue; }
      const isShort = ts.isObjectBindingPattern(pattern) && !element.propertyName && !element.dotDotDotToken;
      open(name, name.getStart(), name.end, `${isShort ? name.text + ": " : ""}${name.text}$declared`);
      assignments += `; ${name.text} = ${name.text}$declared`;
    }
    return assignments;
  }
}

const LOGICAL = new Map<number, string>([
  [SyntaxKind.BarBarEqualsToken, "||"], [SyntaxKind.AmpersandAmpersandEqualsToken, "&&"], [SyntaxKind.QuestionQuestionEqualsToken, "??"]]);

/** Whether a name is in what `new` is applied to, where a call would end it: new f(x)() */
function isConstructed(node: ts.Node): boolean {
  while (node.parent && (ts.isPropertyAccessExpression(node.parent) || ts.isElementAccessExpression(node.parent)) && node.parent.expression === node) node = node.parent;
  return !!node.parent && ts.isNewExpression(node.parent) && node.parent.expression === node;
}

const PHASES: Edit["phase"][] = ["close", "statement", "open"];

function apply(source: string, edits: Edit[]): string {
  edits.sort((a, b) => a.from - b.from || PHASES.indexOf(a.phase) - PHASES.indexOf(b.phase)
    || (a.phase === "close" ? b.around.pos - a.around.pos : a.phase === "open" ? b.around.end - a.around.end || a.around.pos - b.around.pos : 0));
  let result = "", at = 0;
  for (const { from, to, text } of edits) {
    if (from < at) throw new Error(`Overlapping changes at ${from}`);
    result += source.slice(at, from) + text;
    at = to;
  }
  return result + source.slice(at);
}

/** The text with the checks that some uses of its variables need, or the text itself when none do */
export function checkEarlyAccess(fileName: string, source: string): string {
  if (/\.d\.[cm]?ts$|x$/.test(fileName) || !/\b(?:let|const|class)\b/.test(source)) return source;
  return ts.parsed(fileName, source, file => rewrite(file, source));
}
