using System.Text.RegularExpressions;
using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;
using TsClr.Runtime.Globals;

namespace TsClr.Node;

/// <summary>
///   import util from 'util';
///   util.format("hello %s", "world")
///   util.inspect(obj)
///   const readFileAsync = util.promisify(fs.readFile);
/// </summary>
[JSExport(Module = "util")]
public static class Util
{
    public static string Inspect(JSValue[] args) => args.Length > 0 ? args[0].ToStringJS() : "undefined";

    public static string Format(JSValue[] args)
    {
        if (args.Length == 0)
        {
            return "";
        }
        
        var fmt = args[0].ToStringJS();
        var idx = 1;
        
        var result = Regex.Replace(fmt, "%[sdijfoO%]", m =>
        {
            if (m.Value == "%%") return "%";
            if (idx >= args.Length) return m.Value;
            var arg = args[idx++];
            return m.Value switch
            {
                "%s" => arg.ToStringJS(),
                "%d" or "%f" => arg.ToNumber().ToString(System.Globalization.CultureInfo.InvariantCulture),
                "%i" => ((int)arg.ToNumber()).ToString(),
                "%j" => Json.StringifyExport([arg]).ToStringJS(),
                "%o" or "%O" => arg.ToStringJS(),
                _ => m.Value
            };
        });
        
        // Append remaining args separated by spaces (Node.js behavior)
        while (idx < args.Length)
        {
            result += " " + args[idx++].ToStringJS();
        }
        return result;
    }

    public static JSValue Promisify(JSValue[] args)
    {
        var fn = args.Length > 0 ? args[0] : JSValue.Undefined;
        return JSValue.FromObject(new JSNativeFunction((_, callArgs) =>
        {
            var promise = new JSPromise { Prototype = Realm.Current.ObjectPrototype };
            var newArgs = new JSValue[callArgs.Length + 1];
            Array.Copy(callArgs, newArgs, callArgs.Length);
            newArgs[^1] = JSValue.FromObject(new JSNativeFunction((__, cbArgs) =>
            {
                if (cbArgs.Length > 0 && !cbArgs[0].IsNullOrUndefined)
                    promise.Reject(cbArgs[0]);
                else
                    promise.Resolve(cbArgs.Length > 1 ? cbArgs[1] : JSValue.Undefined);
                return JSValue.Undefined;
            }));
            fn.Call(JSValue.Undefined, newArgs);
            return JSValue.FromObject(promise);
        }));
    }

    public static JSValue Deprecate(JSValue[] args)
    {
        // Return the function as-is — we don't emit deprecation warnings in AOT
        return args.Length > 0 ? args[0] : JSValue.Undefined;
    }

    public static JSValue Inherits(JSValue[] args)
    {
        if (args.Length < 2)
        {
            return JSValue.Undefined;
        }
        
        var ctor = args[0];
        var superCtor = args[1];
        if (!ctor.IsCallable || !superCtor.IsCallable)
        {
            return JSValue.Undefined;
        }
        
        var superProto = superCtor.TsClrGet("prototype");
        if (superProto.IsObject)
        {
            var newProto = Realm.Current.CreateObject();
            newProto.Prototype = superProto.AsObject();
            newProto.TsClrSet("constructor", ctor);
            ctor.AsObject().TsClrSet("prototype", newProto);
        }
        ctor.AsObject().TsClrSet("super_", superCtor);
        return JSValue.Undefined;
    }

    public static bool IsDeepStrictEqual(JSValue[] args)
    {
        return args.Length >= 2 && DeepEqual(args[0], args[1]);
    }

    public static JSValue Callbackify(JSValue[] args)
    {
        var fn = args.Length > 0 ? args[0] : JSValue.Undefined;
        return JSValue.FromObject(new JSNativeFunction((_, callArgs) =>
        {
            var callback = callArgs.Length > 0 ? callArgs[^1] : JSValue.Undefined;
            var fnArgs = callArgs.Length > 1 ? callArgs[..^1] : Array.Empty<JSValue>();
            var result = fn.Call(JSValue.Undefined, fnArgs);
            if (result.IsPromise)
            {
                var p = result.AsPromise()!;
                p.Then(
                    JSValue.FromObject(new JSNativeFunction((__, a) => { callback.Call(JSValue.Undefined, [JSValue.Null, a.Length > 0 ? a[0] : JSValue.Undefined]); return JSValue.Undefined; })),
                    JSValue.FromObject(new JSNativeFunction((__, a) => { callback.Call(JSValue.Undefined, [a.Length > 0 ? a[0] : JSValue.Undefined]); return JSValue.Undefined; }))
                );
            }
            else
            {
                callback.Call(JSValue.Undefined, [JSValue.Null, result]);
            }
            return JSValue.Undefined;
        }));
    }

    [JSIgnore]
    private static bool DeepEqual(JSValue a, JSValue b)
    {
        if (a.Type != b.Type) return false;
        if (a.IsNumber) return a.AsNumber() == b.AsNumber() || (double.IsNaN(a.AsNumber()) && double.IsNaN(b.AsNumber()));
        if (a.IsString) return a.AsString() == b.AsString();
        if (a.IsBoolean) return a.ToBoolean() == b.ToBoolean();
        if (a.IsNullOrUndefined) return true;
        if (!a.IsObject || !b.IsObject) return false;
        var objA = a.AsObject();
        var objB = b.AsObject();
        var keysA = objA.OwnPropertyKeys();
        var keysB = objB.OwnPropertyKeys();
        if (keysA.Length != keysB.Length) return false;
        foreach (var key in keysA)
        {
            if (!DeepEqual(objA.TsClrGet(key), objB.TsClrGet(key))) return false;
        }
        return true;
    }

    public static UtilTypes Types => new();

    [JSExport]
    public class UtilTypes : JSObject
    {
        public bool IsDate(JSValue[] args) => args.Length > 0 && args[0].IsObject && args[0].AsObject() is Runtime.Builtins.Date;

        public bool IsRegExp(JSValue[] args) =>
            args.Length > 0 && args[0].IsRegExp;

        public bool IsPromise(JSValue[] args) =>
            args.Length > 0 && args[0].IsPromise;

        public bool IsArray(JSValue[] args) => args.Length > 0 && args[0].IsArray;
        public bool IsMap(JSValue[] args) => args.Length > 0 && args[0].IsObject && (args[0].AsObject() is Runtime.Builtins.Map || args[0].AsObject().GetInternalSlot<object>("[[Backing]]") is Runtime.Builtins.Map);
        public bool IsSet(JSValue[] args) => args.Length > 0 && args[0].IsObject && (args[0].AsObject() is Runtime.Builtins.Set || args[0].AsObject().GetInternalSlot<object>("[[Backing]]") is Runtime.Builtins.Set);
        public bool IsTypedArray(JSValue[] args) => args.Length > 0 && args[0].IsObject && args[0].AsObject().HasInternalSlot("[[TypedArrayData]]");
        public bool IsArrayBuffer(JSValue[] args) => args.Length > 0 && args[0].IsObject && args[0].AsObject().HasInternalSlot("[[ArrayBufferData]]");
        public bool IsFunction(JSValue[] args) => args.Length > 0 && args[0].IsFunction;
    }
}
