/**
 * Optional pre-pass: rewrite async and generator functions into state machines
 * with Babel, so that `await` suspends its caller instead of blocking it.
 *
 * Only files that contain such functions are rewritten, and those where a loop needs
 * its variables renamed or copied per iteration. A rewritten file loses its type
 * annotations, so numeric optimisations do not apply to it.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import * as ts from "typescript";
import { cached } from "./text-cache";
import { RUNTIME_ASYNC } from "../emit/constants";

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
    : name.elements.flatMap(e => ts.isOmittedExpression(e) ? [] : namesOf(e.name));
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
 * Babel's spread transform, leaving `super(...args)` alone: it refuses to rewrite
 * that without also rewriting classes, and a constructor is never a generator.
 */
function spreadOutsideSuper(api: any, options: any): any {
  const plugin = require("@babel/plugin-transform-spread").default(api, options);
  const visitCall = plugin.visitor.CallExpression;
  return {
    ...plugin,
    visitor: {
      ...plugin.visitor,
      CallExpression(this: unknown, path: any, state: unknown) {
        if (!path.get("callee").isSuper()) visitCall.call(this, path, state);
      },
    },
  };
}

/**
 * A generator function becomes a plain function, with a prototype made by Babel's helper, of which each module has its
 * own copy; an async one does not even get that. This gives it the prototype of its kind (`f instanceof GeneratorFunction`
 * also holds across modules, `f.constructor.name`) by passing it through a runtime helper. Methods are left alone.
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

/**
 * A class declared in an async or generator function becomes a variable, which regenerator keeps from one step to the
 * next: it leaves a declaration inside the step that contains it, where the steps after an await or yield do not see it.
 */
function hoistClasses({ types: t }: any): any {
  return {
    visitor: {
      Program(program: any) {
        program.traverse({
          ClassDeclaration(path: any) {
            const fn = path.getFunctionParent()?.node;
            if (!fn || (!fn.async && !fn.generator) || !path.node.id) return;
            const { node } = path;
            path.replaceWith(t.variableDeclaration("let", [t.variableDeclarator(t.cloneNode(node.id), t.toExpression(node))]));
          },
        });
      },
    },
  };
}

/**
 * regenerator expects that classes and object methods were compiled away before it runs. It leaves functions inside the one
 * it rewrites alone, but not methods: it moves their variables out to the surrounding function, where every call shares them
 * (Babel's own `var _this = this` included). Methods are complete by then, so a marker stands in for each body meanwhile.
 * The bodies go back by marker, not by node: regenerator copies some of the nodes it moves.
 */
function regeneratorOutsideMethods(api: any, options: any, dirname: string): any {
  const plugin = require("@babel/plugin-transform-regenerator").default(api, options, dirname);
  const { types: t } = api;
  const shielded = (rewrite: (this: unknown, path: any, state: unknown) => void) => function (this: unknown, path: any, state: unknown): void {
    if (!path.isFunction() || (!path.node.async && !path.node.generator)) return rewrite.call(this, path, state);
    const bodies = new Map<string, { body: any; used: boolean }>();
    const marker = (body: any): any => {
      const name = `$method_body_${bodies.size}`;
      bodies.set(name, { body, used: false });
      return t.expressionStatement(t.stringLiteral(name));
    };
    path.get("body").traverse({
      Function(inner: any) {
        if (inner.isMethod()) inner.node.body = t.blockStatement([marker(inner.node.body)]);
        else inner.skip();
      },
      StaticBlock(inner: any) { inner.node.body = [marker(inner.node.body)]; },
    });
    rewrite.call(this, path, state);
    if (bodies.size === 0) return;
    t.traverseFast(path.node, (node: any) => {
      if (!t.isMethod(node) && !t.isStaticBlock(node)) return;
      const [statement] = t.isStaticBlock(node) ? node.body : node.body.body;
      const hidden = t.isExpressionStatement(statement) && t.isStringLiteral(statement.expression) ? bodies.get(statement.expression.value) : undefined;
      if (!hidden) return;
      node.body = !hidden.used ? hidden.body : Array.isArray(hidden.body) ? hidden.body.map((s: any) => t.cloneNode(s)) : t.cloneNode(hidden.body);
      hidden.used = true;
    });
    for (const [name, { used }] of bodies) if (!used) throw new Error(`The body of a method was lost while lowering an async function (${name})`);
  };
  const visitor: Record<string, any> = {};
  for (const [type, handlers] of Object.entries<any>(plugin.visitor)) {
    visitor[type] = handlers?.exit ? { ...handlers, exit: [].concat(handlers.exit).map(shielded) } : handlers;
  }
  return { ...plugin, visitor };
}

/**
 * Babel puts its helpers for generators and async functions into every module as source text. Compiled they were slow and
 * made up a large part of the output, so calls go to the runtime instead (Async/Regenerator.cs).
 */
function runtimeHelpers({ types: t }: any): any {
  const inRuntime: Record<string, string> = { regenerator: "$runtime_regenerator", asyncToGenerator: "$runtime_asyncToGenerator" };
  const call = (name: string, args: any[], count: number) => t.callExpression(t.identifier(`$runtime_${name}`),
    Array.from({ length: count }, (_, i) => args[i] ?? t.unaryExpression("void", t.numericLiteral(0))));
  // The methods of the context a generator's body is given, with their number of arguments
  const ofContext: Record<string, [string, number]> = { a: ["generatorAbrupt", 2], f: ["generatorFinish", 1], d: ["generatorDelegate", 2] };
  return {
    pre(file: any) { file.set("helperGenerator", (name: string) => inRuntime[name] && t.identifier(inRuntime[name])); },
    visitor: {
      Program: {
        exit(program: any) {
          program.traverse({
            CallExpression(path: any) {
              const { callee, arguments: args } = path.node;
              if (!t.isMemberExpression(callee) || !t.isCallExpression(callee.object)
                || !t.isIdentifier(callee.object.callee, { name: inRuntime.regenerator })) return;
              if (callee.property.name === "m") { path.replaceWith(call("generatorMark", args, 1)); return; }
              const context = args[0].params[0]?.name;
              if (context) path.get("arguments.0.body").traverse({
                CallExpression(inner: any) {
                  const member = inner.node.callee;
                  if (!t.isMemberExpression(member) || !t.isIdentifier(member.object, { name: context })) return;
                  const [name, count] = ofContext[member.property.name];
                  inner.replaceWith(call(name, [member.object, ...Array.from({ length: count }, (_, i) => inner.node.arguments[i])], count + 1));
                },
              });
              path.replaceWith(call("generatorWrap", args, 4));
            },
          });
        },
      },
    },
  };
}

/** Whether a node contains an await of the same function, also one that has become a call */
function hasAwait({ types: t }: any, node: any): boolean {
  if (!node) return false;
  if (t.isCallExpression(node) && t.isIdentifier(node.callee) && node.callee.name.startsWith("$runtime_await")) return true;
  if (t.isAwaitExpression(node) || t.isForOfStatement(node, { await: true })) return true;
  return (t.VISITOR_KEYS[node.type] ?? []).some((key: string) => [].concat(node[key] ?? []).some((child: any) => {
    if (!child) return false;
    if (!t.isFunction(child)) return hasAwait({ types: t }, child);
    return child.computed && hasAwait({ types: t }, child.key); // the name of a method belongs to the function around it
  }));
}

/**
 * .NET cannot suspend a method inside a catch or finally block. This moves a block with an await out of the statement:
 * the handler only notes how the try block ended, and the code runs after it. `for await` becomes a loop with a finally.
 */
function awaitOutsideHandlers({ types: t }: any): any {
  const set = (id: any, to: any) => t.expressionStatement(t.assignmentExpression("=", t.cloneNode(id), to));
  const declare = (...variables: [any, any?][]) => t.variableDeclaration("let", variables.map(([id, init]) => t.variableDeclarator(id, init && t.cloneNode(init))));
  const forAwait = require("@babel/plugin-transform-async-generator-functions/lib/for-await.js").default;

  const expandForAwait = (path: any, file: any): void => {
    const build = forAwait(path, { getAsyncIterator: file.addHelper("asyncIterator") });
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
    const how = path.scope.generateUidIdentifier("how"), value = path.scope.generateUidIdentifier("value"), thrown = path.scope.generateUidIdentifier("e");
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
      t.ifStatement(t.binaryExpression("===", t.cloneNode(how), t.numericLiteral(1)), t.throwStatement(t.cloneNode(value))),
      ...exits.map((exit, i) => t.ifStatement(t.binaryExpression("===", t.cloneNode(how), t.numericLiteral(i + 2)), exit)),
    ]));
  };

  return {
    visitor: {
      // Before block scoping, which has to see the loops and jumps made here
      Program(program: any, state: any) {
        let changed = false;
        program.traverse({
          Function(fn: any) {
            if (!fn.node.async || fn.node.generator || !t.isBlockStatement(fn.node.body)) return;
            const own = { Function(inner: any) { inner.skip(); } };
            fn.get("body").traverse({ ...own, ForOfStatement(path: any) { if (path.node.await) { changed = true; expandForAwait(path, state.file); } } });
            // Inner statements last: moving one out of its handler can leave it in that of an outer one
            fn.get("body").traverse({ ...own, TryStatement(path: any) {
              const { handler, finalizer } = path.node;
              if (hasAwait({ types: t }, finalizer)) { changed = true; moveFinally(path); } // visited again, for its catch
              else if (hasAwait({ types: t }, handler)) { changed = true; moveCatch(path); }
            } });
          },
        });
        if (changed) program.scope.crawl();
      },
    },
  };
}

/**
 * Leaves an async function to .NET, which suspends a method by itself (runtime async): it becomes a plain function with a
 * directive that the emitter knows, and its awaits become calls. .NET has nothing for generators, so those stay for Babel.
 */
function leaveToRuntime({ types: t }: any): any {
  const canSuspend = (path: any): boolean => {
    let possible = true;
    path.get("body").traverse({
      Function(inner: any) { inner.skip(); },
      ForOfStatement(loop: any) { if (loop.node.await) { possible = false; loop.stop(); } },
      AwaitExpression(awaiting: any) {
        for (let p = awaiting; p !== path; p = p.parentPath) {
          if (p.isCatchClause() || (p.key === "finalizer" && p.parentPath.isTryStatement())) { possible = false; awaiting.stop(); return; }
        }
      },
    });
    return possible;
  };
  // Block scoping moves a loop body that makes closures into an async function _loop and awaits each call. JavaScript has no
  // await there, so a body without one becomes a plain function, and after another the loop goes on in the same tick.
  let namesInSource = new Set<string>();
  const callsLoopBody = (awaiting: any): any => {
    const callee = awaiting.node.argument.callee;
    if (!t.isIdentifier(callee) || !/^_loop\d*$/.test(callee.name) || namesInSource.has(callee.name)) return null;
    const body = awaiting.scope.getBinding(callee.name)?.path.get("init");
    return body?.isFunctionExpression() ? body : null;
  };
  return {
    pre(file: any) { namesInSource = new Set(file.code.match(/\b_loop\d*\b/g)); },
    visitor: {
      Program: {
        // After block scoping, which makes functions of loop bodies and has to see what is async
        exit(program: any) {
          program.scope.crawl(); // for the bindings block scoping made
          program.traverse({
            AwaitExpression: {
              exit(awaiting: any) {
                const body = callsLoopBody(awaiting);
                if (!body) return;
                if (hasAwait({ types: t }, body.node.body)) { awaiting.replaceWith(t.callExpression(t.identifier("$runtime_awaitLoop"), [awaiting.node.argument])); return; }
                body.node.async = false;
                awaiting.replaceWith(awaiting.node.argument);
              },
            },
          });
          const functions: any[] = [];
          program.traverse({ Function(path: any) { if (path.node.async && !path.node.generator && canSuspend(path)) functions.push(path); } });
          for (const path of functions) {
            path.traverse({
              Function(inner: any) { inner.skip(); },
              AwaitExpression: { exit(awaiting: any) { awaiting.replaceWith(t.callExpression(t.identifier("$runtime_await"), [awaiting.node.argument])); } },
            });
            path.node.async = false;
            if (!t.isBlockStatement(path.node.body)) path.node.body = t.blockStatement([t.returnStatement(path.node.body)]);
            path.node.expression = false;
            path.node.body.directives.push(t.directive(t.directiveLiteral(RUNTIME_ASYNC)));
          }
        },
      },
    },
  };
}

/** Return the rewritten source, or the original when nothing needs rewriting. */
export function lowerAsync(fileName: string, source: string): string {
  if (/\.d\.[cm]?ts$/.test(fileName)) return source;
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false);
  const lowersFunctions = hasAsyncOrGenerator(sourceFile);
  if (!lowersFunctions && !hasLoopScopes(sourceFile)) return source;

  return cached([rewriteVersion(), fileName, source], () => rewrite(fileName, source, lowersFunctions));
}

/** What the result depends on besides the file: this module and the installed packages (Babel and its plugins) */
let version: string | undefined;
function rewriteVersion(): string {
  if (version !== undefined) return version;
  // the list of what is installed, next to the packages themselves
  const modules = require.resolve("@babel/core").split(/[\\/]@babel[\\/]/)[0];
  return version = fs.readFileSync(__filename, "utf8") + fs.readFileSync(path.join(modules, ".package-lock.json"), "utf8");
}

function rewrite(fileName: string, source: string, lowersFunctions: boolean): string {
  // Loaded lazily: Babel is only needed when the option is on.
  const babel = require("@babel/core");
  const common = { filename: fileName, babelrc: false, configFile: false, sourceType: "unambiguous" };
  const { code } = babel.transformSync(source, {
    ...common,
    presets: [[require.resolve("@babel/preset-typescript"), { allowDeclareFields: true }]],
    plugins: [...(lowersFunctions ? [hoistClasses, tagGenerators, awaitOutsideHandlers, leaveToRuntime] : []), require.resolve("@babel/plugin-transform-block-scoping")],
  });
  // What .NET cannot suspend, Babel turns into a state machine
  if (!lowersFunctions || !hasAsyncOrGenerator(ts.createSourceFile("lowered.js", code, ts.ScriptTarget.Latest, false))) return code;
  return babel.transformSync(code, {
    ...common,
    plugins: [
      // regenerator cannot rewrite these when they appear in a generator body
      require.resolve("@babel/plugin-transform-optional-chaining"),
      require.resolve("@babel/plugin-transform-nullish-coalescing-operator"),
      require.resolve("@babel/plugin-transform-logical-assignment-operators"),
      require.resolve("@babel/plugin-transform-for-of"),
      require.resolve("@babel/plugin-transform-destructuring"),
      require.resolve("@babel/plugin-transform-object-rest-spread"),
      require.resolve("@babel/plugin-transform-optional-catch-binding"),
      require.resolve("@babel/plugin-transform-template-literals"),
      spreadOutsideSuper,
      require.resolve("@babel/plugin-transform-async-generator-functions"),
      require.resolve("@babel/plugin-transform-async-to-generator"),
      regeneratorOutsideMethods,
      runtimeHelpers,
    ],
  }).code;
}
