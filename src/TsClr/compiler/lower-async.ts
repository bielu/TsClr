/**
 * Optional pre-pass: prepare async and generator functions with Babel for .NET, which suspends their methods itself
 * (runtime async), so that `await` suspends its caller instead of blocking it.
 *
 * Only files that contain such functions are rewritten, and those where a loop needs
 * its variables renamed or copied per iteration. A rewritten file loses its type
 * annotations, so numeric optimisations do not apply to it.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import * as ts from "../syntax";
import { cached } from "./text-cache";
import { RUNTIME_ASYNC, RUNTIME_GENERATOR, RUNTIME_ASYNC_GENERATOR, ANY_ERROR } from "../emit/constants";

function hasAsyncOrGenerator(sourceFile: ts.SourceFile): boolean {
  const visit = (node: ts.Node): boolean => {
    if (ts.isFunctionLike(node)) {
      const fn = node as ts.FunctionLikeDeclaration;
      const isAsync = fn.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword);
      if (fn.body && (isAsync || fn.asteriskToken)) return true;
    }
    // `for await` can only matter inside an async function or at the top level
    return ts.forEachChild(node, visit) ?? false;
  };
  return visit(sourceFile);
}

/**
 * Whether a loop needs its `let` and `const` made explicit. The emitter gives a function one variable per name, which is wrong
 * when a closure made in a loop keeps the variable of its iteration, or when a `for…of` variable shadows another of its name.
 */
function hasLoopScopes(sourceFile: ts.SourceFile): boolean {
  const declared = new Map<string, number>();
  const loopNames: string[] = [];
  let closureInLoop = false;
  const isBlockScoped = (list: ts.Node): boolean => ts.isVariableDeclarationList(list) && (list.flags & ts.NodeFlags.BlockScoped) !== 0;
  const namesOf = (name: ts.BindingName): string[] => ts.isIdentifier(name) ? [name.text]
    : name.elements.flatMap(e => ts.bindsName(e) ? namesOf(e.name) : []);
  const visit = (node: ts.Node, loop: { binds: boolean } | null): void => {
    if (closureInLoop) return;
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node))) {
      for (const name of namesOf(node.name)) declared.set(name, (declared.get(name) ?? 0) + 1);
    } else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isImportSpecifier(node)) && node.name) {
      declared.set(node.name.text, (declared.get(node.name.text) ?? 0) + 1);
    }
    if (loop && isBlockScoped(node)) loop.binds = true;
    if (loop && (ts.isFunctionLike(node) || ts.isClassLike(node))) {
      // A binding of the loop may follow the function in the source
      if (loop.binds || ts.isFunctionDeclaration(node)) { closureInLoop = true; return; }
      ts.forEachChild(node, child => visit(child, null));
      return;
    }
    if (ts.isIterationStatement(node, false)) {
      const initializer = (node as ts.ForOfStatement).initializer;
      if ((ts.isForOfStatement(node) || ts.isForInStatement(node)) && isBlockScoped(initializer)) {
        loopNames.push(...(initializer as ts.VariableDeclarationList).declarations.flatMap(d => namesOf(d.name)));
      }
      const inner = { binds: loop?.binds ?? false };
      ts.forEachChild(node, child => visit(child, inner));
      return;
    }
    ts.forEachChild(node, child => visit(child, loop));
  };
  visit(sourceFile, null);
  return closureInLoop || loopNames.some(name => declared.get(name)! > 1);
}

/**
 * A generator function becomes a plain function. This gives it the prototype of its kind (`f instanceof GeneratorFunction`,
 * `f.constructor.name`) and its objects theirs, by passing it through a runtime helper. Methods are left alone.
 */
function tagGenerators({ types: t }: any): any {
  const seen = new WeakSet<object>();
  const tag = (value: any, isAsync: boolean, name?: string) => t.callExpression(t.identifier("$runtime_generatorFunction"),
    [value, t.booleanLiteral(isAsync), name === undefined ? t.nullLiteral() : t.stringLiteral(name)]);
  // The name an anonymous function gets from where it stands, which it loses as an argument of the call
  const nameFrom = ({ parent, node }: any): string => {
    const target = t.isVariableDeclarator(parent) && parent.init === node ? parent.id
      : t.isAssignmentExpression(parent, { operator: "=" }) || t.isAssignmentPattern(parent) ? parent.left
      : (t.isObjectProperty(parent) || t.isClassProperty(parent)) && !parent.computed ? parent.key : null;
    return t.isIdentifier(target) ? target.name : t.isStringLiteral(target) ? target.value : "";
  };
  return {
    visitor: {
      Program(program: any) {
        program.traverse({
          FunctionExpression(path: any) {
            const { node } = path;
            if (!node.generator || seen.has(node)) return;
            seen.add(node);
            path.replaceWith(tag(node, node.async, node.id ? undefined : nameFrom(path)));
          },
          FunctionDeclaration(path: any) {
            const { node } = path;
            if (!node.generator || !node.id) return;
            const statement = path.parentPath.isExportDeclaration() ? path.parentPath : path;
            const mark = t.expressionStatement(tag(t.cloneNode(node.id), node.async));
            const block = statement.parentPath;
            // hoisted in a function or module, so tagged before anything there runs; in a nested block it may become a variable
            if (block.isProgram() || block.parentPath?.isFunction()) block.unshiftContainer("body", mark);
            else statement.insertAfter(mark);
          },
        });
      },
    },
  };
}

/** Whether a node contains an await or yield of the same function, also one that has become a call */
function suspends({ types: t }: any, node: any): boolean {
  if (!node) return false;
  if (t.isCallExpression(node) && t.isIdentifier(node.callee) && /^\$runtime_(await|yield)/.test(node.callee.name)) return true;
  if (t.isAwaitExpression(node) || t.isYieldExpression(node) || t.isForOfStatement(node, { await: true })) return true;
  return (t.VISITOR_KEYS[node.type] ?? []).some((key: string) => [].concat(node[key] ?? []).some((child: any) => {
    if (!child) return false;
    if (!t.isFunction(child)) return suspends({ types: t }, child);
    return child.computed && suspends({ types: t }, child.key); // the name of a method belongs to the function around it
  }));
}

/**
 * .NET cannot suspend a method inside a catch or finally block. This moves a block with an await or yield out of the statement:
 * the handler only notes how the try block ended, and the code runs after it. `for await` becomes a loop with a finally.
 * The exception is noted as it is, because return() of a generator is one that only its finally blocks see.
 */
function awaitOutsideHandlers({ types: t }: any): any {
  const set = (id: any, to: any) => t.expressionStatement(t.assignmentExpression("=", t.cloneNode(id), to));
  const declare = (...variables: [any, any?][]) => t.variableDeclaration("let", variables.map(([id, init]) => t.variableDeclarator(id, init && t.cloneNode(init))));
  const forAwait = require("@babel/plugin-transform-async-generator-functions/lib/for-await.js").default;

  const expandForAwait = (path: any): void => {
    const build = forAwait(path, { getAsyncIterator: t.identifier("$runtime_asyncIterator") });
    path.ensureBlock();
    build.loop.body.body.push(build.declar, t.blockStatement(path.node.body.body));
    (build.replaceParent ? path.parentPath : path).replaceWithMultiple(build.node);
  };

  const moveCatch = (path: any): void => {
    const { handler, block, finalizer } = path.node;
    const caught = path.scope.generateUidIdentifier("caught"), error = path.scope.generateUidIdentifier("error"), thrown = path.scope.generateUidIdentifier("e");
    const body = [
      declare([caught, t.booleanLiteral(false)], [error]),
      t.tryStatement(block, t.catchClause(thrown, t.blockStatement([set(caught, t.booleanLiteral(true)), set(error, t.cloneNode(thrown))]))),
      t.ifStatement(t.cloneNode(caught), t.blockStatement([
        ...(handler.param ? [declare([handler.param, error])] : []), handler.body])),
    ];
    path.replaceWith(finalizer ? t.tryStatement(t.blockStatement(body), null, finalizer) : t.blockStatement(body));
  };

  const moveFinally = (path: any): void => {
    const { block, handler, finalizer } = path.node;
    const how = path.scope.generateUidIdentifier("how"), value = path.scope.generateUidIdentifier("value"), thrown = t.identifier(ANY_ERROR);
    const end = path.scope.generateUidIdentifier("end");
    // How the try block can end besides falling through: the statements to run after the finally block, numbered from 2
    const exits: any[] = [];
    const leave = (exit: any, result?: any) => {
      const same = exits.findIndex(e => t.isNodesEquivalent(e, exit));
      const index = same < 0 ? exits.push(exit) - 1 : same;
      return t.blockStatement([...(result ? [set(value, result)] : []), set(how, t.numericLiteral(index + 2)), t.breakStatement(t.cloneNode(end))]);
    };
    // Rewrites the jumps that leave the block; inner holds the labels and kinds of jump that stay inside
    const visit = (node: any, inner: { labels: string[]; breaks: boolean; continues: boolean }): any => {
      if (!node || t.isFunction(node) || t.isClass(node) || t.isExpression(node)) return node;
      if (t.isReturnStatement(node)) return leave(t.returnStatement(t.cloneNode(value)), node.argument ?? t.unaryExpression("void", t.numericLiteral(0)));
      if (t.isBreakStatement(node) || t.isContinueStatement(node)) {
        const stays = node.label ? inner.labels.includes(node.label.name) : t.isBreakStatement(node) ? inner.breaks : inner.continues;
        return stays ? node : leave(node);
      }
      const within = t.isLabeledStatement(node) ? { ...inner, labels: [...inner.labels, node.label.name] }
        : t.isLoop(node) ? { ...inner, breaks: true, continues: true }
        : t.isSwitchStatement(node) ? { ...inner, breaks: true } : inner;
      for (const key of t.VISITOR_KEYS[node.type] ?? []) {
        if (Array.isArray(node[key])) node[key] = node[key].map((child: any) => visit(child, within));
        else node[key] = visit(node[key], within);
      }
      return node;
    };
    const tried = visit(handler ? t.blockStatement([t.tryStatement(block, handler)]) : block, { labels: [], breaks: false, continues: false });
    path.replaceWith(t.blockStatement([
      declare([how, t.numericLiteral(0)], [value]),
      t.labeledStatement(end, t.tryStatement(tried, t.catchClause(thrown, t.blockStatement([set(how, t.numericLiteral(1)), set(value, t.cloneNode(thrown))])))),
      finalizer,
      t.ifStatement(t.binaryExpression("===", t.cloneNode(how), t.numericLiteral(1)), t.expressionStatement(t.callExpression(t.identifier("$runtime_rethrow"), [t.cloneNode(value)]))),
      ...exits.map((exit, i) => t.ifStatement(t.binaryExpression("===", t.cloneNode(how), t.numericLiteral(i + 2)), exit)),
    ]));
  };

  return {
    visitor: {
      // Before block scoping, which has to see the loops and jumps made here
      Program(program: any) {
        let changed = false;
        program.traverse({
          Function(fn: any) {
            if ((!fn.node.async && !fn.node.generator) || !t.isBlockStatement(fn.node.body)) return;
            const own = { Function(inner: any) { inner.skip(); } };
            // An async generator awaits what it returns, inside the try statements around the return
            if (fn.node.async && fn.node.generator) fn.get("body").traverse({ ...own, ReturnStatement({ node }: any) {
              if (node.argument) node.argument = t.awaitExpression(node.argument);
            } });
            fn.get("body").traverse({ ...own, ForOfStatement(path: any) { if (path.node.await) { changed = true; expandForAwait(path); } } });
            // Inner statements last: moving one out of its handler can leave it in that of an outer one
            fn.get("body").traverse({ ...own, TryStatement(path: any) {
              const { handler, finalizer } = path.node;
              if (suspends({ types: t }, finalizer)) { changed = true; moveFinally(path); } // visited again, for its catch
              else if (suspends({ types: t }, handler)) { changed = true; moveCatch(path); }
            } });
          },
        });
        if (changed) program.scope.crawl();
      },
    },
  };
}

/**
 * Leaves async and generator functions to .NET, which suspends a method by itself (runtime async): each becomes a plain
 * function with a directive that the emitter knows (emit/function-writer.ts), and its awaits and yields become calls.
 */
function leaveToRuntime({ types: t }: any): any {
  const call = (name: string, ...args: any[]) => t.callExpression(t.identifier(`$runtime_${name}`), args);
  const inOneFunction = { Function(inner: any) { inner.skipKey("params"); inner.skipKey("body"); } };
  // Block scoping moves a loop body that makes closures into a function _loop of the same kind, and awaits or delegates to
  // each call. JavaScript has nothing there, so a body that never suspends becomes a plain function; another one becomes an
  // async function that yields for the generator around it, after which the loop goes on in the same tick.
  let namesInSource = new Set<string>();
  const loopBody = (path: any): any => {
    const callee = path.node.argument?.callee;
    if (!t.isIdentifier(callee) || !/^_loop\d*$/.test(callee.name) || namesInSource.has(callee.name)) return null;
    const body = path.scope.getBinding(callee.name)?.path.get("init");
    return body?.isFunctionExpression() ? body : null;
  };
  return {
    pre(file: any) { namesInSource = new Set(file.code.match(/\b_loop\d*\b/g)); },
    visitor: {
      Program: {
        // After block scoping, which makes functions of loop bodies and has to see what is async
        exit(program: any) {
          program.scope.crawl(); // for the bindings block scoping made
          const loopBodies = new Set<object>();
          const callLoopBody = (path: any): void => {
            const body = loopBody(path);
            if (!body) return;
            const suspended = suspends({ types: t }, body.node.body);
            if (suspended) loopBodies.add(body.node);
            body.node.async = suspended;
            body.node.generator = false;
            path.replaceWith(suspended ? call("awaitLoop", path.node.argument) : path.node.argument);
          };
          program.traverse({
            AwaitExpression: { exit: callLoopBody },
            YieldExpression: { exit(path: any) { if (path.node.delegate) callLoopBody(path); } },
          });

          const functions: any[] = [];
          program.traverse({ Function(path: any) { if (path.node.async || path.node.generator) functions.push(path); } });
          const kinds = new Map<object, { async: boolean; generator: boolean }>(functions.map(({ node }) => [node, { async: node.async, generator: node.generator }]));
          for (const path of functions) {
            const { node } = path;
            let owner = path;
            while (loopBodies.has(owner.node)) owner = owner.getFunctionParent();
            const ofOwner = kinds.get(owner.node)!;
            const suffix = ofOwner.async ? "Async" : "";
            // A loop body gets the generator from a variable
            const generator = (): any[] => {
              if (owner === path) return [];
              let name = owner.getData("generator");
              if (!name) {
                name = owner.scope.generateUid("generator");
                owner.setData("generator", name);
                owner.node.body.body.unshift(t.variableDeclaration("const", [t.variableDeclarator(t.identifier(name), call("currentGenerator"))]));
              }
              return [t.identifier(name)];
            };
            path.traverse({
              ...inOneFunction,
              AwaitExpression: { exit(inner: any) { inner.replaceWith(call("await", inner.node.argument)); } },
              // Its caller gets a promise or a generator, so the type checker must not take this for the type of a call
              ReturnStatement(inner: any) { if (inner.node.argument) inner.node.argument = call("returned", inner.node.argument); },
              YieldExpression: {
                exit(inner: any) {
                  const value = inner.node.argument ?? t.unaryExpression("void", t.numericLiteral(0));
                  if (inner.node.delegate) inner.replaceWith(call("yieldAll" + suffix, value, ...generator()));
                  else inner.replaceWith(call("yield" + suffix, ofOwner.async ? call("await", value) : value, ...generator()));
                },
              },
            });
            const kind = kinds.get(node)!;
            node.async = node.generator = false;
            if (!t.isBlockStatement(node.body)) node.body = t.blockStatement([t.returnStatement(call("returned", node.body))]);
            node.expression = false;
            node.body.directives.push(t.directive(t.directiveLiteral(!kind.generator ? RUNTIME_ASYNC : kind.async ? RUNTIME_ASYNC_GENERATOR : RUNTIME_GENERATOR)));
          }
        },
      },
    },
  };
}

/** Whether an await or yield stands in the pattern of a destructuring assignment, which the compiler makes a function of its own */
function hasSuspendingPattern(babel: any, ast: any): boolean {
  const { types: t } = babel;
  let found = false;
  t.traverseFast(ast, (node: any) => { found ||= t.isAssignmentExpression(node) && t.isPattern(node.left) && suspends({ types: t }, node.left); });
  return found;
}

/** A file to rewrite; without `lowersFunctions` only its loops */
export interface Rewrite { fileName: string; source: string; lowersFunctions: boolean }

/** Return the rewritten source, or the original when nothing needs rewriting. See lower-all.ts for many files. */
export function lowerAsync(fileName: string, source: string): string {
  const needed = neededRewrite(fileName, source);
  return needed ? cached(rewriteInputs(needed), () => rewrite(needed)) : source;
}

export function neededRewrite(fileName: string, source: string): Rewrite | undefined {
  if (/\.d\.[cm]?ts$/.test(fileName)) return undefined;
  const lowersFunctions = ts.parsed(fileName, source, file => hasAsyncOrGenerator(file) || (hasLoopScopes(file) ? false : undefined));
  return lowersFunctions === undefined ? undefined : { fileName, source, lowersFunctions };
}

/** What the result of a rewrite depends on, for the cache */
export const rewriteInputs = ({ fileName, source }: Rewrite): string[] => [rewriteVersion(), fileName, source];

/** What the result depends on besides the file: this module and the installed packages (Babel and its plugins) */
let version: string | undefined;
function rewriteVersion(): string {
  if (version !== undefined) return version;
  // the list of what is installed, next to the packages themselves
  const modules = require.resolve("@babel/core").split(/[\\/]@babel[\\/]/)[0];
  return version = fs.readFileSync(__filename, "utf8") + fs.readFileSync(path.join(modules, ".package-lock.json"), "utf8");
}

export function rewrite({ fileName, source, lowersFunctions }: Rewrite): string {
  // Loaded lazily: Babel is only needed when the option is on.
  const babel = require("@babel/core");
  const options = {
    filename: fileName, babelrc: false, configFile: false, sourceType: "unambiguous",
    presets: [[require.resolve("@babel/preset-typescript"), { allowDeclareFields: true }]],
  };
  const ast = babel.parseSync(source, options);
  const destructuring = lowersFunctions && hasSuspendingPattern(babel, ast) ? [require.resolve("@babel/plugin-transform-destructuring")] : [];
  return babel.transformFromAstSync(ast, source, {
    ...options,
    plugins: [...(lowersFunctions ? [tagGenerators, awaitOutsideHandlers, ...destructuring, leaveToRuntime] : []), require.resolve("@babel/plugin-transform-block-scoping")],
  }).code;
}
