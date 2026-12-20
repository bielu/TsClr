/**
 * AST-to-IR lowering: converts TypeScript AST nodes to TsClr-IR.
 * Uses the strategy pattern — each language feature is a separate lowerer.
 * Spec reference: 01-architecture.md §4, 04-ecmascript-semantics.md
 */

import * as ts from "../syntax";
import type {
  IRModule, IRStatement, IRExpression, IRImport, IRExport, IRParam, EmissionStrategy,
  SourceLocation,
} from "../ir/nodes";
import { CJS_EXPORTS, CJS_MODULE } from "../ir/nodes";
import type { StatementLowerer, ExpressionLowerer, LoweringContext } from "./lowerer";
import { DYNAMIC, hasStrictDirective } from "./lowerer";
import { TypeAnalyzer, type TypeSource } from "./type-analyzer";
import { lowerObjectDestructuringFromIdent, lowerArrayDestructuringFromIdent } from "./expressions/destructuring";

// Statement lowerers
import { variableStatementLowerer } from "./statements/variables";
import { functionDeclarationLowerer } from "./statements/functions";
import { classDeclarationLowerer } from "./statements/classes";
import { enumDeclarationLowerer } from "./statements/enums";
import { namespaceDeclarationLowerer } from "./statements/namespaces";
import {
  ifStatementLowerer, whileStatementLowerer, doWhileStatementLowerer,
  forStatementLowerer, forOfStatementLowerer, forInStatementLowerer,
  switchStatementLowerer, blockStatementLowerer,
  returnStatementLowerer, throwStatementLowerer, tryStatementLowerer,
  expressionStatementLowerer, breakStatementLowerer, continueStatementLowerer,
  labeledStatementLowerer,
} from "./statements/control-flow";

// Expression lowerers
import {
  stringLiteralLowerer, numericLiteralLowerer, booleanLiteralLowerer,
  nullLiteralLowerer, undefinedLowerer, identifierLowerer,
  thisLowerer, superLowerer, newTargetLowerer, templateExpressionLowerer, taggedTemplateExpressionLowerer,
} from "./expressions/literals";
import {
  binaryExpressionLowerer, prefixUnaryLowerer, postfixUnaryLowerer,
  typeOfLowerer, deleteLowerer, voidLowerer, conditionalLowerer, spreadLowerer,
} from "./expressions/operators";
import {
  propertyAccessLowerer, elementAccessLowerer,
  callExpressionLowerer, newExpressionLowerer,
} from "./expressions/access";
import {
  objectLiteralLowerer, arrayLiteralLowerer, functionExpressionLowerer,
} from "./expressions/collections";
import {
  asExpressionLowerer, nonNullLowerer, satisfiesLowerer, parenthesizedLowerer,
} from "./expressions/type-erasure";
import { regexLiteralLowerer } from "./expressions/regex";
import { awaitExpressionLowerer } from "./expressions/async";
import { bigintLiteralLowerer } from "./expressions/bigint";
import { yieldExpressionLowerer } from "./expressions/yield";
import { classExpressionLowerer } from "./expressions/class-expression";
import { dynamicImportLowerer, importMetaLowerer } from "./expressions/module-loading";

// === Statement lowerers registry (order matters — first match wins) ===
const STATEMENT_LOWERERS: StatementLowerer[] = [
  variableStatementLowerer,
  functionDeclarationLowerer,
  classDeclarationLowerer,
  enumDeclarationLowerer,
  namespaceDeclarationLowerer,
  labeledStatementLowerer,
  ifStatementLowerer,
  whileStatementLowerer,
  doWhileStatementLowerer,
  forStatementLowerer,
  forOfStatementLowerer,
  forInStatementLowerer,
  switchStatementLowerer,
  blockStatementLowerer,
  returnStatementLowerer,
  throwStatementLowerer,
  tryStatementLowerer,
  expressionStatementLowerer,
  breakStatementLowerer,
  continueStatementLowerer,
];

// === Expression lowerers registry (order matters — first match wins) ===
// Note: more specific matches (e.g. undefinedLowerer) must come before
// general ones (e.g. identifierLowerer) to avoid false matches.
const EXPRESSION_LOWERERS: ExpressionLowerer[] = [
  dynamicImportLowerer,
  importMetaLowerer,
  // Literals (specific before general)
  bigintLiteralLowerer,
  stringLiteralLowerer,
  numericLiteralLowerer,
  booleanLiteralLowerer,
  nullLiteralLowerer,
  undefinedLowerer,       // must be before identifierLowerer
  thisLowerer,
  superLowerer,
  newTargetLowerer,
  identifierLowerer,      // catch-all for identifiers

  // Operators
  binaryExpressionLowerer,
  prefixUnaryLowerer,
  postfixUnaryLowerer,
  typeOfLowerer,
  deleteLowerer,
  voidLowerer,
  conditionalLowerer,
  spreadLowerer,

  // Access & calls
  propertyAccessLowerer,
  elementAccessLowerer,
  callExpressionLowerer,
  newExpressionLowerer,

  // Collections, functions & classes
  objectLiteralLowerer,
  arrayLiteralLowerer,
  functionExpressionLowerer,
  classExpressionLowerer,
  taggedTemplateExpressionLowerer,
  templateExpressionLowerer,

  // Async & generators
  awaitExpressionLowerer,
  yieldExpressionLowerer,

  // Regex
  regexLiteralLowerer,

  // Type erasure (pass-through)
  parenthesizedLowerer,
  asExpressionLowerer,
  nonNullLowerer,
  satisfiesLowerer,
];

/** `declare ...` statements describe code that exists elsewhere */
function isAmbient(node: ts.Statement): boolean {
  return !!ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.DeclareKeyword);
}

// === Statements to skip (type-only, no runtime impact) ===
function isTypeOnlyStatement(node: ts.Statement): boolean {
  return isAmbient(node)
    || ts.isTypeAliasDeclaration(node)
    || ts.isInterfaceDeclaration(node)
    || ts.isImportDeclaration(node)
    || (ts.isExportDeclaration(node) && !!(node as ts.ExportDeclaration).isTypeOnly);
}

/**
 * Main AST-to-IR lowering orchestrator.
 * Implements LoweringContext so that individual lowerers can call back
 * for recursive lowering.
 */
/** The names a declaration binds: one, or those in a pattern */
function boundNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap(element => ts.bindsName(element) ? boundNames(element.name) : []);
}

export class AstToIR implements LoweringContext {
  private typeAnalyzer: TypeAnalyzer | null;
  private tmpCounter = 0;
  isStrictContext = false;
  isGeneratorContext = false;
  pendingStatements: any[] = [];

  constructor(types: TypeSource | null = null) {
    this.typeAnalyzer = types ? new TypeAnalyzer(types) : null;
  }

  getStrategy(node: ts.Node): EmissionStrategy {
    return this.typeAnalyzer?.strategyOf(node) ?? DYNAMIC;
  }

  tmpName(prefix: string): string {
    return `$${prefix}_${this.tmpCounter++}`;
  }

  // === Module-level entry point ===

  lowerSourceFile(sourceFile: ts.SourceFile, moduleName: string): IRModule {
    const imports: IRImport[] = [];
    const exports: IRExport[] = [];
    const body: IRStatement[] = [];

    // Detect CommonJS patterns (skip bundled files which use __modules/__require)
    const sourceText = sourceFile.text;
    const isBundled = sourceText.includes("var __modules") && sourceText.includes("function __require");
    const isCJS = !isBundled && (sourceText.includes("module.exports") ||
      (sourceText.includes("exports.") && !sourceText.includes("export ")) ||
      // One that only passes exports on
      (/\.c?js$/.test(sourceFile.fileName) && /\bexports\b/.test(sourceText) && !/^\s*(import|export)\b/m.test(sourceText)));

    if (isCJS) {
      // Inject: var module = { exports: {} };
      body.push({
        kind: "VarDecl",
        name: "module",
        declKind: "var",
        init: {
          kind: "ObjectLiteral",
          properties: [{
            key: "exports",
            value: { kind: "ObjectLiteral", properties: [], strategy: DYNAMIC },
            isComputed: false,
            isSpread: false,
          }],
          strategy: DYNAMIC,
        },
        strategy: DYNAMIC,
      });
      // Inject: var exports = module.exports;
      body.push({
        kind: "VarDecl",
        name: "exports",
        declKind: "var",
        init: {
          kind: "PropertyAccess",
          object: { kind: "Identifier", name: "module", binding: "local", strategy: DYNAMIC },
          property: "exports",
          strategy: DYNAMIC,
        },
        strategy: DYNAMIC,
      });
      // A variable named module is the parameter of the function Node wraps the file in, and does not change what is exported
      if (/\bmodule\s*=[^=]/.test(sourceText)) body.push({
        kind: "VarDecl", name: CJS_MODULE, declKind: "var", strategy: DYNAMIC,
        init: { kind: "Identifier", name: "module", binding: "local", strategy: DYNAMIC },
      });
    }

    // Determine module strict mode before lowering body
    const isModuleStrict = sourceFile.fileName.endsWith(".ts")
      || sourceFile.fileName.endsWith(".mjs")
      || sourceFile.statements.some(s => ts.isImportDeclaration(s) || ts.isExportDeclaration(s))
      || hasStrictDirective(sourceFile.statements);
    this.isStrictContext = isModuleStrict;

    for (const stmt of sourceFile.statements) {
      if (ts.isImportDeclaration(stmt)) {
        imports.push(this.lowerImport(stmt));
      } else if (ts.isExportDeclaration(stmt) && !stmt.isTypeOnly) {
        // ESM export declaration: export { X, Y as Z } or export { X } from './module'
        this.collectExportDeclaration(stmt, exports, imports);
      } else if (ts.isExportAssignment(stmt)) {
        // export default <expression> (or export = <expression>): evaluate it into
        // a module variable and export that as "default"
        const local = "$default_export";
        body.push({
          kind: "VarDecl", name: local, declKind: "const", strategy: DYNAMIC,
          init: this.lowerExpression(stmt.expression),
        });
        exports.push({ kind: "Export", local, exported: "default", isDefault: true });
      } else {
        const irStmt = this.lowerStatement(stmt);
        // Statements the lowering needs before this one, such as the value a class extends
        if (this.pendingStatements.length > 0) {
          body.push(...this.pendingStatements);
          this.pendingStatements = [];
        }
        if (irStmt) body.push(irStmt);
        this.collectExports(stmt, exports);
      }
    }

    // An ES module can mention module.exports, in a bundled CommonJS wrapper for one
    if (isCJS && exports.length === 0) {
      // Mark as CJS module — export module.exports as "default"
      // The emitter should read module.exports at the end of initialization
      // and register it as the module's export value.
      exports.push({
        kind: "Export",
        local: CJS_EXPORTS,
        exported: "default",
        isDefault: true,
      });
    }

    return { kind: "Module", name: moduleName, fileName: sourceFile.fileName, imports, exports, body, isStrict: isModuleStrict };
  }

  // === Strategy-based dispatch ===

  /** Extract source location from a TypeScript AST node */
  getLoc(node: ts.Node): SourceLocation | undefined {
    if (node.pos < 0) return undefined; // made by the lowering, not read from a file
    const sf = node.getSourceFile();
    const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart());
    return { file: sf.fileName, line: line + 1, column: character + 1 };
  }

  lowerStatement(node: ts.Statement): IRStatement | null {
    if (isTypeOnlyStatement(node)) return null;

    for (const lowerer of STATEMENT_LOWERERS) {
      if (lowerer.isMatch(node)) {
        const result = lowerer.lower(node, this);
        // Attach source location to all statements that support it
        if (result && "loc" in result && result.loc === undefined) {
          (result as any).loc = this.getLoc(node);
        } else if (result && !("loc" in result)) {
          // For statements that have loc? in their interface but lowerer didn't set it
          (result as any).loc = this.getLoc(node);
        }
        return result;
      }
    }

    // Empty statements (bare semicolons) and other no-ops
    if (ts.isEmptyStatement(node)) return null;

    throw new Error(`Unsupported statement: ${ts.SyntaxKind[node.kind]}`);
  }

  lowerExpression(node: ts.Expression): IRExpression {
    for (const lowerer of EXPRESSION_LOWERERS) {
      if (lowerer.isMatch(node)) {
        return lowerer.lower(node, this);
      }
    }

    throw new Error(`Unsupported expression: ${ts.SyntaxKind[node.kind]} in ${node.parent?.getText().slice(0, 200)}`);
  }

  // === Shared helpers (available to all lowerers via LoweringContext) ===

  lowerStatements(stmts: ts.NodeArray<ts.Statement>): IRStatement[] {
    const result: IRStatement[] = [];
    for (const s of stmts) {
      const ir = this.lowerStatement(s);
      // Flush any pending statements (from generator destructuring inlining)
      // These must be inserted BEFORE the statement that generated them
      if (this.pendingStatements.length > 0) {
        result.push(...this.pendingStatements);
        this.pendingStatements = [];
      }
      if (ir) result.push(ir);
    }
    return result;
  }

  lowerParams(params: ts.NodeArray<ts.ParameterDeclaration>): IRParam[] {
    const pattern = params.findIndex(isPattern);
    return params.map((p, i): IRParam => {
      if (p.initializer && pattern >= 0 && i > pattern) {
        return { name: isPattern(p) ? `$p${i}` : (p.name as ts.Identifier).text, defaultValue: null, hasDefaultInBody: true, isRest: false };
      }
      if (ts.isObjectBindingPattern(p.name) || ts.isArrayBindingPattern(p.name)) {
        return { name: `$p${i}`, defaultValue: p.initializer ? this.lowerExpression(p.initializer) : null, isRest: !!p.dotDotDotToken };
      }
      return {
        name: ts.isIdentifier(p.name) ? p.name.text : (p.name as ts.Identifier).text,
        defaultValue: p.initializer ? this.lowerExpression(p.initializer) : null,
        strategy: this.getStrategy(p.name),
        isRest: !!p.dotDotDotToken,
      };
    }).filter(p => p.name !== "this"); // a TypeScript declaration of the type of this, not a parameter
  }

  injectParamDestructuring(
    params: ts.NodeArray<ts.ParameterDeclaration>,
    body: IRStatement[],
  ): IRStatement[] {
    const injected: IRStatement[] = [];
    const pattern = params.findIndex(isPattern);
    for (let i = 0; i < params.length; i++) {
      const p = params[i];
      // A default value can use what the patterns before it declare
      if (p.initializer && pattern >= 0 && i > pattern) {
        const parameter = (): IRExpression => ({ kind: "Identifier", name: isPattern(p) ? `$p${i}` : (p.name as ts.Identifier).text, binding: "local", strategy: DYNAMIC });
        injected.push({
          kind: "If", else_: null,
          condition: { kind: "BinaryOp", op: "===", left: parameter(), right: { kind: "Literal", value: undefined, strategy: DYNAMIC }, strategy: DYNAMIC },
          then: { kind: "ExpressionStmt", expression: { kind: "Assignment", op: "=", target: parameter(), value: this.lowerExpression(p.initializer), strategy: DYNAMIC } },
        });
      }
      if (ts.isObjectBindingPattern(p.name)) {
        lowerObjectDestructuringFromIdent(p.name, `$p${i}`, "let", injected, this);
      } else if (ts.isArrayBindingPattern(p.name)) {
        lowerArrayDestructuringFromIdent(p.name, `$p${i}`, "let", injected, this);
      }
    }
    if (injected.length === 0) return body;
    return [...injected, ...body];
  }

  // === Import/export helpers (not part of strategy pattern — module-level only) ===

  private lowerImport(node: ts.ImportDeclaration): IRImport {
    const source = (node.moduleSpecifier as ts.StringLiteral).text;
    const bindings: IRImport["bindings"] = [];

    if (node.importClause) {
      if (node.importClause.name) {
        bindings.push({ local: node.importClause.name.text, imported: "default" });
      }
      if (node.importClause.namedBindings) {
        if (ts.isNamespaceImport(node.importClause.namedBindings)) {
          bindings.push({ local: node.importClause.namedBindings.name.text, imported: "*" });
        } else {
          for (const el of node.importClause.namedBindings.elements) {
            bindings.push({ local: el.name.text, imported: el.propertyName?.text ?? el.name.text });
          }
        }
      }
    }

    return { kind: "Import", source, bindings };
  }

  /** Handle `export { X, Y as Z }` and `export { X } from './module'` */
  private collectExportDeclaration(
    node: ts.ExportDeclaration,
    exports: IRExport[],
    imports: IRImport[],
  ): void {
    const from = node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : undefined;
    if (!node.exportClause) {
      if (from !== undefined) imports.push({ kind: "Import", source: from, bindings: [], star: true });
      return;
    }
    if (ts.isNamespaceExport(node.exportClause)) {
      const name = node.exportClause.name.text;
      imports.push({ kind: "Import", source: from!, bindings: [{ local: name, imported: "*" }] });
      exports.push({ kind: "Export", local: name, exported: name, isDefault: false });
      return;
    }

    // export { X } from './module' — re-export from another module
    if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const source = node.moduleSpecifier.text;
      const bindings: { local: string; imported: string }[] = [];
      for (const spec of node.exportClause.elements) {
        const exported = spec.name.text;
        const imported = spec.propertyName?.text ?? spec.name.text;
        bindings.push({ local: exported, imported });
      }
      imports.push({ kind: "Import", source, bindings });
      for (const spec of node.exportClause.elements) {
        const exported = spec.name.text;
        exports.push({ kind: "Export", local: exported, exported, isDefault: false });
      }
      return;
    }

    // export { X, Y as Z } — re-export local bindings
    for (const spec of node.exportClause.elements) {
      const local = spec.propertyName?.text ?? spec.name.text;
      const exported = spec.name.text;
      exports.push({ kind: "Export", local, exported, isDefault: false });
    }
  }

  private collectExports(node: ts.Statement, exports: IRExport[]): void {
    if (isAmbient(node)) return;
    const mods = ts.getModifiers(node);
    if (!mods?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) return;

    const isDefault = mods.some(m => m.kind === ts.SyntaxKind.DefaultKeyword);

    if (ts.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations) {
        for (const name of boundNames(decl.name)) exports.push({ kind: "Export", local: name, exported: name, isDefault: false });
      }
    } else if (ts.isFunctionDeclaration(node) && (node.name || isDefault) && node.body) {
      // Overload signatures have no body; only the implementation is exported
      const local = node.name?.text ?? "$default_export";
      exports.push({ kind: "Export", local, exported: isDefault ? "default" : local, isDefault });
    } else if (ts.isClassDeclaration(node) && (node.name || isDefault)) {
      const local = node.name?.text ?? "$default_export";
      exports.push({ kind: "Export", local, exported: isDefault ? "default" : local, isDefault });
    }
  }
}

/** Whether a parameter is taken apart: `({ a })`, `([a])` */
function isPattern(p: ts.ParameterDeclaration): boolean {
  return ts.isObjectBindingPattern(p.name) || ts.isArrayBindingPattern(p.name);
}
