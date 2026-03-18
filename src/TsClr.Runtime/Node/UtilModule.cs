using TsClr.Runtime;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Node;

public static class UtilModule
{
    public static JSObject Create()
    {
        var util = Realm.Current.CreateObject();

        util.DefineMethod("inspect", (_, args) =>
            new JSString(args.Length > 0 ? args[0].ToStringJS() : "undefined"), 1);

        util.DefineMethod("format", (_, args) =>
        {
            if (args.Length == 0) return new JSString("");
            var fmt = args[0].ToStringJS();
            // Simple %s, %d, %j substitution
            var idx = 1;
            var result = System.Text.RegularExpressions.Regex.Replace(fmt, "%[sdj%]", m =>
            {
                if (m.Value == "%%") return "%";
                if (idx >= args.Length) return m.Value;
                var arg = args[idx++];
                return m.Value switch
                {
                    "%s" => arg.ToStringJS(),
                    "%d" => arg.ToNumber().ToString(System.Globalization.CultureInfo.InvariantCulture),
                    "%j" => arg.ToStringJS(), // simplified
                    _ => m.Value
                };
            });
            return new JSString(result);
        });

        util.DefineMethod("promisify", (_, args) =>
        {
            // promisify(fn) returns a function that returns a Promise
            var fn = args.Length > 0 ? args[0] : JSValue.Undefined;
            return new JSNativeFunction((_, callArgs) =>
            {
                var promise = new TsClr.Runtime.Async.JSPromise
                {
                    Prototype = Realm.Current.ObjectPrototype
                };
                var newArgs = new JSValue[callArgs.Length + 1];
                Array.Copy(callArgs, newArgs, callArgs.Length);
                newArgs[^1] = new JSNativeFunction((__, cbArgs) =>
                {
                    if (cbArgs.Length > 0 && !cbArgs[0].IsNullOrUndefined)
                        promise.Reject(cbArgs[0]);
                    else
                        promise.Resolve(cbArgs.Length > 1 ? cbArgs[1] : JSValue.Undefined);
                    return JSValue.Undefined;
                });
                fn.Call(JSValue.Undefined, newArgs);
                return promise;
            });
        }, 1);

        util.DefineMethod("types", (_, __) =>
        {
            var types = Realm.Current.CreateObject();
            types.DefineMethod("isDate", (_, a) => JSValue.False); // stub
            types.DefineMethod("isRegExp", (_, a) =>
                JSValue.FromBool(a.Length > 0 && a[0] is TsClr.Runtime.JSRegExp), 1);
            types.DefineMethod("isPromise", (_, a) =>
                JSValue.FromBool(a.Length > 0 && a[0] is TsClr.Runtime.Async.JSPromise), 1);
            return types;
        });

        return util;
    }
}
