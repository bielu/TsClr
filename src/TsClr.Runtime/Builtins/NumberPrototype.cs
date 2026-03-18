using System.Globalization;
using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// Number.prototype methods and Number constructor with static methods.
/// </summary>
public static class NumberPrototype
{
    public static JSObject CreatePrototype()
    {
        var proto = new JSObject();

        // Number.prototype.toFixed(digits)
        proto.DefineMethod("toFixed", (thisArg, args) =>
        {
            var value = thisArg.ToNumber();
            var digits = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            if (digits is < 0 or > 100)
                throw new JSRangeError("toFixed() digits argument must be between 0 and 100");
            if (double.IsNaN(value)) return JSValue.FromString("NaN");
            if (double.IsInfinity(value)) return JSValue.FromString(value > 0 ? "Infinity" : "-Infinity");
            return JSValue.FromString(value.ToString("F" + digits, CultureInfo.InvariantCulture));
        }, 1);

        proto.DefineMethod("toString", (thisArg, args) =>
        {
            var value = thisArg.ToNumber();
            if (args.Length > 0 && !args[0].IsNullOrUndefined)
            {
                var radix = (int)args[0].ToNumber();
                if (radix is < 2 or > 36)
                    throw new JSRangeError("toString() radix must be between 2 and 36");
                if (radix == 10) return JSValue.FromString(JSNumber.Create(value).ToStringJS());
                return JSValue.FromString(Convert.ToString((long)value, radix));
            }
            return JSValue.FromString(JSNumber.Create(value).ToStringJS());
        }, 1);

        proto.DefineMethod("valueOf", (thisArg, _) => JSNumber.Create(thisArg.ToNumber()));

        return proto;
    }

    public static JSObject CreateConstructor(JSObject numberPrototype)
    {
        var numberCtor = new JSFunction(
            callTarget: (_, args) =>
            {
                if (args.Length == 0) return JSNumber.Zero;
                return JSNumber.Create(args[0].ToNumber());
            },
            constructTarget: (args, _) =>
            {
                // new Number() returns a Number object wrapper (simplified: just return number)
                if (args.Length == 0) return JSNumber.Zero;
                return JSNumber.Create(args[0].ToNumber());
            },
            name: "Number",
            length: 1
        );

        numberCtor.Set("prototype", numberPrototype);

        // Number.isInteger(value)
        numberCtor.DefineMethod("isInteger", (_, args) =>
        {
            if (args.Length == 0) return JSValue.False;
            var val = args[0];
            if (val.Type != JSType.Number) return JSValue.False;
            var num = val.AsNumber();
            if (double.IsNaN(num) || double.IsInfinity(num)) return JSValue.False;
            return JSValue.FromBool(Math.Floor(num) == num);
        }, 1);

        // Number.isNaN(value)
        numberCtor.DefineMethod("isNaN", (_, args) =>
        {
            if (args.Length == 0) return JSValue.False;
            var val = args[0];
            if (val.Type != JSType.Number) return JSValue.False;
            var num = val.AsNumber();
            return JSValue.FromBool(double.IsNaN(num));
        }, 1);

        // Number.isFinite(value)
        numberCtor.DefineMethod("isFinite", (_, args) =>
        {
            if (args.Length == 0) return JSValue.False;
            var val = args[0];
            if (val.Type != JSType.Number) return JSValue.False;
            var num = val.AsNumber();
            return JSValue.FromBool(!double.IsNaN(num) && !double.IsInfinity(num));
        }, 1);

        // Number.parseFloat(string)
        numberCtor.DefineMethod("parseFloat", (_, args) =>
        {
            var str = (args.Length > 0 ? args[0].ToStringJS() : "").Trim();
            if (double.TryParse(str, NumberStyles.Float, CultureInfo.InvariantCulture, out var result))
                return JSNumber.Create(result);
            return JSNumber.NaN;
        }, 1);

        // Number.parseInt(string, radix?)
        numberCtor.DefineMethod("parseInt", (_, args) =>
        {
            var str = (args.Length > 0 ? args[0].ToStringJS() : "").Trim();
            var radix = args.Length > 1 ? (int)args[1].ToNumber() : 0;
            if (radix == 0) radix = 10;
            if (radix is < 2 or > 36) return JSNumber.NaN;

            try
            {
                return JSNumber.Create(Convert.ToInt64(str, radix));
            }
            catch
            {
                return JSNumber.NaN;
            }
        }, 2);

        // Static constants
        numberCtor.Set("MAX_SAFE_INTEGER", 9007199254740991.0); // 2^53 - 1
        numberCtor.Set("MIN_SAFE_INTEGER", -9007199254740991.0);
        numberCtor.Set("EPSILON", 2.2204460492503131e-16);
        numberCtor.Set("MAX_VALUE", double.MaxValue);
        numberCtor.Set("MIN_VALUE", double.Epsilon); // smallest positive value
        numberCtor.Set("POSITIVE_INFINITY", double.PositiveInfinity);
        numberCtor.Set("NEGATIVE_INFINITY", double.NegativeInfinity);
        numberCtor.Set("NaN", JSNumber.NaN);

        // Number.isSafeInteger(value)
        numberCtor.DefineMethod("isSafeInteger", (_, args) =>
        {
            if (args.Length == 0) return JSValue.False;
            var val = args[0];
            if (val.Type != JSType.Number) return JSValue.False;
            var num = val.AsNumber();
            if (double.IsNaN(num) || double.IsInfinity(num)) return JSValue.False;
            if (Math.Floor(num) != num) return JSValue.False;
            return JSValue.FromBool(Math.Abs(num) <= 9007199254740991.0);
        }, 1);

        return numberCtor;
    }
}
