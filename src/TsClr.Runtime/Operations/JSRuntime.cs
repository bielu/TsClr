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
        {
            // Symbol cannot be converted to string (ES §7.1.12)
            if (lprim.Type == JSType.Symbol) throw new CilBinding.JSTypeError("Cannot convert a Symbol value to a string");
            if (rprim.Type == JSType.Symbol) throw new CilBinding.JSTypeError("Cannot convert a Symbol value to a string");
            return JSValue.FromString(lprim.ToStringJS() + rprim.ToStringJS());
        }

        // Check BigInt again after ToPrimitive (e.g. Object(2n) unwraps to BigInt)
        if (lprim.Type == JSType.BigInt && rprim.Type == JSType.BigInt)
            return JSValue.FromBigInt(JSBigInt.Add(lprim.AsBigInt(), rprim.AsBigInt()));
        if (lprim.Type == JSType.BigInt || rprim.Type == JSType.BigInt) throw new JSTypeError("Cannot mix BigInt and other types, use explicit conversions");

        return JSNumber.Create(lprim.ToNumber() + rprim.ToNumber());
    }

    public static JSValue Subtract(JSValue lhs, JSValue rhs)
    {
        if (lhs.Type == JSType.BigInt && rhs.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.Subtract(lhs.AsBigInt(), rhs.AsBigInt()));
        var ln = ToNumeric(lhs); var rn = ToNumeric(rhs);
        if (ln.Type == JSType.BigInt && rn.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.Subtract(ln.AsBigInt(), rn.AsBigInt()));
        if (ln.Type == JSType.BigInt || rn.Type == JSType.BigInt) throw new JSTypeError("Cannot mix BigInt and other types, use explicit conversions");
        return JSNumber.Create(ln.ToNumber() - rn.ToNumber());
    }

    public static JSValue Multiply(JSValue lhs, JSValue rhs)
    {
        if (lhs.Type == JSType.BigInt && rhs.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.Multiply(lhs.AsBigInt(), rhs.AsBigInt()));
        var ln = ToNumeric(lhs); var rn = ToNumeric(rhs);
        if (ln.Type == JSType.BigInt && rn.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.Multiply(ln.AsBigInt(), rn.AsBigInt()));
        if (ln.Type == JSType.BigInt || rn.Type == JSType.BigInt) throw new JSTypeError("Cannot mix BigInt and other types, use explicit conversions");
        return JSNumber.Create(ln.ToNumber() * rn.ToNumber());
    }

    public static JSValue Divide(JSValue lhs, JSValue rhs)
    {
        if (lhs.Type == JSType.BigInt && rhs.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.Divide(lhs.AsBigInt(), rhs.AsBigInt()));
        var ln = ToNumeric(lhs); var rn = ToNumeric(rhs);
        if (ln.Type == JSType.BigInt && rn.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.Divide(ln.AsBigInt(), rn.AsBigInt()));
        if (ln.Type == JSType.BigInt || rn.Type == JSType.BigInt) throw new JSTypeError("Cannot mix BigInt and other types, use explicit conversions");
        return JSNumber.Create(ln.ToNumber() / rn.ToNumber());
    }

    public static JSValue Remainder(JSValue lhs, JSValue rhs)
    {
        if (lhs.Type == JSType.BigInt && rhs.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.Remainder(lhs.AsBigInt(), rhs.AsBigInt()));
        var ln = ToNumeric(lhs); var rn = ToNumeric(rhs);
        if (ln.Type == JSType.BigInt && rn.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.Remainder(ln.AsBigInt(), rn.AsBigInt()));
        if (ln.Type == JSType.BigInt || rn.Type == JSType.BigInt) throw new JSTypeError("Cannot mix BigInt and other types, use explicit conversions");
        return JSNumber.Create(ln.ToNumber() % rn.ToNumber());
    }

    public static JSValue Exponentiate(JSValue lhs, JSValue rhs)
    {
        if (lhs.Type == JSType.BigInt && rhs.Type == JSType.BigInt) return JSBigInt.Exponentiate(lhs.AsBigInt(), rhs.AsBigInt());
        var ln = ToNumeric(lhs); var rn = ToNumeric(rhs);
        if (ln.Type == JSType.BigInt && rn.Type == JSType.BigInt) return JSBigInt.Exponentiate(ln.AsBigInt(), rn.AsBigInt());
        if (ln.Type == JSType.BigInt || rn.Type == JSType.BigInt) throw new JSTypeError("Cannot mix BigInt and other types, use explicit conversions");
        return JSNumber.Create(Math.Pow(ln.ToNumber(), rn.ToNumber()));
    }

    // === Unary ===
    public static JSValue UnaryMinus(JSValue operand)
    {
        if (operand.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.Negate(operand.AsBigInt()));
        var prim = operand.ToPrimitive("number");
        if (prim.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.Negate(prim.AsBigInt()));
        return JSNumber.Create(-prim.ToNumber());
    }

    public static JSValue UnaryPlus(JSValue operand)
        => JSNumber.Create(operand.ToNumber());

    public static JSValue LogicalNot(JSValue operand)
        => JSValue.FromBool(!operand.ToBoolean());

    public static JSValue BitwiseNot(JSValue operand)
    {
        if (operand.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.BitwiseNot(operand.AsBigInt()));
        var n = ToNumeric(operand);
        if (n.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.BitwiseNot(n.AsBigInt()));
        return JSNumber.Create(~ToInt32(operand));
    }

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

    // === ToNumeric (ES §7.1.3): ToPrimitive + BigInt/Number validation ===
    // Throws TypeError for Symbol values. Returns BigInt or Number.
    public static JSValue Increment(JSValue value)
    {
        if (value.Type == JSType.Number) return JSNumber.Create(value.AsNumber() + 1);
        var number = ToNumeric(value);
        return number.Type == JSType.BigInt ? JSValue.FromBigInt(JSBigInt.Add(number.AsBigInt(), new JSBigInt(1L))) : JSNumber.Create(number.AsNumber() + 1);
    }

    public static JSValue Decrement(JSValue value)
    {
        if (value.Type == JSType.Number) return JSNumber.Create(value.AsNumber() - 1);
        var number = ToNumeric(value);
        return number.Type == JSType.BigInt ? JSValue.FromBigInt(JSBigInt.Subtract(number.AsBigInt(), new JSBigInt(1L))) : JSNumber.Create(number.AsNumber() - 1);
    }

    public static JSValue ToNumeric(JSValue val)
    {
        if (val.Type == JSType.BigInt || val.Type == JSType.Number) return val;
        var prim = val.ToPrimitive("number");
        if (prim.Type == JSType.BigInt) return prim;
        if (prim.Type == JSType.Symbol)
            throw new JSTypeError("Cannot convert a Symbol value to a number");
        return JSValue.FromDouble(prim.ToNumber());
    }

    // === Bitwise operations ===
    public static JSValue BitwiseAnd(JSValue lhs, JSValue rhs)
    {
        if (lhs.Type == JSType.BigInt && rhs.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.BitwiseAnd(lhs.AsBigInt(), rhs.AsBigInt()));
        var ln = ToNumeric(lhs); var rn = ToNumeric(rhs);
        if (ln.Type == JSType.BigInt && rn.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.BitwiseAnd(ln.AsBigInt(), rn.AsBigInt()));
        if (ln.Type == JSType.BigInt || rn.Type == JSType.BigInt) throw new JSTypeError("Cannot mix BigInt and other types, use explicit conversions");
        return JSNumber.Create(ToInt32(ln) & ToInt32(rn));
    }

    public static JSValue BitwiseOr(JSValue lhs, JSValue rhs)
    {
        if (lhs.Type == JSType.BigInt && rhs.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.BitwiseOr(lhs.AsBigInt(), rhs.AsBigInt()));
        var ln = ToNumeric(lhs); var rn = ToNumeric(rhs);
        if (ln.Type == JSType.BigInt && rn.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.BitwiseOr(ln.AsBigInt(), rn.AsBigInt()));
        if (ln.Type == JSType.BigInt || rn.Type == JSType.BigInt) throw new JSTypeError("Cannot mix BigInt and other types, use explicit conversions");
        return JSNumber.Create(ToInt32(ln) | ToInt32(rn));
    }

    public static JSValue BitwiseXor(JSValue lhs, JSValue rhs)
    {
        if (lhs.Type == JSType.BigInt && rhs.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.BitwiseXor(lhs.AsBigInt(), rhs.AsBigInt()));
        var ln = ToNumeric(lhs); var rn = ToNumeric(rhs);
        if (ln.Type == JSType.BigInt && rn.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.BitwiseXor(ln.AsBigInt(), rn.AsBigInt()));
        if (ln.Type == JSType.BigInt || rn.Type == JSType.BigInt) throw new JSTypeError("Cannot mix BigInt and other types, use explicit conversions");
        return JSNumber.Create(ToInt32(ln) ^ ToInt32(rn));
    }

    public static JSValue LeftShift(JSValue lhs, JSValue rhs)
    {
        if (lhs.Type == JSType.BigInt && rhs.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.LeftShift(lhs.AsBigInt(), rhs.AsBigInt()));
        var ln = ToNumeric(lhs); var rn = ToNumeric(rhs);
        if (ln.Type == JSType.BigInt && rn.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.LeftShift(ln.AsBigInt(), rn.AsBigInt()));
        if (ln.Type == JSType.BigInt || rn.Type == JSType.BigInt) throw new JSTypeError("Cannot mix BigInt and other types, use explicit conversions");
        return JSNumber.Create(ToInt32(ln) << (ToInt32(rn) & 0x1F));
    }

    public static JSValue SignedRightShift(JSValue lhs, JSValue rhs)
    {
        if (lhs.Type == JSType.BigInt && rhs.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.RightShift(lhs.AsBigInt(), rhs.AsBigInt()));
        var ln = ToNumeric(lhs); var rn = ToNumeric(rhs);
        if (ln.Type == JSType.BigInt && rn.Type == JSType.BigInt) return JSValue.FromBigInt(JSBigInt.RightShift(ln.AsBigInt(), rn.AsBigInt()));
        if (ln.Type == JSType.BigInt || rn.Type == JSType.BigInt) throw new JSTypeError("Cannot mix BigInt and other types, use explicit conversions");
        return JSNumber.Create(ToInt32(ln) >> (ToInt32(rn) & 0x1F));
    }

    public static JSValue UnsignedRightShift(JSValue lhs, JSValue rhs)
    {
        var ln = ToNumeric(lhs); var rn = ToNumeric(rhs);
        if (ln.Type == JSType.BigInt || rn.Type == JSType.BigInt) throw new JSTypeError("Cannot mix BigInt and other types, use explicit conversions");
        return JSNumber.Create((uint)ToInt32(ln) >> (ToInt32(rn) & 0x1F));
    }
}
