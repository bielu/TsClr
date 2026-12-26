using System.Globalization;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// Number.prototype methods + Number constructor installation.
/// Implements ICreatePrototype for auto-discovery — no manual wiring in Realm needed.
///
/// Prototype methods operate on `thisArg` (a number primitive), not a backing C# instance,
/// so they can't use the standard [JSExport] binding path.
/// </summary>
public class NumberPrototype : ICreatePrototype
{
    public static void Register(Realm realm)
    {
        var proto = realm.NumberPrototype;
        JSBindingRegistry.InstallPrototypeMethods(proto, typeof(NumberPrototype));

        // Number constructor — Number(x) converts to number, new Number(x) creates wrapper
        var numberCtor = new JSFunction(
            (_, args) => JSValue.FromDouble(args.Length > 0 ? FromAny(args[0]) : 0),
            (args, _) =>
            {
                var val = args.Length > 0 ? FromAny(args[0]) : 0.0;
                var obj = new JSObject { Prototype = proto };
                obj.SetInternalSlot("[[PrimitiveValue]]", (object)JSValue.FromDouble(val));
                return JSValue.FromObject(obj);
            },
            "Number", 1);
        numberCtor.TsClrSet("prototype", JSValue.FromObject(proto));

        // Install statics (isInteger, isNaN, MAX_SAFE_INTEGER, etc.)
        JSBindingRegistry.InstallMembersOnTarget(numberCtor, typeof(NumberStatics));

        realm.GlobalObject.TsClrSet("Number", JSValue.FromObject(numberCtor));
    }

    /// <summary>Number(value): unlike every implicit conversion, this one takes a BigInt</summary>
    private static double FromAny(JSValue value)
    {
        var primitive = value.ToPrimitive("number");
        return primitive.Type == JSType.BigInt ? primitive.AsBigInt().ToNumber() : primitive.ToNumber();
    }

    /// <summary>The digits of a number in a radix from 2 to 36, with as many fraction digits as tell it from its neighbours</summary>
    private static string ToRadix(double value, int radix)
    {
        if (double.IsNaN(value)) return "NaN";
        if (double.IsInfinity(value)) return value > 0 ? "Infinity" : "-Infinity";
        const string digits = "0123456789abcdefghijklmnopqrstuvwxyz";
        var magnitude = Math.Abs(value);
        var whole = Math.Floor(magnitude);
        var fraction = magnitude - whole;
        var small = whole < 18446744073709551616.0;
        if (small && fraction == 0) return JSBigInt.Digits((ulong)whole, radix, value < 0);
        var text = new System.Text.StringBuilder(small ? JSBigInt.Digits((ulong)whole, radix) : new JSBigInt(new System.Numerics.BigInteger(whole)).ToString(radix));
        // the half gap to the next double: digits past it say nothing about the value
        var delta = Math.Max(0.5 * (Math.BitIncrement(magnitude) - magnitude), double.Epsilon);
        if (fraction >= delta)
        {
            text.Append('.');
            do
            {
                fraction *= radix;
                delta *= radix;
                var digit = (int)fraction;
                fraction -= digit;
                if (fraction > 0.5 && fraction + delta > 1 && digit + 1 < radix) { digit++; fraction = 0; }
                text.Append(digits[digit]);
            } while (fraction >= delta);
        }
        return (value < 0 ? "-" : "") + text;
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue ToFixed(JSValue thisArg, JSValue[] args)
    {
        var value = thisArg.ToNumber();
        var digits = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        if (digits is < 0 or > 100)
            throw new JSRangeError("toFixed() digits argument must be between 0 and 100");
        if (double.IsNaN(value)) return JSValue.FromString("NaN");
        if (double.IsInfinity(value)) return JSValue.FromString(value > 0 ? "Infinity" : "-Infinity");
        return JSValue.FromString(value.ToString("F" + digits, CultureInfo.InvariantCulture));
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue ToString(JSValue thisArg, JSValue[] args)
    {
        var value = thisArg.ToNumber();
        if (args.Length > 0 && !args[0].IsNullOrUndefined)
        {
            var radix = (int)args[0].ToNumber();
            if (radix is < 2 or > 36)
                throw new JSRangeError("toString() radix must be between 2 and 36");
            if (radix == 10) return JSValue.FromString(value.ToString("G"));
            return JSValue.FromString(ToRadix(value, radix));
        }
        return JSValue.FromString(value.ToString("G"));
    }

    public static JSValue ValueOf(JSValue thisArg, JSValue[] _) => JSValue.FromDouble(thisArg.ToNumber());
}

/// <summary>
///   Number.isInteger(42)       // true
///   Number.isNaN(NaN)          // true
///   Number.MAX_SAFE_INTEGER    // 9007199254740991
///   Number.parseFloat("3.14")  // 3.14
/// </summary>
// No [JSExport] name — statics are installed on the Number constructor via ICreatePrototype
// because Number() has a non-standard calling convention (converts to number, not new-able as object)
public static class NumberStatics
{
    // Constants
    [JSExport("MAX_SAFE_INTEGER")] public static double MaxSafeInteger => 9007199254740991.0;
    [JSExport("MIN_SAFE_INTEGER")] public static double MinSafeInteger => -9007199254740991.0;
    [JSExport("EPSILON")] public static double Epsilon => 2.2204460492503131e-16;
    [JSExport("MAX_VALUE")] public static double MaxValue => double.MaxValue;
    [JSExport("MIN_VALUE")] public static double MinValue => double.Epsilon;
    [JSExport("POSITIVE_INFINITY")] public static double PosInfinity => double.PositiveInfinity;
    [JSExport("NEGATIVE_INFINITY")] public static double NegInfinity => double.NegativeInfinity;
    [JSExport("NaN")] public static double NaNValue => double.NaN;

    // Static methods
    public static bool IsInteger(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Number) return false;
        var num = args[0].AsNumber();
        return !double.IsNaN(num) && !double.IsInfinity(num) && Math.Floor(num) == num;
    }

    public static bool IsNaN(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Number) return false;
        return double.IsNaN(args[0].AsNumber());
    }

    public static bool IsFinite(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Number) return false;
        var num = args[0].AsNumber();
        return !double.IsNaN(num) && !double.IsInfinity(num);
    }

    public static bool IsSafeInteger(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Number) return false;
        var num = args[0].AsNumber();
        if (double.IsNaN(num) || double.IsInfinity(num) || Math.Floor(num) != num) return false;
        return Math.Abs(num) <= 9007199254740991.0;
    }

    public static double ParseFloat(string str) => Globals.Functions.ParseFloat(str);

    public static double ParseInt(JSValue[] args)
        => Globals.Functions.ParseInt(args.Length > 0 ? args[0].ToStringJS() : "undefined", args.Length > 1 ? args[1].ToNumber() : 0);
}
