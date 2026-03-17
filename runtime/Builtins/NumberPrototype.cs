using System.Globalization;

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
            if (digits < 0 || digits > 100)
                throw new JSRangeError("toFixed() digits argument must be between 0 and 100");
            if (double.IsNaN(value)) return new JSString("NaN");
            if (double.IsInfinity(value)) return new JSString(value > 0 ? "Infinity" : "-Infinity");
            return new JSString(value.ToString("F" + digits, CultureInfo.InvariantCulture));
        }, 1);

        proto.DefineMethod("toString", (thisArg, args) =>
        {
            var value = thisArg.ToNumber();
            if (args.Length > 0 && !args[0].IsNullOrUndefined)
            {
                var radix = (int)args[0].ToNumber();
                if (radix < 2 || radix > 36)
                    throw new JSRangeError("toString() radix must be between 2 and 36");
                if (radix == 10) return new JSString(new JSNumber(value).ToStringJS());
                return new JSString(Convert.ToString((long)value, radix));
            }
            return new JSString(new JSNumber(value).ToStringJS());
        }, 1);

        proto.DefineMethod("valueOf", (thisArg, _) => new JSNumber(thisArg.ToNumber()));

        return proto;
    }

    public static JSObject CreateConstructor(JSObject numberPrototype)
    {
        var numberCtor = new JSFunction(
            callTarget: (_, args) =>
            {
                if (args.Length == 0) return JSNumber.Zero;
                return new JSNumber(args[0].ToNumber());
            },
            constructTarget: (args, _) =>
            {
                // new Number() returns a Number object wrapper (simplified: just return number)
                if (args.Length == 0) return JSNumber.Zero;
                return new JSNumber(args[0].ToNumber());
            },
            name: "Number",
            length: 1
        );

        numberCtor.Set(new JSString("prototype"), numberPrototype);

        // Number.isInteger(value)
        numberCtor.DefineMethod("isInteger", (_, args) =>
        {
            if (args.Length == 0) return JSValue.False;
            var val = args[0];
            if (val is not JSNumber num) return JSValue.False;
            if (double.IsNaN(num.Value) || double.IsInfinity(num.Value)) return JSValue.False;
            return JSValue.FromBool(Math.Floor(num.Value) == num.Value);
        }, 1);

        // Number.isNaN(value)
        numberCtor.DefineMethod("isNaN", (_, args) =>
        {
            if (args.Length == 0) return JSValue.False;
            var val = args[0];
            if (val is not JSNumber num) return JSValue.False;
            return JSValue.FromBool(double.IsNaN(num.Value));
        }, 1);

        // Number.isFinite(value)
        numberCtor.DefineMethod("isFinite", (_, args) =>
        {
            if (args.Length == 0) return JSValue.False;
            var val = args[0];
            if (val is not JSNumber num) return JSValue.False;
            return JSValue.FromBool(!double.IsNaN(num.Value) && !double.IsInfinity(num.Value));
        }, 1);

        // Number.parseFloat(string)
        numberCtor.DefineMethod("parseFloat", (_, args) =>
        {
            var str = (args.Length > 0 ? args[0].ToStringJS() : "").Trim();
            if (double.TryParse(str, NumberStyles.Float, CultureInfo.InvariantCulture, out var result))
                return new JSNumber(result);
            return JSNumber.NaN;
        }, 1);

        // Number.parseInt(string, radix?)
        numberCtor.DefineMethod("parseInt", (_, args) =>
        {
            var str = (args.Length > 0 ? args[0].ToStringJS() : "").Trim();
            var radix = args.Length > 1 ? (int)args[1].ToNumber() : 0;
            if (radix == 0) radix = 10;
            if (radix < 2 || radix > 36) return JSNumber.NaN;

            try
            {
                return new JSNumber(Convert.ToInt64(str, radix));
            }
            catch
            {
                return JSNumber.NaN;
            }
        }, 2);

        // Static constants
        numberCtor.Set(new JSString("MAX_SAFE_INTEGER"), new JSNumber(9007199254740991.0)); // 2^53 - 1
        numberCtor.Set(new JSString("MIN_SAFE_INTEGER"), new JSNumber(-9007199254740991.0));
        numberCtor.Set(new JSString("EPSILON"), new JSNumber(2.2204460492503131e-16));
        numberCtor.Set(new JSString("MAX_VALUE"), new JSNumber(double.MaxValue));
        numberCtor.Set(new JSString("MIN_VALUE"), new JSNumber(double.Epsilon)); // smallest positive value
        numberCtor.Set(new JSString("POSITIVE_INFINITY"), new JSNumber(double.PositiveInfinity));
        numberCtor.Set(new JSString("NEGATIVE_INFINITY"), new JSNumber(double.NegativeInfinity));
        numberCtor.Set(new JSString("NaN"), JSNumber.NaN);

        // Number.isSafeInteger(value)
        numberCtor.DefineMethod("isSafeInteger", (_, args) =>
        {
            if (args.Length == 0) return JSValue.False;
            var val = args[0];
            if (val is not JSNumber num) return JSValue.False;
            if (double.IsNaN(num.Value) || double.IsInfinity(num.Value)) return JSValue.False;
            if (Math.Floor(num.Value) != num.Value) return JSValue.False;
            return JSValue.FromBool(Math.Abs(num.Value) <= 9007199254740991.0);
        }, 1);

        return numberCtor;
    }
}
