using System.Text.RegularExpressions;
using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;
using TsClr.Runtime.Globals;

namespace TsClr.Runtime.Node;

/// <summary>
///   import util from 'util';
///   util.format("hello %s", "world")
///   util.inspect(obj)
///   const readFileAsync = util.promisify(fs.readFile);
/// </summary>
[JSExport(Module = "util")]
public static class Util
{
    public static string Inspect(JSValue[] args) =>
        args.Length > 0 ? args[0].ToStringJS() : "undefined";

    public static string Format(JSValue[] args)
    {
        if (args.Length == 0) return "";
        var fmt = args[0].ToStringJS();
        var idx = 1;
        return Regex.Replace(fmt, "%[sdj%]", m =>
        {
            if (m.Value == "%%") return "%";
            if (idx >= args.Length) return m.Value;
            var arg = args[idx++];
            return m.Value switch
            {
                "%s" => arg.ToStringJS(),
                "%d" => arg.ToNumber().ToString(System.Globalization.CultureInfo.InvariantCulture),
                "%j" => arg.ToStringJS(),
                _ => m.Value
            };
        });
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

    public static UtilTypes Types => new();

    [JSExport]
    public class UtilTypes
    {
        public bool IsDate(JSValue[] args) => false;

        public bool IsRegExp(JSValue[] args) =>
            args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSRegExp;

        public bool IsPromise(JSValue[] args) =>
            args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSPromise;
    }
}
