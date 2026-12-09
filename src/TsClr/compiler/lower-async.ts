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
 * Regenerator hoists every variable of an async or generator function to one function scope, which merges a
 * `let`/`const` with the name of a parameter or of a variable in an enclosing block: `for (const b of bs)` in a
 * generator with a parameter `b` wrote to the parameter. Babel's block-scoping plugin renames such variables first
 * in a normal pipeline; this does the same for those functions only.
 */
function renameShadowingBlockBindings(): any {
  return {
    name: "tsclr-rename-shadowing-block-bindings",
    visitor: {
      Program(program: any) {
        program.traverse({
          Scopable(path: any) {
            if (path.isFunction() || path.isProgram() || path.isClass()) return;
            const fn = path.getFunctionParent();
            if (!fn || !(fn.node.generator || fn.node.async)) return;
            for (const name of Object.keys(path.scope.bindings)) {
              const kind = path.scope.bindings[name].kind;
              if (kind !== "let" && kind !== "const") continue;
              for (let s = path.scope.parent; s; s = s.parent) {
                if (s.hasOwnBinding(name)) { path.scope.rename(name, path.scope.generateUid(name)); break; }
                if (s.path === fn) break;
              }
            }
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
      renameShadowingBlockBindings,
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
