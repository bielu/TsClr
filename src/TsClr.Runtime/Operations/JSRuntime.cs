using System.Runtime.CompilerServices;
using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Operations;

/// <summary>
/// ECMAScript abstract operations — arithmetic, unary, and bitwise.
/// Spec reference: 04-ecmascript-semantics.md, 05-code-generation.md
/// </summary>
public static partial class JSRuntime
{
    /// <summary>
    /// Coerce thisArg for non-strict function calls (ES §9.2.1.2):
    /// undefined/null → globalThis, primitives → wrapped objects.
    /// Called from compiled non-arrow function bodies.
    /// </summary>
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static JSValue CoerceThisValue(JSValue thisArg)
    {
        if (thisArg.IsNullOrUndefined)
            return JSValue.FromObject(Environment.Realm.Current.GlobalObject);
        return thisArg;
    }

    // === Fast-path numeric operations: both operands known numeric at compile time ===
    // These skip ToPrimitive/BigInt checks for a significant speedup.

    /// <summary>Fast path: both operands known numeric at compile time.</summary>
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static JSValue AddNumeric(JSValue lhs, JSValue rhs)
        => JSNumber.Create(lhs.AsNumber() + rhs.AsNumber());

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static JSValue SubtractNumeric(JSValue lhs, JSValue rhs)
        => JSNumber.Create(lhs.AsNumber() - rhs.AsNumber());

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static JSValue MultiplyNumeric(JSValue lhs, JSValue rhs)
        => JSNumber.Create(lhs.AsNumber() * rhs.AsNumber());

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static JSValue DivideNumeric(JSValue lhs, JSValue rhs)
        => JSNumber.Create(lhs.AsNumber() / rhs.AsNumber());

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static JSValue RemainderNumeric(JSValue lhs, JSValue rhs)
        => JSNumber.Create(lhs.AsNumber() % rhs.AsNumber());

    // === Addition (ES §13.15.3 — the most complex operator) ===
    public static JSValue Add(JSValue lhs, JSValue rhs)
    {
        // Fast path: both already strings → direct concat
        if (lhs.Type == JSType.String && rhs.Type == JSType.String)
            return JSValue.FromString((string)lhs.AsString() + rhs.AsString());

        if (lhs.Type == JSType.BigInt && rhs.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.Add(lhs.AsBigInt(), rhs.AsBigInt()));

        var lprim = lhs.ToPrimitive();
        var rprim = rhs.ToPrimitive();

        if (lprim.Type == JSType.String || rprim.Type == JSType.String)
            return JSValue.FromString(lprim.ToStringJS() + rprim.ToStringJS());

        return JSNumber.Create(lprim.ToNumber() + rprim.ToNumber());
    }

    public static JSValue Subtract(JSValue lhs, JSValue rhs)
    {
        if (lhs.Type == JSType.BigInt && rhs.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.Subtract(lhs.AsBigInt(), rhs.AsBigInt()));
        return JSNumber.Create(lhs.ToNumber() - rhs.ToNumber());
    }

    public static JSValue Multiply(JSValue lhs, JSValue rhs)
    {
        if (lhs.Type == JSType.BigInt && rhs.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.Multiply(lhs.AsBigInt(), rhs.AsBigInt()));
        return JSNumber.Create(lhs.ToNumber() * rhs.ToNumber());
    }

    public static JSValue Divide(JSValue lhs, JSValue rhs)
    {
        if (lhs.Type == JSType.BigInt && rhs.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.Divide(lhs.AsBigInt(), rhs.AsBigInt()));
        return JSNumber.Create(lhs.ToNumber() / rhs.ToNumber());
    }

    public static JSValue Remainder(JSValue lhs, JSValue rhs)
    {
        if (lhs.Type == JSType.BigInt && rhs.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.Remainder(lhs.AsBigInt(), rhs.AsBigInt()));
        return JSNumber.Create(lhs.ToNumber() % rhs.ToNumber());
    }

    public static JSValue Exponentiate(JSValue lhs, JSValue rhs)
    {
        if (lhs.Type == JSType.BigInt && rhs.Type == JSType.BigInt) return JSBigInt.Exponentiate(lhs.AsBigInt(), rhs.AsBigInt());
        return JSNumber.Create(Math.Pow(lhs.ToNumber(), rhs.ToNumber()));
    }

    // === Unary ===
    public static JSValue UnaryMinus(JSValue operand)
    {
        if (operand.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.Negate(operand.AsBigInt()));
        return JSNumber.Create(-operand.ToNumber());
    }

    public static JSValue UnaryPlus(JSValue operand)
        => JSNumber.Create(operand.ToNumber());

    public static JSValue LogicalNot(JSValue operand)
        => JSValue.FromBool(!operand.ToBoolean());

    public static JSValue BitwiseNot(JSValue operand)
        => JSNumber.Create(~ToInt32(operand));

    public static JSValue TypeOf(JSValue value)
    {
        return JSValue.FromString(value.Type switch
        {
            JSType.Undefined => "undefined",
            JSType.Null => "object",  // yes, typeof null === "object"
            JSType.Boolean => "boolean",
            JSType.Number => "number",
            JSType.String => "string",
            JSType.Symbol => "symbol",
            JSType.BigInt => "bigint",
            JSType.Object when value.IsCallable => "function",
            JSType.Object => "object",
            _ => "undefined"
        });
    }

    // === Bitwise operations ===
    public static JSValue BitwiseAnd(JSValue lhs, JSValue rhs)
        => JSNumber.Create(ToInt32(lhs) & ToInt32(rhs));

    public static JSValue BitwiseOr(JSValue lhs, JSValue rhs)
        => JSNumber.Create(ToInt32(lhs) | ToInt32(rhs));

    public static JSValue BitwiseXor(JSValue lhs, JSValue rhs)
        => JSNumber.Create(ToInt32(lhs) ^ ToInt32(rhs));

    public static JSValue LeftShift(JSValue lhs, JSValue rhs)
        => JSNumber.Create(ToInt32(lhs) << (ToInt32(rhs) & 0x1F));

    public static JSValue SignedRightShift(JSValue lhs, JSValue rhs)
        => JSNumber.Create(ToInt32(lhs) >> (ToInt32(rhs) & 0x1F));

    public static JSValue UnsignedRightShift(JSValue lhs, JSValue rhs)
        => JSNumber.Create((uint)ToInt32(lhs) >> (ToInt32(rhs) & 0x1F));
}
