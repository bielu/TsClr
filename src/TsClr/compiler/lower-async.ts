/**
 * Optional pre-pass: rewrite async and generator functions into state machines
 * with Babel, so that `await` suspends its caller instead of blocking it.
 *
 * Only files that contain such functions are rewritten. A rewritten file loses
 * its type annotations, so numeric optimisations do not apply to it.
 */

import * as ts from "typescript";

function needsLowering(fileName: string, source: string): boolean {
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false);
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
 * An async generator function becomes a plain function. This keeps what tells it apart, its prototype
 * (`f instanceof AsyncGeneratorFunction`, `f.constructor.name`), by passing it through a runtime helper.
 * Methods are left as plain functions.
 */
function tagAsyncGenerators({ types: t }: any): any {
  const seen = new WeakSet<object>();
  const tag = (value: any, name = "") => t.callExpression(t.identifier("$runtime_asyncGeneratorFunction"), [value, t.stringLiteral(name)]);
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
            if (!node.async || !node.generator || seen.has(node)) return;
            seen.add(node);
            path.replaceWith(tag(node, node.id ? "" : nameFrom(path)));
          },
          FunctionDeclaration(path: any) {
            const { node } = path;
            if (!node.async || !node.generator || !node.id) return;
            const statement = path.parentPath.isExportDeclaration() ? path.parentPath : path;
            const mark = t.expressionStatement(tag(t.cloneNode(node.id)));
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

/** Return the rewritten source, or the original when nothing needs rewriting. */
export function lowerAsync(fileName: string, source: string): string {
  if (/\.d\.[cm]?ts$/.test(fileName) || !needsLowering(fileName, source)) return source;

  // Loaded lazily: Babel is only needed when the option is on.
  const babel = require("@babel/core");
  const result = babel.transformSync(source, {
    filename: fileName,
    babelrc: false,
    configFile: false,
    sourceType: "unambiguous",
    presets: [[require.resolve("@babel/preset-typescript"), { allowDeclareFields: true }]],
    plugins: [
      tagAsyncGenerators,
      require.resolve("@babel/plugin-transform-block-scoping"),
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
      require.resolve("@babel/plugin-transform-regenerator"),
    ],
  });
  return result.code;
}
