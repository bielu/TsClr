/**
 * TsClr Compiler - compiles TypeScript/JavaScript to CIL (.il)
 *
 * Phase 1: Supports a subset of JS/TS:
 *   - console.log() with string literals, numbers, and expressions
 *   - Variable declarations (let, const, var)
 *   - Basic arithmetic expressions (+, -, *, /)
 *   - String concatenation
 *   - Basic if/else
 */

import * as ts from "typescript";
import {
  ILAssembly,
  ILClass,
  ILMethod,
  ILInstruction,
  IL,
} from "./il-emitter";

export class TsClrCompiler {
  private assembly: ILAssembly;
  private mainMethod: ILMethod;
  private mainClass: ILClass;
  private localVars: Map<string, { index: number; type: string }> = new Map();
  private labelCounter: number = 0;

  constructor(assemblyName: string) {
    this.assembly = new ILAssembly(assemblyName);
    this.mainClass = new ILClass("Program", "TsClr");
    this.mainMethod = new ILMethod("Main", {
      isStatic: true,
      isEntryPoint: true,
      returnType: "void",
      params: "string[] args",
    });
    this.mainClass.addMethod(this.mainMethod);
    this.assembly.addClass(this.mainClass);
  }

  compile(source: string, fileName: string = "input.ts"): string {
    const sourceFile = ts.createSourceFile(
      fileName,
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS
    );

    for (const statement of sourceFile.statements) {
      this.compileStatement(statement);
    }

    this.mainMethod.addInstruction(IL.ret());
    return this.assembly.emit();
  }

  private compileStatement(node: ts.Statement): void {
    if (ts.isExpressionStatement(node)) {
      this.compileExpressionStatement(node);
    } else if (ts.isVariableStatement(node)) {
      this.compileVariableStatement(node);
    } else if (ts.isIfStatement(node)) {
      this.compileIfStatement(node);
    } else if (ts.isBlock(node)) {
      for (const stmt of node.statements) {
        this.compileStatement(stmt);
      }
    } else {
      throw new Error(
        `Unsupported statement kind: ${ts.SyntaxKind[node.kind]}`
      );
    }
  }

  private compileExpressionStatement(node: ts.ExpressionStatement): void {
    const expr = node.expression;

    if (ts.isCallExpression(expr)) {
      this.compileCallExpression(expr, true);
    } else if (ts.isBinaryExpression(expr)) {
      // Assignment expression as statement
      if (expr.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        this.compileAssignment(expr);
      } else {
        // Expression result unused — compile and pop
        this.compileExpression(expr);
        this.mainMethod.addInstruction(IL.pop());
      }
    } else {
      // Any other expression as statement — compile and discard result
      this.compileExpression(expr);
      this.mainMethod.addInstruction(IL.pop());
    }
  }

  private compileCallExpression(
    node: ts.CallExpression,
    isStatement: boolean
  ): void {
    const callText = node.expression.getText();

    if (callText === "console.log") {
      this.compileConsoleLog(node);
    } else {
      throw new Error(`Unsupported function call: ${callText}`);
    }
  }

  private compileConsoleLog(node: ts.CallExpression): void {
    if (node.arguments.length === 0) {
      // console.log() with no args → empty line
      this.mainMethod.addInstruction(
        IL.call(
          "void",
          "[System.Console]System.Console::WriteLine",
          ""
        )
      );
      return;
    }

    if (node.arguments.length === 1) {
      const arg = node.arguments[0];
      const argType = this.inferExpressionType(arg);

      this.compileExpression(arg);

      if (argType === "string") {
        this.mainMethod.addInstruction(
          IL.call(
            "void",
            "[System.Console]System.Console::WriteLine",
            "string"
          )
        );
      } else if (argType === "int32") {
        this.mainMethod.addInstruction(
          IL.call(
            "void",
            "[System.Console]System.Console::WriteLine",
            "int32"
          )
        );
      } else if (argType === "float64") {
        this.mainMethod.addInstruction(
          IL.call(
            "void",
            "[System.Console]System.Console::WriteLine",
            "float64"
          )
        );
      } else if (argType === "bool") {
        this.mainMethod.addInstruction(
          IL.call(
            "void",
            "[System.Console]System.Console::WriteLine",
            "bool"
          )
        );
      } else if (argType === "object") {
        this.mainMethod.addInstruction(
          IL.call(
            "void",
            "[System.Console]System.Console::WriteLine",
            "object"
          )
        );
      }
      return;
    }

    // Multiple arguments: use String.Concat for simplicity
    // For now, concatenate with spaces like JS console.log does
    this.compileMultiArgConsoleLog(node);
  }

  private compileMultiArgConsoleLog(node: ts.CallExpression): void {
    // Build a concatenated string with spaces between arguments
    for (let i = 0; i < node.arguments.length; i++) {
      const arg = node.arguments[i];
      const argType = this.inferExpressionType(arg);

      this.compileExpression(arg);

      // Convert non-strings to string via boxing + ToString or Object overload
      if (argType === "int32") {
        this.mainMethod.addInstruction(
          IL.box("[System.Runtime]System.Int32")
        );
        this.mainMethod.addInstruction(
          IL.callvirt(
            "string",
            "[System.Runtime]System.Object::ToString",
            ""
          )
        );
      } else if (argType === "float64") {
        this.mainMethod.addInstruction(
          IL.box("[System.Runtime]System.Double")
        );
        this.mainMethod.addInstruction(
          IL.callvirt(
            "string",
            "[System.Runtime]System.Object::ToString",
            ""
          )
        );
      } else if (argType === "bool") {
        this.mainMethod.addInstruction(
          IL.box("[System.Runtime]System.Boolean")
        );
        this.mainMethod.addInstruction(
          IL.callvirt(
            "string",
            "[System.Runtime]System.Object::ToString",
            ""
          )
        );
      }

      if (i < node.arguments.length - 1) {
        this.mainMethod.addInstruction(IL.ldstr(" "));
        this.mainMethod.addInstruction(
          IL.call(
            "string",
            "[System.Runtime]System.String::Concat",
            "string, string"
          )
        );
      }
    }

    // Concat all pieces
    for (let i = 0; i < node.arguments.length - 2; i++) {
      this.mainMethod.addInstruction(
        IL.call(
          "string",
          "[System.Runtime]System.String::Concat",
          "string, string"
        )
      );
    }

    this.mainMethod.addInstruction(
      IL.call(
        "void",
        "[System.Console]System.Console::WriteLine",
        "string"
      )
    );
  }

  private compileVariableStatement(node: ts.VariableStatement): void {
    for (const decl of node.declarationList.declarations) {
      this.compileVariableDeclaration(decl);
    }
  }

  private compileVariableDeclaration(node: ts.VariableDeclaration): void {
    const name = node.name.getText();

    if (!node.initializer) {
      // Declare with default value
      const index = this.mainMethod.addLocal("object");
      this.localVars.set(name, { index, type: "object" });
      return;
    }

    const exprType = this.inferExpressionType(node.initializer);
    const ilType = this.tsTypeToILType(exprType);
    const index = this.mainMethod.addLocal(ilType);
    this.localVars.set(name, { index, type: exprType });

    this.compileExpression(node.initializer);
    this.mainMethod.addInstruction(IL.stloc(index));
  }

  private compileIfStatement(node: ts.IfStatement): void {
    const elseLabel = this.newLabel("IF_FALSE");
    const endLabel = this.newLabel("IF_END");

    // Compile condition
    this.compileExpression(node.expression);

    if (node.elseStatement) {
      this.mainMethod.addInstruction(IL.brfalse(elseLabel));
      this.compileStatement(node.thenStatement as ts.Statement);
      this.mainMethod.addInstruction(IL.br(endLabel));
      this.mainMethod.addInstruction(IL.label(elseLabel));
      this.compileStatement(node.elseStatement as ts.Statement);
      this.mainMethod.addInstruction(IL.label(endLabel));
    } else {
      this.mainMethod.addInstruction(IL.brfalse(endLabel));
      this.compileStatement(node.thenStatement as ts.Statement);
      this.mainMethod.addInstruction(IL.label(endLabel));
    }
  }

  private compileAssignment(node: ts.BinaryExpression): void {
    const name = node.left.getText();
    const varInfo = this.localVars.get(name);
    if (!varInfo) {
      throw new Error(`Undefined variable: ${name}`);
    }
    this.compileExpression(node.right);
    this.mainMethod.addInstruction(IL.stloc(varInfo.index));
  }

  private compileExpression(node: ts.Expression): void {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      this.mainMethod.addInstruction(IL.ldstr(node.text));
    } else if (ts.isNumericLiteral(node)) {
      const value = Number(node.text);
      if (Number.isInteger(value)) {
        this.mainMethod.addInstruction(IL.ldcI4(value));
      } else {
        this.mainMethod.addInstruction(IL.ldcR8(value));
      }
    } else if (node.kind === ts.SyntaxKind.TrueKeyword) {
      this.mainMethod.addInstruction(IL.ldcI4(1));
    } else if (node.kind === ts.SyntaxKind.FalseKeyword) {
      this.mainMethod.addInstruction(IL.ldcI4(0));
    } else if (ts.isIdentifier(node)) {
      this.compileIdentifier(node);
    } else if (ts.isBinaryExpression(node)) {
      this.compileBinaryExpression(node);
    } else if (ts.isParenthesizedExpression(node)) {
      this.compileExpression(node.expression);
    } else if (ts.isCallExpression(node)) {
      this.compileCallExpression(node, false);
    } else if (ts.isTemplateExpression(node)) {
      this.compileTemplateExpression(node);
    } else if (ts.isPrefixUnaryExpression(node)) {
      this.compilePrefixUnary(node);
    } else {
      throw new Error(
        `Unsupported expression kind: ${ts.SyntaxKind[node.kind]}`
      );
    }
  }

  private compileIdentifier(node: ts.Identifier): void {
    const name = node.text;
    const varInfo = this.localVars.get(name);
    if (!varInfo) {
      throw new Error(`Undefined variable: ${name}`);
    }
    this.mainMethod.addInstruction(IL.ldloc(varInfo.index));
  }

  private compileBinaryExpression(node: ts.BinaryExpression): void {
    const op = node.operatorToken.kind;

    // String concatenation: if either side is string and op is +
    if (
      op === ts.SyntaxKind.PlusToken &&
      (this.inferExpressionType(node.left) === "string" ||
        this.inferExpressionType(node.right) === "string")
    ) {
      this.compileStringConcat(node);
      return;
    }

    // Numeric arithmetic
    this.compileExpression(node.left);
    this.compileExpression(node.right);

    switch (op) {
      case ts.SyntaxKind.PlusToken:
        this.mainMethod.addInstruction(IL.add());
        break;
      case ts.SyntaxKind.MinusToken:
        this.mainMethod.addInstruction(IL.sub());
        break;
      case ts.SyntaxKind.AsteriskToken:
        this.mainMethod.addInstruction(IL.mul());
        break;
      case ts.SyntaxKind.SlashToken:
        this.mainMethod.addInstruction(IL.div());
        break;
      case ts.SyntaxKind.EqualsEqualsToken:
      case ts.SyntaxKind.EqualsEqualsEqualsToken:
        this.mainMethod.addInstruction(IL.ceq());
        break;
      case ts.SyntaxKind.GreaterThanToken:
        this.mainMethod.addInstruction(IL.cgt());
        break;
      case ts.SyntaxKind.LessThanToken:
        this.mainMethod.addInstruction(IL.clt());
        break;
      default:
        throw new Error(
          `Unsupported operator: ${ts.SyntaxKind[op]}`
        );
    }
  }

  private compileStringConcat(node: ts.BinaryExpression): void {
    this.compileExpressionAsString(node.left);
    this.compileExpressionAsString(node.right);
    this.mainMethod.addInstruction(
      IL.call(
        "string",
        "[System.Runtime]System.String::Concat",
        "string, string"
      )
    );
  }

  private compileExpressionAsString(node: ts.Expression): void {
    const type = this.inferExpressionType(node);

    if (type === "string") {
      this.compileExpression(node);
      return;
    }

    // Compile the value, box it, and call ToString
    this.compileExpression(node);

    if (type === "int32") {
      this.mainMethod.addInstruction(
        IL.box("[System.Runtime]System.Int32")
      );
    } else if (type === "float64") {
      this.mainMethod.addInstruction(
        IL.box("[System.Runtime]System.Double")
      );
    } else if (type === "bool") {
      this.mainMethod.addInstruction(
        IL.box("[System.Runtime]System.Boolean")
      );
    }

    this.mainMethod.addInstruction(
      IL.callvirt("string", "[System.Runtime]System.Object::ToString", "")
    );
  }

  private compileTemplateExpression(node: ts.TemplateExpression): void {
    // Compile head
    this.mainMethod.addInstruction(IL.ldstr(node.head.text));

    for (const span of node.templateSpans) {
      // Compile the expression as string
      this.compileExpressionAsString(span.expression);

      // Concat with accumulated string
      this.mainMethod.addInstruction(
        IL.call(
          "string",
          "[System.Runtime]System.String::Concat",
          "string, string"
        )
      );

      // Add the literal portion after the expression
      if (span.literal.text) {
        this.mainMethod.addInstruction(IL.ldstr(span.literal.text));
        this.mainMethod.addInstruction(
          IL.call(
            "string",
            "[System.Runtime]System.String::Concat",
            "string, string"
          )
        );
      }
    }
  }

  private compilePrefixUnary(node: ts.PrefixUnaryExpression): void {
    if (node.operator === ts.SyntaxKind.MinusToken) {
      // Negate: push 0, compile operand, subtract
      // Or for literals, just emit the negative value
      if (ts.isNumericLiteral(node.operand)) {
        const value = -Number(node.operand.text);
        if (Number.isInteger(value)) {
          this.mainMethod.addInstruction(IL.ldcI4(value));
        } else {
          this.mainMethod.addInstruction(IL.ldcR8(value));
        }
      } else {
        this.mainMethod.addInstruction(IL.ldcI4(0));
        this.compileExpression(node.operand);
        this.mainMethod.addInstruction(IL.sub());
      }
    } else if (node.operator === ts.SyntaxKind.ExclamationToken) {
      this.compileExpression(node.operand);
      this.mainMethod.addInstruction(IL.ldcI4(0));
      this.mainMethod.addInstruction(IL.ceq());
    } else {
      throw new Error(
        `Unsupported prefix operator: ${ts.SyntaxKind[node.operator]}`
      );
    }
  }

  private inferExpressionType(node: ts.Expression): string {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      return "string";
    }
    if (ts.isTemplateExpression(node)) {
      return "string";
    }
    if (ts.isNumericLiteral(node)) {
      const value = Number(node.getText());
      return Number.isInteger(value) ? "int32" : "float64";
    }
    if (
      node.kind === ts.SyntaxKind.TrueKeyword ||
      node.kind === ts.SyntaxKind.FalseKeyword
    ) {
      return "bool";
    }
    if (ts.isIdentifier(node)) {
      const varInfo = this.localVars.get(node.text);
      return varInfo?.type ?? "object";
    }
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (
        op === ts.SyntaxKind.EqualsEqualsToken ||
        op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
        op === ts.SyntaxKind.GreaterThanToken ||
        op === ts.SyntaxKind.LessThanToken
      ) {
        return "bool";
      }
      if (op === ts.SyntaxKind.PlusToken) {
        const leftType = this.inferExpressionType(node.left);
        const rightType = this.inferExpressionType(node.right);
        if (leftType === "string" || rightType === "string") return "string";
        if (leftType === "float64" || rightType === "float64") return "float64";
        return "int32";
      }
      const leftType = this.inferExpressionType(node.left);
      const rightType = this.inferExpressionType(node.right);
      if (leftType === "float64" || rightType === "float64") return "float64";
      return "int32";
    }
    if (ts.isParenthesizedExpression(node)) {
      return this.inferExpressionType(node.expression);
    }
    if (ts.isPrefixUnaryExpression(node)) {
      if (node.operator === ts.SyntaxKind.ExclamationToken) return "bool";
      return this.inferExpressionType(node.operand);
    }
    return "object";
  }

  private tsTypeToILType(type: string): string {
    switch (type) {
      case "string":
        return "string";
      case "int32":
        return "int32";
      case "float64":
        return "float64";
      case "bool":
        return "bool";
      default:
        return "object";
    }
  }

  private newLabel(prefix: string): string {
    return `${prefix}_${this.labelCounter++}`;
  }
}
