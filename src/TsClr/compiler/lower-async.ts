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

/**
 * Leaves an async function to .NET, which suspends a method by itself (runtime async): it becomes a plain function with a
 * directive that the emitter knows, and its awaits become calls. .NET cannot suspend inside a catch or finally block, and
 * has nothing for generators, so functions with an await there, and `for await`, stay for Babel.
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
  return {
    visitor: {
      Program: {
        // After block scoping, which makes functions of loop bodies and has to see what is async
        exit(program: any) {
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
    plugins: [...(lowersFunctions ? [hoistClasses, tagGenerators, leaveToRuntime] : []), require.resolve("@babel/plugin-transform-block-scoping")],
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
