using System.Numerics;
using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// The BigInt function. It converts to a primitive and cannot be used with new,
/// so it is installed by hand like Symbol.
/// </summary>
public class BigIntConstructor : ICreatePrototype
{
    public static void Register(Environment.Realm realm)
    {
        var function = new JSFunction(Call, "BigInt", 1);
        function.DefineMethod("asIntN", AsIntN, 2);
        function.DefineMethod("asUintN", AsUintN, 2);
        var proto = realm.BigIntPrototype;
        proto.DefineMethod("toString", (thisArg, args) =>
        {
            var radix = args.Length > 0 && !args[0].IsUndefined ? (int)args[0].ToNumber() : 10;
            if (radix is < 2 or > 36) throw new JSRangeError("toString() radix must be between 2 and 36");
            return JSValue.FromString(This(thisArg).ToString(radix));
        });
        proto.DefineMethod("toLocaleString", (thisArg, _) => JSValue.FromString(This(thisArg).ToLocaleString()));
        proto.DefineMethod("valueOf", (thisArg, _) => JSValue.FromBigInt(This(thisArg)));
        proto.DefineOwnProperty("constructor", PropertyDescriptor.Data(JSValue.FromObject(function), writable: true, enumerable: false, configurable: true));
        function.DefineOwnProperty("prototype", PropertyDescriptor.Data(JSValue.FromObject(proto), writable: false, enumerable: false, configurable: false));
        realm.GlobalObject.TsClrSet("BigInt", function);
    }

    private static JSBigInt This(JSValue value) => value.Type == JSType.BigInt
        ? value.AsBigInt()
        : throw new JSTypeError("BigInt.prototype method called on a value that is not a BigInt");

    private static JSValue Argument(JSValue[] args, int index)
        => args.Length > index ? args[index] : JSValue.Undefined;

    private static JSValue Call(JSValue thisArg, JSValue[] args)
        => JSValue.FromBigInt(Convert(Argument(args, 0)));

    private static JSBigInt Convert(JSValue value)
    {
        if (value.Type == JSType.BigInt) return value.AsBigInt();
        if (value.IsNullOrUndefined || value.Type is JSType.Symbol)
            throw new JSTypeError("Cannot convert to a BigInt");
        if (value.Type == JSType.Number)
        {
            var number = value.ToNumber();
            if (!double.IsInteger(number)) throw new JSRangeError("Only integers can be converted to a BigInt");
            return new JSBigInt(new BigInteger(number));
        }
        if (value.Type == JSType.Boolean) return new JSBigInt(value.ToBoolean() ? 1 : 0);
        var text = value.ToStringJS().Trim();
        return text.Length == 0 ? new JSBigInt(0) : JSBigInt.From(text);
    }

    private static JSValue AsUintN(JSValue thisArg, JSValue[] args)
        => JSValue.FromBigInt(JSBigInt.AsUintN((int)Argument(args, 0).ToNumber(), Convert(Argument(args, 1))));

    private static JSValue AsIntN(JSValue thisArg, JSValue[] args)
        => JSValue.FromBigInt(JSBigInt.AsIntN((int)Argument(args, 0).ToNumber(), Convert(Argument(args, 1))));
}
