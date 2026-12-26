using System.Numerics;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// JavaScript BigInt primitive type.
/// No longer extends JSValue — wrapped via JSValue.FromBigInt().
/// </summary>
public class JSBigInt(BigInteger value)
{
    private BigInteger Value { get; } = value;

    public bool ToBoolean() => Value != 0;
    public double ToNumber() => (double)Value;
    public string ToStringJS() => Value.ToString();

    /// <summary>The digits in a radix from 2 to 36</summary>
    public string ToString(int radix)
    {
        if (radix == 10 || Value.IsZero) return Value.ToString();
        var magnitude = BigInteger.Abs(Value);
        if (magnitude <= ulong.MaxValue) return Digits((ulong)magnitude, radix, Value.Sign < 0);
        var digits = new System.Text.StringBuilder();
        for (var rest = BigInteger.Abs(Value); !rest.IsZero; rest /= radix) digits.Insert(0, "0123456789abcdefghijklmnopqrstuvwxyz"[(int)(rest % radix)]);
        if (Value.Sign < 0) digits.Insert(0, '-');
        return digits.ToString();
    }

    /// <summary>The digits of a whole number of up to 64 bits, without a BigInteger for each of them</summary>
    internal static string Digits(ulong value, int radix, bool negative = false)
    {
        Span<char> text = stackalloc char[65];
        var start = text.Length;
        do
        {
            var (rest, digit) = Math.DivRem(value, (ulong)radix);
            text[--start] = "0123456789abcdefghijklmnopqrstuvwxyz"[(int)digit];
            value = rest;
        } while (value != 0);
        if (negative) text[--start] = '-';
        return new string(text[start..]);
    }

    public string ToLocaleString() => Value.ToString("N0", System.Globalization.CultureInfo.GetCultureInfo("en-US"));

    public static JSBigInt From(string text)
    {
        var clean = text.EndsWith("n") ? text[..^1] : text;
        if (clean.StartsWith("0x", StringComparison.OrdinalIgnoreCase))
        {
            // Prefix with 0 to ensure positive (BigInteger.Parse treats leading high bit as sign)
            return new JSBigInt(BigInteger.Parse("0" + clean[2..], System.Globalization.NumberStyles.HexNumber));
        }
        if (clean.StartsWith("0o", StringComparison.OrdinalIgnoreCase))
        {
            BigInteger result = 0;
            foreach (var c in clean[2..])
                result = result * 8 + (c - '0');
            return new JSBigInt(result);
        }
        if (clean.StartsWith("0b", StringComparison.OrdinalIgnoreCase))
        {
            BigInteger result = 0;
            foreach (var c in clean[2..])
                result = result * 2 + (c - '0');
            return new JSBigInt(result);
        }
        return new JSBigInt(BigInteger.Parse(clean));
    }

    /// <summary>The low bits of a value, read as unsigned</summary>
    public static JSBigInt AsUintN(int bits, JSBigInt a) => new(a.Value & ((BigInteger.One << bits) - 1));

    /// <summary>The low bits of a value, read as two's complement</summary>
    public static JSBigInt AsIntN(int bits, JSBigInt a)
    {
        var low = AsUintN(bits, a).Value;
        return new(bits > 0 && low >= BigInteger.One << (bits - 1) ? low - (BigInteger.One << bits) : low);
    }

    /// <summary>The value modulo 2^64, as stored by a 64-bit typed view</summary>
    public ulong Low64Bits() => (ulong)(Value & ulong.MaxValue);

    // Arithmetic
    public static JSBigInt Add(JSBigInt a, JSBigInt b) => new(a.Value + b.Value);
    public static JSBigInt Subtract(JSBigInt a, JSBigInt b) => new(a.Value - b.Value);
    public static JSBigInt Multiply(JSBigInt a, JSBigInt b) => new(a.Value * b.Value);
    public static JSBigInt Divide(JSBigInt a, JSBigInt b)
    {
        if (b.Value.IsZero) throw new JSRangeError("Division by zero");
        return new(a.Value / b.Value);
    }
    public static JSBigInt Remainder(JSBigInt a, JSBigInt b)
    {
        if (b.Value.IsZero) throw new JSRangeError("Division by zero");
        return new(a.Value % b.Value);
    }
    public static JSValue Exponentiate(JSBigInt a, JSBigInt b)
    {
        if (b.Value < 0) throw new JSRangeError("Exponent must be positive");
        return JSValue.FromBigInt(new JSBigInt(BigInteger.Pow(a.Value, (int)b.Value)));
    }

    // Comparison
    public static bool LessThan(JSBigInt a, JSBigInt b) => a.Value < b.Value;
    public static bool GreaterThan(JSBigInt a, JSBigInt b) => a.Value > b.Value;
    public static bool LessOrEqual(JSBigInt a, JSBigInt b) => a.Value <= b.Value;
    public static bool GreaterOrEqual(JSBigInt a, JSBigInt b) => a.Value >= b.Value;
    public static bool Equal(JSBigInt a, JSBigInt b) => a.Value == b.Value;

    // Bitwise
    public static JSBigInt BitwiseAnd(JSBigInt a, JSBigInt b) => new(a.Value & b.Value);
    public static JSBigInt BitwiseOr(JSBigInt a, JSBigInt b) => new(a.Value | b.Value);
    public static JSBigInt BitwiseXor(JSBigInt a, JSBigInt b) => new(a.Value ^ b.Value);
    public static JSBigInt LeftShift(JSBigInt a, JSBigInt b) => new(a.Value << (int)b.Value);
    public static JSBigInt RightShift(JSBigInt a, JSBigInt b) => new(a.Value >> (int)b.Value);
    public static JSBigInt BitwiseNot(JSBigInt a) => new(~a.Value);

    // Unary
    public static JSBigInt Negate(JSBigInt a) => new(-a.Value);
}
