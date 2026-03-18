using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Globals;

/// <summary>
/// Math object bindings — demonstrates typed parameters for performance.
///
/// Because parameters are native doubles, the binding system avoids
/// JSValue conversion overhead. The CIL emitter could potentially
/// emit direct calls to these static methods for known Math.* calls.
///
/// Compare the old approach:
///   math.DefineMethod("abs", (_, args) => {
///       var x = args.Length > 0 ? args[0].ToNumber() : double.NaN;
///       return JSValue.FromDouble(Math.Abs(x));
///   });
///
/// With the attribute approach:
///   [JSExport("abs")]
///   public static double Abs(double x) => Math.Abs(x);
/// </summary>
[JSExport("Math")]
public static class MathBindings
{
    // Constants
    [JSExport("PI")] public static double PI => Math.PI;
    [JSExport("E")] public static double E => Math.E;
    [JSExport("LN2")] public static double LN2 => Math.Log(2);
    [JSExport("LN10")] public static double LN10 => Math.Log(10);
    [JSExport("LOG2E")] public static double LOG2E => Math.Log2(Math.E);
    [JSExport("LOG10E")] public static double LOG10E => Math.Log10(Math.E);
    [JSExport("SQRT2")] public static double SQRT2 => Math.Sqrt(2);
    [JSExport("SQRT1_2")] public static double SQRT1_2 => Math.Sqrt(0.5);

    // Single-arg numeric functions — all take/return native double
    [JSExport("abs")] public static double Abs(double x) => Math.Abs(x);
    [JSExport("ceil")] public static double Ceil(double x) => Math.Ceiling(x);
    [JSExport("floor")] public static double Floor(double x) => Math.Floor(x);
    [JSExport("round")] public static double Round(double x) => Math.Round(x, MidpointRounding.AwayFromZero);
    [JSExport("trunc")] public static double Trunc(double x) => Math.Truncate(x);
    [JSExport("sqrt")] public static double Sqrt(double x) => Math.Sqrt(x);
    [JSExport("cbrt")] public static double Cbrt(double x) => Math.Cbrt(x);
    [JSExport("sign")] public static double Sign(double x) => x == 0 ? 0 : Math.Sign(x);
    [JSExport("sin")] public static double Sin(double x) => Math.Sin(x);
    [JSExport("cos")] public static double Cos(double x) => Math.Cos(x);
    [JSExport("tan")] public static double Tan(double x) => Math.Tan(x);
    [JSExport("asin")] public static double Asin(double x) => Math.Asin(x);
    [JSExport("acos")] public static double Acos(double x) => Math.Acos(x);
    [JSExport("atan")] public static double Atan(double x) => Math.Atan(x);
    [JSExport("log")] public static double Log(double x) => Math.Log(x);
    [JSExport("log2")] public static double Log2(double x) => Math.Log2(x);
    [JSExport("log10")] public static double Log10(double x) => Math.Log10(x);
    [JSExport("exp")] public static double Exp(double x) => Math.Exp(x);
    [JSExport("fround")] public static double Fround(double x) => (float)x;
    [JSExport("clz32")] public static double Clz32(double x) => System.Numerics.BitOperations.LeadingZeroCount((uint)(int)x);

    // Two-arg numeric functions
    [JSExport("pow")] public static double Pow(double x, double y) => Math.Pow(x, y);
    [JSExport("atan2")] public static double Atan2(double y, double x) => Math.Atan2(y, x);
    [JSExport("hypot")] public static double Hypot(double x, double y) => Math.Sqrt(x * x + y * y);
    [JSExport("imul")] public static double Imul(double x, double y) => (int)x * (int)y;

    // Variadic functions use JSValue[] for rest params
    [JSExport("max")]
    public static double Max(JSValue[] args)
    {
        if (args.Length == 0) return double.NegativeInfinity;
        double result = args[0].ToNumber();
        for (int i = 1; i < args.Length; i++)
        {
            var v = args[i].ToNumber();
            if (double.IsNaN(v)) return double.NaN;
            if (v > result) result = v;
        }
        return result;
    }

    [JSExport("min")]
    public static double Min(JSValue[] args)
    {
        if (args.Length == 0) return double.PositiveInfinity;
        double result = args[0].ToNumber();
        for (int i = 1; i < args.Length; i++)
        {
            var v = args[i].ToNumber();
            if (double.IsNaN(v)) return double.NaN;
            if (v < result) result = v;
        }
        return result;
    }

    [JSExport("random")]
    public static double Random() => System.Random.Shared.NextDouble();
}
