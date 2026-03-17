using System.Numerics;

namespace TsClr.Runtime;

/// <summary>
/// JavaScript BigInt primitive type.
/// Backed by .NET System.Numerics.BigInteger.
/// </summary>
public class JSBigInt : JSValue
{
    public BigInteger Value { get; }

    public JSBigInt(BigInteger value) => Value = value;

    public override JSType Type => JSType.BigInt;
    public override bool ToBoolean() => Value != 0;
    public override double ToNumber() => (double)Value;
    public override string ToStringJS() => Value.ToString();

    public static JSBigInt From(string text)
    {
        // Remove trailing 'n' if present
        var clean = text.EndsWith("n") ? text[..^1] : text;
        return new JSBigInt(BigInteger.Parse(clean));
    }

    // Arithmetic
    public static JSBigInt Add(JSBigInt a, JSBigInt b) => new(a.Value + b.Value);
    public static JSBigInt Subtract(JSBigInt a, JSBigInt b) => new(a.Value - b.Value);
    public static JSBigInt Multiply(JSBigInt a, JSBigInt b) => new(a.Value * b.Value);
    public static JSBigInt Divide(JSBigInt a, JSBigInt b) => new(a.Value / b.Value);
    public static JSBigInt Remainder(JSBigInt a, JSBigInt b) => new(a.Value % b.Value);
    public static JSValue Exponentiate(JSBigInt a, JSBigInt b) => new JSBigInt(BigInteger.Pow(a.Value, (int)b.Value));

    // Comparison
    public static bool LessThan(JSBigInt a, JSBigInt b) => a.Value < b.Value;
    public static bool GreaterThan(JSBigInt a, JSBigInt b) => a.Value > b.Value;
    public static bool LessOrEqual(JSBigInt a, JSBigInt b) => a.Value <= b.Value;
    public static bool GreaterOrEqual(JSBigInt a, JSBigInt b) => a.Value >= b.Value;
    public static bool Equal(JSBigInt a, JSBigInt b) => a.Value == b.Value;

    // Unary
    public static JSBigInt Negate(JSBigInt a) => new(-a.Value);
}
