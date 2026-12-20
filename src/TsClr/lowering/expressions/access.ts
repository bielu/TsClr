import * as ts from "../../syntax";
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

/** The chain with `link` applied to its value, inside all of its null checks (`a?.b?.(x).c` has two) */
function continueChain(head: CondExpr, link: (value: IRExpression) => IRExpression): CondExpr {
  const { alternate } = head;
  const next = chainHeads.has(alternate) ? continueChain(alternate as CondExpr, link) : link(alternate);
  return markChain({ ...head, alternate: next });
}

/** `delete a?.b`: true when the chain stops early, otherwise the deletion of its last member */
export function deleteInChain(operand: IRExpression): IRExpression | null {
  if (!chainHeads.has(operand)) return null;
  const chain = continueChain(operand as CondExpr, member => ({ kind: "UnaryOp", op: "delete", operand: member, strategy: DYNAMIC }));
  const stopped = (c: CondExpr): CondExpr => ({
    ...c, consequent: { kind: "Literal", value: true, strategy: DYNAMIC },
    alternate: chainHeads.has(c.alternate) ? stopped(c.alternate as CondExpr) : c.alternate,
  });
  return stopped(chain);
}

let heldCount = 0;

/**
 * A value that is used twice, as by the null check of a `?.` and by the rest of the chain: `first` evaluates it and keeps it in a
 * temporary, `again` reads that. A variable can simply be read twice, and `super` is not a value.
 */
export function hold(e: IRExpression): { first: IRExpression; again: IRExpression } {
  if (e.kind === "Identifier" || e.kind === "Literal") return { first: e, again: e };
  const name = `$held_${heldCount++}`;
  return {
    first: { kind: "UnaryOp", op: "hold", operand: e, heldAs: name, strategy: DYNAMIC },
    again: { kind: "Identifier", name, binding: "local", strategy: DYNAMIC },
  };
}

/** `tested == null ? undefined : alternate`, the head of a chain */
function unlessNullish(tested: IRExpression, alternate: IRExpression): CondExpr {
  return markChain({
    kind: "Conditional", strategy: DYNAMIC,
    condition: { kind: "BinaryOp", op: "==", strategy: DYNAMIC, left: tested, right: { kind: "Literal", value: null, strategy: DYNAMIC } },
    consequent: { kind: "Literal", value: undefined, strategy: DYNAMIC },
    alternate,
  });
}

/** What a call of `callee` gets as its `this` */
function receiverOf(callee: IRExpression): IRExpression | null {
  if (callee.kind === "PropertyAccess") return callee.object;
  if (callee.kind !== "ElementAccess") return null;
  // obj[key](args) keeps obj as the receiver; super[key](args) keeps the current this
  return callee.object.kind === "Identifier" && callee.object.name === "super"
    ? { kind: "Identifier", name: "this", binding: "local", strategy: DYNAMIC }
    : callee.object;
}

/** `callee?.(args)`: the function, and the object it is read from, are evaluated once */
function optionalCall(callee: IRExpression, args: IRExpression[]): CondExpr {
  const isSuper = (callee.kind === "PropertyAccess" || callee.kind === "ElementAccess")
    && callee.object.kind === "Identifier" && callee.object.name === "super";
  // The rewriting of super looks for a call of a member of it
  if (isSuper) return unlessNullish(callee, { kind: "Call", callee, thisArg: receiverOf(callee), args, strategy: DYNAMIC });
  let thisArg: IRExpression | null = null;
  if (callee.kind === "PropertyAccess" || callee.kind === "ElementAccess") {
    const object = hold(callee.object);
    callee = { ...callee, object: object.first };
    thisArg = object.again;
  }
  const fn = hold(callee);
  return unlessNullish(fn.first, { kind: "Call", callee: fn.again, thisArg, args, strategy: DYNAMIC });
}

export const propertyAccessLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isPropertyAccessExpression(node),
  lower: (node, ctx) => {
    const n = node as ts.PropertyAccessExpression;
    const obj = ctx.lowerExpression(n.expression);
    const prop = manglePropertyName(n.name);
    if (n.questionDotToken) {
      // a?.b → a == null ? undefined : a.b
      const { first, again } = hold(obj);
      return unlessNullish(first, { kind: "PropertyAccess", object: again, property: prop, strategy: DYNAMIC });
    }
    const head = chainHead(n, obj);
    if (head) return continueChain(head, object => ({ kind: "PropertyAccess", object, property: prop, strategy: DYNAMIC }));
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
      const { first, again } = hold(obj);
      return unlessNullish(first, { kind: "ElementAccess", object: again, index, strategy: DYNAMIC });
    }
    const head = chainHead(n, obj);
    if (head) return continueChain(head, object => ({ kind: "ElementAccess", object, index, strategy: DYNAMIC }));
    return { kind: "ElementAccess", object: obj, index, strategy: DYNAMIC };
  },
};

export const callExpressionLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isCallExpression(node),
  lower: (node, ctx) => {
    const n = node as ts.CallExpression;
    const callee = ctx.lowerExpression(n.expression);
    const args = n.arguments.map(a => ctx.lowerExpression(a));
    const isOptional = !!(n as any).questionDotToken;
    const call = (fn: IRExpression): IRExpression => isOptional ? optionalCall(fn, args)
      : { kind: "Call", callee: fn, thisArg: receiverOf(fn), args, strategy: DYNAMIC };
    // a?.f(x), a?.b.f(x): the call is inside the chain's null check, with the object of the access as its receiver
    const chain = chainHead(n, callee);
    return chain ? continueChain(chain, call) : call(callee);
  },
};

export const newExpressionLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isNewExpression(node),
  lower: (node, ctx) => {
    const n = node as ts.NewExpression;
    return { kind: "New", callee: ctx.lowerExpression(n.expression), args: n.arguments?.map(a => ctx.lowerExpression(a)) ?? [], strategy: DYNAMIC };
  },
};
