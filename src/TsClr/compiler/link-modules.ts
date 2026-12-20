/**
 * Binds imports to the modules of the compilation that satisfy them, and turns
 * `export * from` into the named re-exports it stands for.
 */

import * as fs from "fs";
import * as path from "path";
import * as ts from "../syntax";
import { CJS_EXPORTS, type IRImport, type IRModule } from "../ir/nodes";

/** Returns the file an import loads, or undefined to leave it to the runtime */
export type ImportResolver = (specifier: string, importer: string, kind: "import" | "require" | "dynamic") => string | undefined;

/** The specifiers a file passes to the global `require`; none if the file declares its own */
function requiredSpecifiers(file: string): string[] {
  const text = fs.readFileSync(file, "utf-8");
  if (!text.includes("require(")) return [];
  const found = new Set<string>();
  let shadowed = false;
  ts.parsed(file, text, root => root.forEachChild(function visit(node: ts.Node): void {
    const named = node as ts.Node & { name?: ts.Node };
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isFunctionDeclaration(node)
      || ts.isImportClause(node) || ts.isImportSpecifier(node) || ts.isBindingElement(node))
      && named.name && ts.isIdentifier(named.name) && named.name.text === "require") shadowed = true;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require"
      && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) {
      found.add((node.arguments[0] as ts.StringLiteral).text);
    }
    ts.forEachChild(node, visit);
  }));
  return shadowed ? [] : [...found];
}

/** The literal specifiers a file passes to import() */
function dynamicSpecifiers(file: string): string[] {
  const text = fs.readFileSync(file, "utf-8");
  if (!text.includes("import(")) return [];
  const found = new Set<string>();
  ts.parsed(file, text, root => root.forEachChild(function visit(node: ts.Node): void {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
      && node.arguments.length >= 1 && ts.isStringLiteralLike(node.arguments[0])) {
      found.add((node.arguments[0] as ts.StringLiteral).text);
    }
    ts.forEachChild(node, visit);
  }));
  return [...found];
}

function resolveRelative(specifier: string, importer: string): string | undefined {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) return undefined;
  const base = path.resolve(path.dirname(importer), specifier);
  const stem = base.replace(/\.js$/, "");
  return [base, stem + ".ts", stem + ".tsx", base + ".ts", base + ".js", path.join(base, "index.ts"), path.join(base, "index.js")]
    .find(file => fs.existsSync(file) && fs.statSync(file).isFile());
}

/** What a CommonJS module exports is known when it has run, so any name may be imported from it */
const isCommonJs = (mod: IRModule): boolean => mod.exports.some(e => e.local === CJS_EXPORTS);

export function linkModules(modules: IRModule[], resolve?: ImportResolver): string[] {
  const byFile = new Map(modules.map(m => [path.resolve(m.fileName), m]));
  const byName = new Map(modules.map(m => [m.name, m]));

  for (const mod of modules) {
    for (const imp of mod.imports) {
      const file = resolve?.(imp.source, mod.fileName, "import") ?? resolveRelative(imp.source, mod.fileName);
      const target = file === undefined ? undefined : byFile.get(path.resolve(file));
      if (target) imp.target = target.name;
    }
    for (const specifier of requiredSpecifiers(mod.fileName)) {
      const file = resolve?.(specifier, mod.fileName, "require") ?? resolveRelative(specifier, mod.fileName);
      const target = file === undefined ? undefined : byFile.get(path.resolve(file));
      if (!target) continue;
      (mod.requires ??= new Map()).set(specifier, { target: target.name, commonJs: isCommonJs(target) });
    }
  }

  // import("x") of a file in the compilation: its namespace, once the module has run
  for (const mod of modules) {
    for (const specifier of dynamicSpecifiers(mod.fileName)) {
      const file = resolve?.(specifier, mod.fileName, "dynamic") ?? resolveRelative(specifier, mod.fileName);
      const target = file === undefined ? undefined : byFile.get(path.resolve(file));
      if (target) (mod.requires ??= new Map()).set("\0import:" + specifier, { target: target.name, commonJs: isCommonJs(target) });
    }
  }

  const stars = (mod: IRModule) => mod.imports.filter(i => i.star && i.target);

  /** Every name a module exports, following `export *` */
  function exportedNames(mod: IRModule, seen = new Set<IRModule>()): Set<string> {
    const names = new Set(mod.exports.map(e => e.exported));
    if (seen.has(mod)) return names; // export * can form a cycle
    seen.add(mod);
    for (const imp of stars(mod)) {
      for (const name of exportedNames(byName.get(imp.target!)!, seen)) {
        if (name !== "default") names.add(name);
      }
    }
    return names;
  }

  /** Where an exported name is declared; undefined if it is missing or ambiguous */
  function origin(mod: IRModule, name: string, seen = new Set<string>()): string | undefined {
    const key = `${mod.name}\0${name}`;
    if (seen.has(key)) return undefined;
    seen.add(key);
    const own = mod.exports.find(e => e.exported === name);
    if (own) {
      for (const imp of mod.imports) {
        const binding = imp.bindings.find(b => b.local === own.local);
        if (binding && imp.target) {
          return binding.imported === "*" ? `${imp.target}\0*` : origin(byName.get(imp.target)!, binding.imported, seen);
        }
      }
      return key;
    }
    if (name === "default") return undefined;
    if (isCommonJs(mod)) return key;
    const found = new Set(stars(mod).map(i => origin(byName.get(i.target!)!, name, new Set(seen))).filter(Boolean));
    return found.size === 1 ? [...found][0] : undefined;
  }

  // Decide every addition before making any, so that the order of modules does not matter
  const additions: { mod: IRModule; imp: IRImport; name: string }[] = [];
  for (const mod of modules) {
    const taken = new Set(mod.exports.map(e => e.exported));
    for (const imp of stars(mod)) {
      for (const name of exportedNames(byName.get(imp.target!)!)) {
        if (name === "default" || taken.has(name) || origin(mod, name) === undefined) continue;
        taken.add(name);
        additions.push({ mod, imp, name });
      }
    }
  }
  for (const { mod, imp, name } of additions) {
    const local = `$star$${name}`;
    imp.bindings.push({ local, imported: name });
    mod.exports.push({ kind: "Export", local, exported: name, isDefault: false });
  }

  const diagnostics: string[] = [];
  for (const mod of modules) {
    for (const imp of mod.imports) {
      if (!imp.target) continue;
      for (const { imported } of imp.bindings) {
        if (imported !== "*" && origin(byName.get(imp.target)!, imported) === undefined) {
          diagnostics.push(`${mod.fileName}: ${imp.source} has no export ${imported}`);
        }
      }
    }
  }
  return diagnostics;
}
