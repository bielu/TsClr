/**
 * Block-scope renaming utilities.
 * Handles let/const variable scoping by renaming declarations and references
 * to unique names within their block scope.
 */

import type { IRStatement } from "../../ir/nodes";
import { fieldValues } from "../../ir/nodes";

let blockScopeCounter = 0;

/**
 * Rename let/const VarDecls inside bare blocks to unique names,
 * and update all Identifier references within the block to match.
 */
export function markBlockScoped(stmt: IRStatement): void {
  if (stmt.kind !== "Block") return;
  const scopeId = blockScopeCounter++;
  const renames = new Map<string, string>();

  for (const s of stmt.body) {
    collectBlockScopedDecls(s, scopeId, renames);
  }

  if (renames.size > 0) {
    for (const s of stmt.body) {
      renameRefsInStmt(s, renames);
    }
  }
}

function collectBlockScopedDecls(stmt: IRStatement, scopeId: number, renames: Map<string, string>): void {
  if (stmt.kind === "VarDecl" && (stmt.declKind === "let" || stmt.declKind === "const")) {
    const newName = `${stmt.name}$b${scopeId}`;
    renames.set(stmt.name, newName);
    stmt.name = newName;
    stmt.blockScoped = true;
  } else if (stmt.kind === "Block") {
    for (const s of stmt.body) {
      if (s.kind === "VarDecl" && (s.declKind === "let" || s.declKind === "const")) {
        const newName = `${s.name}$b${scopeId}`;
        renames.set(s.name, newName);
        s.name = newName;
        s.blockScoped = true;
      }
    }
  }
}

export function renameRefsInStmt(stmt: IRStatement, renames: Map<string, string>): void {
  if (!stmt) return;
  switch (stmt.kind) {
    case "ExpressionStmt": renameRefsInExpr(stmt.expression, renames); break;
    case "Return": if (stmt.value) renameRefsInExpr(stmt.value, renames); break;
    case "VarDecl": if (stmt.init) renameRefsInExpr(stmt.init, renames); break;
    case "Block": for (const s of stmt.body) renameRefsInStmt(s, renames); break;
    case "If":
      renameRefsInExpr(stmt.condition, renames);
      renameRefsInStmt(stmt.then, renames);
      if (stmt.else_) renameRefsInStmt(stmt.else_, renames);
      break;
    case "While": case "DoWhile":
      renameRefsInExpr(stmt.condition, renames);
      renameRefsInStmt(stmt.body, renames);
      break;
    case "For":
      if (stmt.init) renameRefsInStmt(stmt.init, renames);
      if (stmt.condition) renameRefsInExpr(stmt.condition, renames);
      if (stmt.update) renameRefsInExpr(stmt.update, renames);
      renameRefsInStmt(stmt.body, renames);
      break;
    case "ForOf":
      renameRefsInExpr(stmt.iterable, renames);
      renameRefsInStmt(stmt.body, renames);
      break;
    case "Throw": renameRefsInExpr(stmt.value, renames); break;
    case "TryCatchFinally":
      for (const s of stmt.tryBlock) renameRefsInStmt(s, renames);
      if (stmt.catchBlock) for (const s of stmt.catchBlock) renameRefsInStmt(s, renames);
      if (stmt.finallyBlock) for (const s of stmt.finallyBlock) renameRefsInStmt(s, renames);
      break;
    case "FunctionDecl": {
      // Rename closureCaptures first
      for (let i = 0; i < stmt.closureCaptures.length; i++) {
        if (renames.has(stmt.closureCaptures[i])) {
          stmt.closureCaptures[i] = renames.get(stmt.closureCaptures[i])!;
        }
      }
      // Filter out renames that match function parameter names (they're local)
      const paramNames = new Set((stmt.params ?? []).map((p: any) => p.name));
      const filteredRenames = paramNames.size > 0
        ? new Map([...renames].filter(([k]) => !paramNames.has(k)))
        : renames;
      if (filteredRenames.size > 0) {
        for (const s of stmt.body) renameRefsInStmt(s, filteredRenames);
      }
      break;
    }
  }
}

export function renameRefsInExpr(expr: any, renames: Map<string, string>): void {
  if (!expr) return;
  if (expr.kind === "Identifier" && renames.has(expr.name)) {
    expr.name = renames.get(expr.name)!;
    return;
  }
  // Handle Function expressions: rename closureCaptures but DON'T rename
  // identifiers inside the body that shadow the renamed variable with a parameter
  if (expr.kind === "Function") {
    if (Array.isArray(expr.closureCaptures)) {
      for (let i = 0; i < expr.closureCaptures.length; i++) {
        if (renames.has(expr.closureCaptures[i])) {
          expr.closureCaptures[i] = renames.get(expr.closureCaptures[i])!;
        }
      }
    }
    // Filter out renames that match function parameter names (they're local to the function)
    const paramNames = new Set((expr.params ?? []).map((p: any) => p.name));
    if (paramNames.size > 0) {
      const filteredRenames = new Map<string, string>();
      for (const [k, v] of renames) {
        if (!paramNames.has(k)) filteredRenames.set(k, v);
      }
      // Also filter out the function's own name (for named function expressions)
      if (expr.name) filteredRenames.delete(expr.name);
      if (filteredRenames.size > 0) {
        // Recurse into function body with filtered renames
        for (const s of expr.body ?? []) {
          if (s && typeof s === "object" && s.kind) {
            renameRefsInExpr(s, filteredRenames);
          }
        }
      }
      return; // Don't use the generic walker for this function
    }
  }
  for (const val of fieldValues(expr)) {
    if (val && typeof val === "object" && val.kind) {
      renameRefsInExpr(val, renames);
    }
    if (Array.isArray(val)) {
      for (const item of val) {
        if (item && typeof item === "object") {
          if (item.kind) renameRefsInExpr(item, renames);
          if (item.value && typeof item.value === "object" && item.value.kind) renameRefsInExpr(item.value, renames);
          if (item.key && typeof item.key === "object" && item.key.kind) renameRefsInExpr(item.key, renames);
        }
      }
    }
  }
}

/** Collect let/const variable names from a block of statements (including nested Blocks) */
export function collectBlockScopedNames(stmts: IRStatement[]): string[] {
  const names: string[] = [];
  function walk(list: IRStatement[]) {
    for (const stmt of list) {
      if (!stmt) continue;
      if (stmt.kind === "VarDecl" && (stmt.declKind === "let" || stmt.declKind === "const")) {
        names.push(stmt.name);
      } else if (stmt.kind === "Block") {
        walk(stmt.body);
      }
    }
  }
  walk(stmts);
  return names;
}
