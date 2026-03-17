/**
 * AST-to-IR lowering: converts TypeScript AST nodes to TsClr-IR.
 * Spec reference: 01-architecture.md §4, 04-ecmascript-semantics.md
 */

import * as ts from "typescript";
import {
  type IRModule, type IRStatement, type IRExpression, type IRVarDecl,
  type IRFunctionDecl, type IRParam, type IRExpressionStmt, type IRReturn,
  type IRIf, type IRWhile, type IRDoWhile, type IRFor, type IRForOf,
  type IRBlock, type IRThrow, type IRTryCatchFinally, type IRBreak,
  type IRContinue, type IRImport, type IRExport, type IRClassDecl,
  type IRClassMethod, type IRClassProperty, type IRObjectProperty,
  type EmissionStrategy,
  DYNAMIC, STATIC_NUMBER, STATIC_STRING, STATIC_BOOL, STATIC_VOID,
} from "../ir/nodes";

export class AstToIR {
  private checker: ts.TypeChecker | null;

  constructor(checker: ts.TypeChecker | null = null) {
    this.checker = checker;
  }

  lowerSourceFile(sourceFile: ts.SourceFile, moduleName: string): IRModule {
    const imports: IRImport[] = [];
    const exports: IRExport[] = [];
    const body: IRStatement[] = [];

    for (const stmt of sourceFile.statements) {
      if (ts.isImportDeclaration(stmt)) {
        imports.push(this.lowerImport(stmt));
      } else {
        const irStmt = this.lowerStatement(stmt);
        if (irStmt) body.push(irStmt);
        this.collectExports(stmt, exports);
      }
    }

    return {
      kind: "Module",
      name: moduleName,
      fileName: sourceFile.fileName,
      imports,
      exports,
      body,
    };
  }

  // === Imports ===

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
            bindings.push({
              local: el.name.text,
              imported: el.propertyName?.text ?? el.name.text,
            });
          }
        }
      }
    }

    return { kind: "Import", source, bindings };
  }

  // === Exports ===

  private collectExports(node: ts.Statement, exports: IRExport[]): void {
    if (!ts.canHaveModifiers(node)) return;
    const mods = ts.getModifiers(node);
    if (!mods?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) return;

    const isDefault = mods.some(m => m.kind === ts.SyntaxKind.DefaultKeyword);

    if (ts.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) {
          exports.push({
            kind: "Export", local: decl.name.text,
            exported: isDefault ? "default" : decl.name.text, isDefault
          });
        }
      }
    } else if (ts.isFunctionDeclaration(node) && node.name) {
      exports.push({
        kind: "Export", local: node.name.text,
        exported: isDefault ? "default" : node.name.text, isDefault
      });
    } else if (ts.isClassDeclaration(node) && node.name) {
      exports.push({
        kind: "Export", local: node.name.text,
        exported: isDefault ? "default" : node.name.text, isDefault
      });
    }
  }

  // === Statements ===

  lowerStatement(node: ts.Statement): IRStatement | null {
    if (ts.isVariableStatement(node)) return this.lowerVariableStatement(node);
    if (ts.isFunctionDeclaration(node)) return this.lowerFunctionDeclaration(node);
    if (ts.isClassDeclaration(node)) return this.lowerClassDeclaration(node);
    if (ts.isExpressionStatement(node)) return this.lowerExpressionStatement(node);
    if (ts.isReturnStatement(node)) return this.lowerReturnStatement(node);
    if (ts.isIfStatement(node)) return this.lowerIfStatement(node);
    if (ts.isWhileStatement(node)) return this.lowerWhileStatement(node);
    if (ts.isDoStatement(node)) return this.lowerDoWhileStatement(node);
    if (ts.isForStatement(node)) return this.lowerForStatement(node);
    if (ts.isForOfStatement(node)) return this.lowerForOfStatement(node);
    if (ts.isBlock(node)) return this.lowerBlock(node);
    if (ts.isThrowStatement(node)) return this.lowerThrowStatement(node);
    if (ts.isTryStatement(node)) return this.lowerTryStatement(node);
    if (ts.isSwitchStatement(node)) return this.lowerSwitchStatement(node);
    if (ts.isBreakStatement(node)) return { kind: "Break", label: node.label?.text ?? null };
    if (ts.isContinueStatement(node)) return { kind: "Continue", label: node.label?.text ?? null };

    // Skip type-only statements
    if (ts.isTypeAliasDeclaration(node)) return null;
    if (ts.isInterfaceDeclaration(node)) return null;
    if (ts.isImportDeclaration(node)) return null;
    if (ts.isExportDeclaration(node)) return null;

    throw new Error(`Unsupported statement: ${ts.SyntaxKind[node.kind]}`);
  }

  private lowerVariableStatement(node: ts.VariableStatement): IRBlock {
    const stmts: IRStatement[] = [];
    const declKind = node.declarationList.flags & ts.NodeFlags.Let ? "let"
      : node.declarationList.flags & ts.NodeFlags.Const ? "const" : "var";

    for (const decl of node.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name)) {
        // TODO: destructuring
        continue;
      }
      const name = decl.name.text;
      const init = decl.initializer ? this.lowerExpression(decl.initializer) : null;
      const strategy = this.inferStrategy(decl.initializer ?? decl.name);

      stmts.push({
        kind: "VarDecl",
        name,
        declKind,
        init,
        strategy,
      } satisfies IRVarDecl);
    }

    return { kind: "Block", body: stmts };
  }

  private lowerFunctionDeclaration(node: ts.FunctionDeclaration): IRFunctionDecl {
    const name = node.name?.text ?? "<anonymous>";
    return {
      kind: "FunctionDecl",
      name,
      params: this.lowerParams(node.parameters),
      body: node.body ? this.lowerStatements(node.body.statements) : [],
      isArrow: false,
      isGenerator: !!node.asteriskToken,
      isAsync: !!node.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword),
      closureCaptures: [],
      strategy: DYNAMIC,
    };
  }

  private lowerClassDeclaration(node: ts.ClassDeclaration): IRClassDecl {
    const name = node.name?.text ?? "<anonymous>";
    let superClass: IRExpression | null = null;
    let ctor: IRFunctionDecl | null = null;
    const methods: IRClassMethod[] = [];
    const properties: IRClassProperty[] = [];
    const staticMethods: IRClassMethod[] = [];
    const staticProperties: IRClassProperty[] = [];

    // Heritage clause
    for (const clause of node.heritageClauses ?? []) {
      if (clause.token === ts.SyntaxKind.ExtendsKeyword && clause.types.length > 0) {
        superClass = this.lowerExpression(clause.types[0].expression);
      }
    }

    for (const member of node.members) {
      const isStatic = !!(ts.canHaveModifiers(member) && ts.getModifiers(member)?.some((m: ts.Modifier) => m.kind === ts.SyntaxKind.StaticKeyword));

      if (ts.isConstructorDeclaration(member)) {
        ctor = {
          kind: "FunctionDecl",
          name: "constructor",
          params: this.lowerParams(member.parameters),
          body: member.body ? this.lowerStatements(member.body.statements) : [],
          isArrow: false, isGenerator: false, isAsync: false,
          closureCaptures: [],
          strategy: DYNAMIC,
        };
      } else if (ts.isMethodDeclaration(member)) {
        const methodName = member.name.getText();
        const method: IRClassMethod = {
          name: methodName,
          params: this.lowerParams(member.parameters),
          body: member.body ? this.lowerStatements(member.body.statements) : [],
          isComputed: ts.isComputedPropertyName(member.name),
        };
        if (isStatic) staticMethods.push(method);
        else methods.push(method);
      } else if (ts.isPropertyDeclaration(member)) {
        const propName = member.name.getText();
        const prop: IRClassProperty = {
          name: propName,
          init: member.initializer ? this.lowerExpression(member.initializer) : null,
          isComputed: ts.isComputedPropertyName(member.name),
        };
        if (isStatic) staticProperties.push(prop);
        else properties.push(prop);
      }
    }

    return {
      kind: "ClassDecl",
      name,
      superClass,
      constructor: ctor,
      methods,
      properties,
      staticMethods,
      staticProperties,
    };
  }

  private lowerExpressionStatement(node: ts.ExpressionStatement): IRExpressionStmt {
    return { kind: "ExpressionStmt", expression: this.lowerExpression(node.expression) };
  }

  private lowerReturnStatement(node: ts.ReturnStatement): IRReturn {
    return { kind: "Return", value: node.expression ? this.lowerExpression(node.expression) : null };
  }

  private lowerIfStatement(node: ts.IfStatement): IRIf {
    return {
      kind: "If",
      condition: this.lowerExpression(node.expression),
      then: this.lowerStatement(node.thenStatement)!,
      else_: node.elseStatement ? this.lowerStatement(node.elseStatement) : null,
    };
  }

  private lowerWhileStatement(node: ts.WhileStatement): IRWhile {
    return {
      kind: "While",
      condition: this.lowerExpression(node.expression),
      body: this.lowerStatement(node.statement)!,
    };
  }

  private lowerDoWhileStatement(node: ts.DoStatement): IRDoWhile {
    return {
      kind: "DoWhile",
      condition: this.lowerExpression(node.expression),
      body: this.lowerStatement(node.statement)!,
    };
  }

  private lowerForStatement(node: ts.ForStatement): IRFor {
    let init: IRStatement | null = null;
    if (node.initializer) {
      if (ts.isVariableDeclarationList(node.initializer)) {
        const fake = ts.factory.createVariableStatement(undefined, node.initializer);
        init = this.lowerVariableStatement(fake as ts.VariableStatement);
      } else {
        init = { kind: "ExpressionStmt", expression: this.lowerExpression(node.initializer) };
      }
    }

    return {
      kind: "For",
      init,
      condition: node.condition ? this.lowerExpression(node.condition) : null,
      update: node.incrementor ? this.lowerExpression(node.incrementor) : null,
      body: this.lowerStatement(node.statement)!,
    };
  }

  private lowerForOfStatement(node: ts.ForOfStatement): IRForOf {
    let varName = "<forof>";
    if (ts.isVariableDeclarationList(node.initializer)) {
      const decl = node.initializer.declarations[0];
      if (ts.isIdentifier(decl.name)) varName = decl.name.text;
    }
    return {
      kind: "ForOf",
      variable: varName,
      iterable: this.lowerExpression(node.expression),
      body: this.lowerStatement(node.statement)!,
    };
  }

  private lowerSwitchStatement(node: ts.SwitchStatement): IRBlock {
    // Desugar switch to a series of if/else statements
    const discriminant = this.lowerExpression(node.expression);
    const tmpName = "$switch_" + Math.random().toString(36).slice(2, 6);
    const stmts: IRStatement[] = [];

    // Store discriminant in a temp
    stmts.push({
      kind: "VarDecl", name: tmpName, declKind: "const",
      init: discriminant, strategy: DYNAMIC,
    });

    // Build if/else chain from clauses
    let defaultBody: IRStatement[] | null = null;
    const cases: { test: IRExpression | null; body: IRStatement[] }[] = [];

    for (const clause of node.caseBlock.clauses) {
      const body = this.lowerStatements(clause.statements)
        .filter((s): s is IRStatement => s !== null);

      if (ts.isDefaultClause(clause)) {
        defaultBody = body;
      } else {
        cases.push({
          test: this.lowerExpression(clause.expression),
          body,
        });
      }
    }

    // Build nested if/else
    let current: IRStatement | null = defaultBody
      ? { kind: "Block" as const, body: defaultBody }
      : null;

    for (let i = cases.length - 1; i >= 0; i--) {
      const c = cases[i];
      current = {
        kind: "If" as const,
        condition: {
          kind: "BinaryOp" as const,
          op: "===",
          left: { kind: "Identifier" as const, name: tmpName, binding: "local" as const, strategy: DYNAMIC },
          right: c.test!,
          strategy: DYNAMIC,
        },
        then: { kind: "Block" as const, body: c.body },
        else_: current,
      };
    }

    if (current) stmts.push(current);
    return { kind: "Block", body: stmts };
  }

  private lowerBlock(node: ts.Block): IRBlock {
    return { kind: "Block", body: this.lowerStatements(node.statements) };
  }

  private lowerThrowStatement(node: ts.ThrowStatement): IRThrow {
    return { kind: "Throw", value: this.lowerExpression(node.expression!) };
  }

  private lowerTryStatement(node: ts.TryStatement): IRTryCatchFinally {
    return {
      kind: "TryCatchFinally",
      tryBlock: this.lowerStatements(node.tryBlock.statements),
      catchParam: node.catchClause?.variableDeclaration?.name
        ? (node.catchClause.variableDeclaration.name as ts.Identifier).text : null,
      catchBlock: node.catchClause
        ? this.lowerStatements(node.catchClause.block.statements) : null,
      finallyBlock: node.finallyBlock
        ? this.lowerStatements(node.finallyBlock.statements) : null,
    };
  }

  // === Expressions ===

  lowerExpression(node: ts.Expression): IRExpression {
    // Literals
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
      return { kind: "Literal", value: node.text, strategy: DYNAMIC };

    if (ts.isNumericLiteral(node))
      return { kind: "Literal", value: Number(node.text), strategy: DYNAMIC };

    if (node.kind === ts.SyntaxKind.TrueKeyword)
      return { kind: "Literal", value: true, strategy: DYNAMIC };
    if (node.kind === ts.SyntaxKind.FalseKeyword)
      return { kind: "Literal", value: false, strategy: DYNAMIC };
    if (node.kind === ts.SyntaxKind.NullKeyword)
      return { kind: "Literal", value: null, strategy: DYNAMIC };
    if (node.kind === ts.SyntaxKind.UndefinedKeyword || (ts.isIdentifier(node) && node.text === "undefined"))
      return { kind: "Literal", value: undefined, strategy: DYNAMIC };

    // Identifiers
    if (ts.isIdentifier(node))
      return { kind: "Identifier", name: node.text, binding: "local", strategy: DYNAMIC };

    // this
    if (node.kind === ts.SyntaxKind.ThisKeyword)
      return { kind: "Identifier", name: "this", binding: "local", strategy: DYNAMIC };

    // super
    if (node.kind === ts.SyntaxKind.SuperKeyword)
      return { kind: "Identifier", name: "super", binding: "local", strategy: DYNAMIC };

    // Binary
    if (ts.isBinaryExpression(node)) return this.lowerBinaryExpression(node);

    // Prefix unary
    if (ts.isPrefixUnaryExpression(node)) return this.lowerPrefixUnary(node);

    // Postfix unary
    if (ts.isPostfixUnaryExpression(node)) return this.lowerPostfixUnary(node);

    // Call
    if (ts.isCallExpression(node)) return this.lowerCallExpression(node);

    // New
    if (ts.isNewExpression(node)) return this.lowerNewExpression(node);

    // Property access
    if (ts.isPropertyAccessExpression(node))
      return {
        kind: "PropertyAccess",
        object: this.lowerExpression(node.expression),
        property: node.name.text,
        strategy: DYNAMIC,
      };

    // Element access
    if (ts.isElementAccessExpression(node))
      return {
        kind: "ElementAccess",
        object: this.lowerExpression(node.expression),
        index: this.lowerExpression(node.argumentExpression),
        strategy: DYNAMIC,
      };

    // Conditional (ternary)
    if (ts.isConditionalExpression(node))
      return {
        kind: "Conditional",
        condition: this.lowerExpression(node.condition),
        consequent: this.lowerExpression(node.whenTrue),
        alternate: this.lowerExpression(node.whenFalse),
        strategy: DYNAMIC,
      };

    // Parenthesized
    if (ts.isParenthesizedExpression(node))
      return this.lowerExpression(node.expression);

    // Template literal
    if (ts.isTemplateExpression(node)) {
      const quasis: string[] = [node.head.text];
      const expressions: IRExpression[] = [];
      for (const span of node.templateSpans) {
        expressions.push(this.lowerExpression(span.expression));
        quasis.push(span.literal.text);
      }
      return { kind: "TemplateLiteral", quasis, expressions, strategy: DYNAMIC };
    }

    // Object literal
    if (ts.isObjectLiteralExpression(node)) {
      const properties: IRObjectProperty[] = [];
      for (const prop of node.properties) {
        if (ts.isPropertyAssignment(prop)) {
          const key = ts.isComputedPropertyName(prop.name)
            ? this.lowerExpression(prop.name.expression)
            : prop.name.getText();
          properties.push({
            key,
            value: this.lowerExpression(prop.initializer),
            isComputed: ts.isComputedPropertyName(prop.name),
            isSpread: false,
          });
        } else if (ts.isShorthandPropertyAssignment(prop)) {
          properties.push({
            key: prop.name.text,
            value: { kind: "Identifier", name: prop.name.text, binding: "local", strategy: DYNAMIC },
            isComputed: false,
            isSpread: false,
          });
        } else if (ts.isMethodDeclaration(prop)) {
          // Method shorthand: { greet() { ... } }
          const name = prop.name.getText();
          const body = prop.body ? this.lowerStatements(prop.body.statements) : [];
          properties.push({
            key: name,
            value: {
              kind: "Function",
              name,
              params: this.lowerParams(prop.parameters),
              body,
              isArrow: false,
              isGenerator: !!prop.asteriskToken,
              isAsync: !!prop.modifiers?.some((m: ts.ModifierLike) => m.kind === ts.SyntaxKind.AsyncKeyword),
              closureCaptures: [],
              strategy: DYNAMIC,
            },
            isComputed: ts.isComputedPropertyName(prop.name),
            isSpread: false,
          });
        } else if (ts.isSpreadAssignment(prop)) {
          properties.push({
            key: "",
            value: this.lowerExpression(prop.expression),
            isComputed: false,
            isSpread: true,
          });
        }
      }
      return { kind: "ObjectLiteral", properties, strategy: DYNAMIC };
    }

    // Array literal
    if (ts.isArrayLiteralExpression(node)) {
      const elements = node.elements.map(el =>
        ts.isOmittedExpression(el) ? null : this.lowerExpression(el)
      );
      return { kind: "ArrayLiteral", elements, strategy: DYNAMIC };
    }

    // Function expression / arrow
    if (ts.isFunctionExpression(node) || ts.isArrowFunction(node)) {
      const body: IRStatement[] = [];
      if (ts.isBlock(node.body)) {
        body.push(...this.lowerStatements(node.body.statements));
      } else {
        // Arrow with expression body
        body.push({ kind: "Return", value: this.lowerExpression(node.body) });
      }
      return {
        kind: "Function",
        name: ts.isFunctionExpression(node) ? (node.name?.text ?? null) : null,
        params: this.lowerParams(node.parameters),
        body,
        isArrow: ts.isArrowFunction(node),
        isGenerator: !!node.asteriskToken,
        isAsync: !!node.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword),
        closureCaptures: [],
        strategy: DYNAMIC,
      };
    }

    // typeof
    if (ts.isTypeOfExpression(node))
      return { kind: "TypeOf", operand: this.lowerExpression(node.expression), strategy: DYNAMIC };

    // Spread
    if (ts.isSpreadElement(node))
      return { kind: "Spread", argument: this.lowerExpression(node.expression), strategy: DYNAMIC };

    // Type assertion (erase)
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node))
      return this.lowerExpression((node as ts.AsExpression).expression);

    // Non-null assertion (erase)
    if (ts.isNonNullExpression(node))
      return this.lowerExpression(node.expression);

    // Satisfies (erase)
    if (ts.isSatisfiesExpression(node))
      return this.lowerExpression(node.expression);

    throw new Error(`Unsupported expression: ${ts.SyntaxKind[node.kind]}`);
  }

  private lowerBinaryExpression(node: ts.BinaryExpression): IRExpression {
    const op = node.operatorToken;

    // Assignment
    if (op.kind === ts.SyntaxKind.EqualsToken ||
        op.kind === ts.SyntaxKind.PlusEqualsToken ||
        op.kind === ts.SyntaxKind.MinusEqualsToken ||
        op.kind === ts.SyntaxKind.AsteriskEqualsToken ||
        op.kind === ts.SyntaxKind.SlashEqualsToken ||
        op.kind === ts.SyntaxKind.PercentEqualsToken) {
      const opMap: Record<number, string> = {
        [ts.SyntaxKind.EqualsToken]: "=",
        [ts.SyntaxKind.PlusEqualsToken]: "+=",
        [ts.SyntaxKind.MinusEqualsToken]: "-=",
        [ts.SyntaxKind.AsteriskEqualsToken]: "*=",
        [ts.SyntaxKind.SlashEqualsToken]: "/=",
        [ts.SyntaxKind.PercentEqualsToken]: "%=",
      };
      return {
        kind: "Assignment",
        op: opMap[op.kind] as any,
        target: this.lowerExpression(node.left),
        value: this.lowerExpression(node.right),
        strategy: DYNAMIC,
      };
    }

    // Logical
    if (op.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
        op.kind === ts.SyntaxKind.BarBarToken ||
        op.kind === ts.SyntaxKind.QuestionQuestionToken) {
      const logicalOps: Record<number, "&&" | "||" | "??"> = {
        [ts.SyntaxKind.AmpersandAmpersandToken]: "&&",
        [ts.SyntaxKind.BarBarToken]: "||",
        [ts.SyntaxKind.QuestionQuestionToken]: "??",
      };
      return {
        kind: "Logical",
        op: logicalOps[op.kind],
        left: this.lowerExpression(node.left),
        right: this.lowerExpression(node.right),
        strategy: DYNAMIC,
      };
    }

    // instanceof
    if (op.kind === ts.SyntaxKind.InstanceOfKeyword) {
      return {
        kind: "InstanceOf",
        left: this.lowerExpression(node.left),
        right: this.lowerExpression(node.right),
        strategy: DYNAMIC,
      };
    }

    // Regular binary operators
    const binaryOps: Record<number, string> = {
      [ts.SyntaxKind.PlusToken]: "+",
      [ts.SyntaxKind.MinusToken]: "-",
      [ts.SyntaxKind.AsteriskToken]: "*",
      [ts.SyntaxKind.SlashToken]: "/",
      [ts.SyntaxKind.PercentToken]: "%",
      [ts.SyntaxKind.AsteriskAsteriskToken]: "**",
      [ts.SyntaxKind.AmpersandToken]: "&",
      [ts.SyntaxKind.BarToken]: "|",
      [ts.SyntaxKind.CaretToken]: "^",
      [ts.SyntaxKind.LessThanLessThanToken]: "<<",
      [ts.SyntaxKind.GreaterThanGreaterThanToken]: ">>",
      [ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken]: ">>>",
      [ts.SyntaxKind.EqualsEqualsToken]: "==",
      [ts.SyntaxKind.ExclamationEqualsToken]: "!=",
      [ts.SyntaxKind.EqualsEqualsEqualsToken]: "===",
      [ts.SyntaxKind.ExclamationEqualsEqualsToken]: "!==",
      [ts.SyntaxKind.LessThanToken]: "<",
      [ts.SyntaxKind.GreaterThanToken]: ">",
      [ts.SyntaxKind.LessThanEqualsToken]: "<=",
      [ts.SyntaxKind.GreaterThanEqualsToken]: ">=",
    };

    return {
      kind: "BinaryOp",
      op: binaryOps[op.kind] ?? op.getText(),
      left: this.lowerExpression(node.left),
      right: this.lowerExpression(node.right),
      strategy: DYNAMIC,
    };
  }

  private lowerPrefixUnary(node: ts.PrefixUnaryExpression): IRExpression {
    if (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken) {
      return {
        kind: "UpdateOp",
        op: node.operator === ts.SyntaxKind.PlusPlusToken ? "++" : "--",
        prefix: true,
        operand: this.lowerExpression(node.operand),
        strategy: DYNAMIC,
      };
    }
    const ops: Record<number, string> = {
      [ts.SyntaxKind.MinusToken]: "-",
      [ts.SyntaxKind.PlusToken]: "+",
      [ts.SyntaxKind.ExclamationToken]: "!",
      [ts.SyntaxKind.TildeToken]: "~",
    };
    return {
      kind: "UnaryOp",
      op: ops[node.operator] ?? "?",
      operand: this.lowerExpression(node.operand),
      strategy: DYNAMIC,
    };
  }

  private lowerPostfixUnary(node: ts.PostfixUnaryExpression): IRExpression {
    return {
      kind: "UpdateOp",
      op: node.operator === ts.SyntaxKind.PlusPlusToken ? "++" : "--",
      prefix: false,
      operand: this.lowerExpression(node.operand),
      strategy: DYNAMIC,
    };
  }

  private lowerCallExpression(node: ts.CallExpression): IRExpression {
    let callee = this.lowerExpression(node.expression);
    let thisArg: IRExpression | null = null;

    // Method call: obj.method() → callee is PropertyAccess, thisArg is obj
    if (callee.kind === "PropertyAccess") {
      thisArg = callee.object;
    }

    return {
      kind: "Call",
      callee,
      thisArg,
      args: node.arguments.map(a => this.lowerExpression(a)),
      strategy: DYNAMIC,
    };
  }

  private lowerNewExpression(node: ts.NewExpression): IRExpression {
    return {
      kind: "New",
      callee: this.lowerExpression(node.expression),
      args: node.arguments?.map(a => this.lowerExpression(a)) ?? [],
      strategy: DYNAMIC,
    };
  }

  // === Helpers ===

  private lowerParams(params: ts.NodeArray<ts.ParameterDeclaration>): IRParam[] {
    return params.map(p => ({
      name: ts.isIdentifier(p.name) ? p.name.text : p.name.getText(),
      defaultValue: p.initializer ? this.lowerExpression(p.initializer) : null,
      isRest: !!p.dotDotDotToken,
    }));
  }

  private lowerStatements(stmts: ts.NodeArray<ts.Statement>): IRStatement[] {
    const result: IRStatement[] = [];
    for (const s of stmts) {
      const ir = this.lowerStatement(s);
      if (ir) result.push(ir);
    }
    return result;
  }

  private inferStrategy(node: ts.Node): EmissionStrategy {
    // For MVP: everything is dynamic path
    // TODO: use TypeChecker to determine static paths
    return DYNAMIC;
  }
}
