/**
 * Syntax trees: what the compiler uses of TypeScript 7's API, under the names of the classic one where those are gone.
 *
 * TypeScript 7 parses in a native process. A tree arrives as one block of bytes per file, and its nodes are made from it as
 * they are visited.
 */

import * as ast from "typescript/ast";
import { API } from "typescript/sync";

export type * from "typescript/ast";

// Constants and not `export *`, which becomes a getter for each name: the lowering asks these questions millions of times
export const { SyntaxKind, NodeFlags, ScriptTarget } = ast;
export const {
  isArrayBindingPattern, isArrayLiteralExpression, isArrowFunction, isAsExpression, isAwaitExpression,
  isBinaryExpression, isBindingElement, isBlock, isBreakStatement, isCallExpression, isClassDeclaration,
  isClassExpression, isComputedPropertyName, isConditionalExpression, isConstructorDeclaration, isContinueStatement,
  isDefaultClause, isDeleteExpression, isDoStatement, isElementAccessExpression, isEmptyStatement, isEnumDeclaration,
  isExportAssignment, isExportDeclaration, isExpressionStatement, isForInStatement, isForOfStatement, isForStatement,
  isFunctionDeclaration, isFunctionExpression, isFunctionLike, isGetAccessorDeclaration, isIdentifier, isIfStatement,
  isImportClause, isImportDeclaration, isImportSpecifier, isInterfaceDeclaration, isIterationStatement,
  isLabeledStatement, isMetaProperty, isMethodDeclaration, isModuleBlock, isModuleDeclaration, isNamespaceExport,
  isNamespaceImport, isNewExpression, isNoSubstitutionTemplateLiteral, isNonNullExpression, isNumericLiteral,
  isObjectBindingPattern, isObjectLiteralExpression, isOptionalChain, isParenthesizedExpression,
  isPostfixUnaryExpression, isPrefixUnaryExpression, isPrivateIdentifier, isPropertyAccessExpression,
  isClassStaticBlockDeclaration, isPropertyAssignment, isPropertyDeclaration, isRegularExpressionLiteral, isReturnStatement, isSatisfiesExpression,
  isSetAccessorDeclaration, isShorthandPropertyAssignment, isSpreadAssignment, isSpreadElement, isStringLiteral,
  isSwitchStatement, isTaggedTemplateExpression, isTemplateExpression, isThrowStatement, isTryStatement,
  isTypeAliasDeclaration, isTypeOfExpression, isVariableDeclaration, isVariableDeclarationList, isVariableStatement,
  isTypeNode, isVoidExpression, isWhileStatement, isYieldExpression,
} = ast;
export const { isParameterDeclaration: isParameter, isClassLikeDeclaration: isClassLike, isTypeAssertion: isTypeAssertionExpression } = ast;

/** One native process serves every compile of this process, and ends with it */
let running: { folder: string; api: API } | undefined;
export function nativeApi(): API {
  const folder = process.cwd(); // the native process keeps the folder it starts in, and finds @types from there
  if (running?.folder === folder) return running.api;
  const api = new API({ cwd: folder });
  keepByteOrderMarks(api);
  running = { folder, api };
  return api;
}

/**
 * TypeScript 7.1.2 loses a U+FEFF at the start of a string literal: the decoder it reads texts with takes it for a byte order
 * mark. This gives an API or Program object, which hand theirs to the files they fetch, one that keeps it.
 */
export function keepByteOrderMarks(owner: object): void {
  const holder = owner as { decoder?: { decode(bytes: Uint8Array): string } };
  const { decoder } = holder;
  if (!decoder) throw new Error("This version of TypeScript reads texts in another way; check string literals that start with U+FEFF");
  const decode = (bytes: Uint8Array): string =>
    bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? "\uFEFF" + decode(bytes.subarray(3)) : decoder.decode(bytes);
  holder.decoder = { decode };
}

/** Parses a text on its own, outside a program, and passes the tree to `read` */
export function parsed<T>(fileName: string, text: string, read: (file: ast.SourceFile) => T): T {
  const retained = nativeApi().createSourceFile(fileName, text);
  try {
    return read(retained.sourceFile);
  } finally {
    retained.dispose();
  }
}

export function forEachChild<T>(node: ast.Node, visit: (child: ast.Node) => T | undefined): T | undefined {
  return node.forEachChild(visit as (child: ast.Node) => T);
}

export const isStringLiteralLike = (node: ast.Node): node is ast.StringLiteral | ast.NoSubstitutionTemplateLiteral =>
  node.kind === SyntaxKind.StringLiteral || node.kind === SyntaxKind.NoSubstitutionTemplateLiteral;

/**
 * The body of a function. For a function, a method or an arrow function with `@type` in its documentation comment TypeScript 7.1.2 answers
 * `body` with that type, or for an arrow function with the arrow, which its table of children leaves out, although the body is there too.
 */
export function bodyOf<T extends ast.Node>(fn: T): T extends { body?: infer B } ? B : ast.Node | undefined {
  let { body } = fn as { body?: ast.Node };
  if (body && (isTypeNode(body) || body.kind === SyntaxKind.EqualsGreaterThanToken)) fn.forEachChild(child => { body = child; }); // the last child
  return body as any;
}

/** A hole in an array; in an array pattern it is an element without a name, see bindsName */
export const isOmittedExpression = (node: ast.Node): node is ast.OmittedExpression => node.kind === SyntaxKind.OmittedExpression;

export type NamedBindingElement = ast.BindingElement & { readonly name: ast.BindingName };
/** False for a hole in an array pattern */
export const bindsName = (element: ast.BindingElement): element is NamedBindingElement => element.name !== undefined;

// In JavaScript the tree also has what a documentation comment says (@private, @type); that is not code
const modifiersOf = (node: ast.Node): readonly ast.ModifierLike[] | undefined =>
  (node as { modifiers?: readonly ast.ModifierLike[] }).modifiers?.filter(m => !(m.flags & NodeFlags.Reparsed));
export const getModifiers = (node: ast.Node): readonly ast.Modifier[] | undefined =>
  modifiersOf(node)?.filter((m): m is ast.Modifier => m.kind !== SyntaxKind.Decorator);
export const getDecorators = (node: ast.Node): readonly ast.Decorator[] | undefined =>
  modifiersOf(node)?.filter((m): m is ast.Decorator => m.kind === SyntaxKind.Decorator);
