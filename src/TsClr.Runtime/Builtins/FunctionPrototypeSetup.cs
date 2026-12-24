using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// Function.prototype methods: call, apply, bind.
/// These operate on thisArg (the function being invoked) so they can't use [JSExport].
/// Auto-discovered by JSBindingRegistry via ICreatePrototype.
/// </summary>
public class FunctionPrototypeSetup : ICreatePrototype
{
    public static void Register(Realm realm)
    {
        realm.FunctionPrototype.DefineMethod("call", Call, 1);
        if (realm.FunctionPrototype.GetOwnPropertyDescriptor("call")?.Value is { IsObject: true } call && call.AsObject() is JSFunction callFunction)
            callFunction.IsFunctionPrototypeCall = true;
        realm.FunctionPrototype.DefineMethod("apply", Apply, 2);
        realm.FunctionPrototype.DefineMethod("bind", Bind, 1);

        // %ThrowTypeError% for caller/arguments (ES §10.2.4)
        var thrower = realm.ThrowTypeError;
        realm.FunctionPrototype.DefineOwnProperty("caller",
            new PropertyDescriptor { Getter = thrower, Setter = thrower, Enumerable = false, Configurable = true });
        realm.FunctionPrototype.DefineOwnProperty("arguments",
            new PropertyDescriptor { Getter = thrower, Setter = thrower, Enumerable = false, Configurable = true });
    }

    public static JSValue Call(JSValue thisArg, JSValue[] args)
    {
        // thisArg is the function being called
        // args[0] is the 'this' to use, args[1..] are the call arguments
        var fn = thisArg;
        var callThis = args.Length > 0 ? args[0] : JSValue.Undefined;
        // Compiled async code calls everything this way; for a few arguments this is quicker than args[1..]
        return args.Length switch
        {
            0 or 1 => fn.Call(callThis),
            2 => fn.Call(callThis, args[1]),
            3 => fn.Call(callThis, args[1], args[2]),
            4 => fn.Call(callThis, args[1], args[2], args[3]),
            _ => fn.Call(callThis, args[1..])
        };
    }

    public static JSValue Apply(JSValue thisArg, JSValue[] args)
    {
        // thisArg is the function being called
        // args[0] is the 'this' to use, args[1] is an array of arguments
        var fn = thisArg;
        var callThis = args.Length > 0 ? args[0] : JSValue.Undefined;
        var argArray = args.Length > 1 ? args[1] : JSValue.Undefined;

        return fn.Call(callThis, ListFromArrayLike(argArray));
    }

    /// <summary>
    /// CreateListFromArrayLike (ES §7.3.18): arrays, arguments objects and anything with a length.
    /// Non-objects give an empty list.
    /// </summary>
    internal static JSValue[] ListFromArrayLike(JSValue value)
    {
        if (value.AsArray() is { } arr)
        {
            var items = new JSValue[arr.ArrayLength];
            for (var i = 0; i < arr.ArrayLength; i++)
                items[i] = arr.GetIndex(i);
            return items;
        }

        if (value.As<JSObject>() is null)
            return Array.Empty<JSValue>();

        var length = JSValue.GetProp(value, "length").ToNumber();
        var list = new JSValue[double.IsNaN(length) || length <= 0 ? 0 : checked((int)length)];
        for (var i = 0; i < list.Length; i++)
            list[i] = JSValue.GetProp(value, i.ToString());
        return list;
    }

    public static JSValue Bind(JSValue thisArg, JSValue[] args)
    {
        // thisArg is the function being bound
        // args[0] is the 'this' to bind, args[1..] are partial args
        var fn = thisArg;
        var boundThis = args.Length > 0 ? args[0] : JSValue.Undefined;
        // Nobody else holds the arguments of this call, so without bound ones they can be passed on as they are
        if (args.Length <= 1) return JSValue.FromObject(new JSNativeFunction((_, callArgs) => fn.Call(boundThis, callArgs)));

        var boundArgs = args[1..];
        return JSValue.FromObject(new JSNativeFunction((_, callArgs) =>
        {
            var allArgs = new JSValue[boundArgs.Length + callArgs.Length];
            boundArgs.CopyTo(allArgs, 0);
            callArgs.CopyTo(allArgs, boundArgs.Length);
            return fn.Call(boundThis, allArgs);
        }));
    }
}
