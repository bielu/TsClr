import * as ts from "typescript";
import type { IRExpression } from "../../ir/nodes";
import type { ExpressionLowerer, LoweringContext } from "../lowerer";
import { DYNAMIC } from "../lowerer";

/** Mangle private field names: #foo → __priv_foo */
export function manglePropertyName(name: ts.MemberName): string {
  if (ts.isPrivateIdentifier(name)) {
    return "__priv_" + name.text.slice(1); // strip # prefix
  }
  return name.text;
}

/**
 * The null check an optional chain starts with, as lowered: `a?.b` is `a == null ? undefined : a.b`. The rest of the chain
 * (`a?.b.c.d`, `a?.b.f()`) is inside the same check (§13.3.9: the chain short-circuits as a whole), so each link that
 * follows is applied to the alternate of the check, not to the whole conditional.
 */
const chainHeads = new WeakSet<object>();

function markChain<T extends IRExpression>(e: T): T { chainHeads.add(e); return e; }

type CondExpr = Extract<IRExpression, { kind: "Conditional" }>;

/** The conditional that heads the optional chain `e` is part of, when the node being lowered continues that chain */
function chainHead(node: ts.Node, e: IRExpression): CondExpr | null {
  if (!ts.isOptionalChain(node as ts.Expression) || !chainHeads.has(e) || e.kind !== "Conditional") return null;
  return e as CondExpr;
}

/** `head` with its alternate replaced by `alternate`: the continuation of the chain */
function continueChain(head: CondExpr, alternate: IRExpression): IRExpression {
  return markChain({ kind: "Conditional", strategy: DYNAMIC, condition: head.condition, consequent: head.consequent, alternate });
}

export const propertyAccessLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isPropertyAccessExpression(node),
  lower: (node, ctx) => {
    const n = node as ts.PropertyAccessExpression;
    const obj = ctx.lowerExpression(n.expression);
    const prop = manglePropertyName(n.name);
    if (n.questionDotToken) {
      // a?.b → a == null ? undefined : a.b
      return markChain({
        kind: "Conditional", strategy: DYNAMIC,
        condition: { kind: "BinaryOp", op: "==", strategy: DYNAMIC, left: obj, right: { kind: "Literal", value: null, strategy: DYNAMIC } },
        consequent: { kind: "Literal", value: undefined, strategy: DYNAMIC },
        alternate: { kind: "PropertyAccess", object: obj, property: prop, strategy: DYNAMIC },
      });
    }
    const head = chainHead(n, obj);
    if (head) return continueChain(head, { kind: "PropertyAccess", object: head.alternate, property: prop, strategy: DYNAMIC });
    return { kind: "PropertyAccess", object: obj, property: prop, strategy: DYNAMIC };
  },
};

export const elementAccessLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isElementAccessExpression(node),
  lower: (node, ctx) => {
    const n = node as ts.ElementAccessExpression;
    const obj = ctx.lowerExpression(n.expression);
    const index = ctx.lowerExpression(n.argumentExpression);
    if (n.questionDotToken) {
      // a?.[b] → a == null ? undefined : a[b]
      return markChain({
        kind: "Conditional", strategy: DYNAMIC,
        condition: { kind: "BinaryOp", op: "==", strategy: DYNAMIC, left: obj, right: { kind: "Literal", value: null, strategy: DYNAMIC } },
        consequent: { kind: "Literal", value: undefined, strategy: DYNAMIC },
        alternate: { kind: "ElementAccess", object: obj, index, strategy: DYNAMIC },
      });
    }
    const head = chainHead(n, obj);
    if (head) return continueChain(head, { kind: "ElementAccess", object: head.alternate, index, strategy: DYNAMIC });
    return { kind: "ElementAccess", object: obj, index, strategy: DYNAMIC };
  },
};

export const callExpressionLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isCallExpression(node),
  lower: (node, ctx) => {
    const n = node as ts.CallExpression;

    // Check if the callee is an optional property access (e.g. nothing?.toString())
    // or the call itself is optional (e.g. obj.fn?.())
    const calleeIsOptionalAccess = ts.isPropertyAccessExpression(n.expression) && n.expression.questionDotToken;
    const callIsOptional = !!(n as any).questionDotToken;

    if (calleeIsOptionalAccess) {
      // nothing?.toString() — the entire call should short-circuit
      const propAccess = n.expression as ts.PropertyAccessExpression;
      const obj = ctx.lowerExpression(propAccess.expression);
      const fullCallee: IRExpression = { kind: "PropertyAccess", object: obj, property: propAccess.name.text, strategy: DYNAMIC };
      const callExpr: IRExpression = {
        kind: "Call", callee: fullCallee, thisArg: obj,
        args: n.arguments.map(a => ctx.lowerExpression(a)), strategy: DYNAMIC,
      };
      // a?.b?.(x): when a is there but b is not, there is nothing to call
      const inner: IRExpression = callIsOptional
        ? {
          kind: "Conditional", strategy: DYNAMIC,
          condition: { kind: "BinaryOp", op: "==", strategy: DYNAMIC, left: fullCallee, right: { kind: "Literal", value: null, strategy: DYNAMIC } },
          consequent: { kind: "Literal", value: undefined, strategy: DYNAMIC },
          alternate: callExpr,
        }
        : callExpr;
      return markChain({
        kind: "Conditional", strategy: DYNAMIC,
        condition: { kind: "BinaryOp", op: "==", strategy: DYNAMIC, left: obj, right: { kind: "Literal", value: null, strategy: DYNAMIC } },
        consequent: { kind: "Literal", value: undefined, strategy: DYNAMIC },
        alternate: inner,
      });
    }

    let callee = ctx.lowerExpression(n.expression);
    // a?.b.f(x): the call is inside the chain's null check, with the object of the access as its receiver
    const chain = chainHead(n, callee);
    if (chain) {
      const target = chain.alternate;
      const receiver: IRExpression | null = target.kind === "PropertyAccess" || target.kind === "ElementAccess" ? target.object : null;
      const call: IRExpression = { kind: "Call", callee: target, thisArg: receiver, args: n.arguments.map(a => ctx.lowerExpression(a)), strategy: DYNAMIC };
      return continueChain(chain, callIsOptional
        ? {
          kind: "Conditional", strategy: DYNAMIC,
          condition: { kind: "BinaryOp", op: "==", strategy: DYNAMIC, left: target, right: { kind: "Literal", value: null, strategy: DYNAMIC } },
          consequent: { kind: "Literal", value: undefined, strategy: DYNAMIC },
          alternate: call,
        }
        : call);
    }
    let thisArg: IRExpression | null = null;
    if (callee.kind === "PropertyAccess") thisArg = callee.object;
    if (callee.kind === "ElementAccess") {
      // obj[key](args) keeps obj as the receiver; super[key](args) keeps the current this
      thisArg = callee.object.kind === "Identifier" && callee.object.name === "super"
        ? { kind: "Identifier", name: "this", binding: "local", strategy: DYNAMIC }
        : callee.object;
    }

    const callExpr: IRExpression = { kind: "Call", callee, thisArg, args: n.arguments.map(a => ctx.lowerExpression(a)), strategy: DYNAMIC };

    // obj.fn?.() — optional call: if callee is nullish, return undefined
    if (callIsOptional) {
      return markChain({
        kind: "Conditional", strategy: DYNAMIC,
        condition: { kind: "BinaryOp", op: "==", strategy: DYNAMIC, left: callee, right: { kind: "Literal", value: null, strategy: DYNAMIC } },
        consequent: { kind: "Literal", value: undefined, strategy: DYNAMIC },
        alternate: callExpr,
      });
    }

    return callExpr;
  },
};

export const newExpressionLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isNewExpression(node),
  lower: (node, ctx) => {
    const n = node as ts.NewExpression;
    return { kind: "New", callee: ctx.lowerExpression(n.expression), args: n.arguments?.map(a => ctx.lowerExpression(a)) ?? [], strategy: DYNAMIC };
  },
};
