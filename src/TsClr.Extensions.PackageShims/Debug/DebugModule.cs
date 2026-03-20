using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Extensions.PackageShims.Debug;

/// <summary>
/// Built-in compatible implementation of the 'debug' npm package.
/// This takes precedence over the compiled npm version.
///   const debug = require('debug')('myapp');
///   debug('hello %s', 'world');
/// </summary>
[JSExport(Module = "debug")]
public static class DebugModule
{
    [JSExport("default")]
    public static JSValue CreateDebug(JSValue[] args)
    {
        var namespace_ = args.Length > 0 ? args[0].ToStringJS() : "";
        var enabled = IsEnabled(namespace_);

        var debugFn = new JSNativeFunction((_, callArgs) =>
        {
            if (!enabled) return JSValue.Undefined;
            var parts = new string[callArgs.Length];
            for (int i = 0; i < callArgs.Length; i++)
                parts[i] = callArgs[i].ToStringJS();
            var msg = parts.Length > 0 ? parts[0] : "";
            // Simple %s/%d substitution
            var idx = 1;
            msg = System.Text.RegularExpressions.Regex.Replace(msg, "%[sdj]", m =>
            {
                if (idx >= parts.Length) return m.Value;
                return parts[idx++];
            });
            System.Console.Error.WriteLine($"  {namespace_} {msg}");
            return JSValue.Undefined;
        }, namespace_);

        // Set properties on the debug function
        debugFn.TsClrSet("namespace", namespace_);
        debugFn.TsClrSet("enabled", enabled);
        debugFn.DefineMethod("enable", (_, a) => { _enabledNamespaces = a.Length > 0 ? a[0].ToStringJS() : ""; return JSValue.Undefined; });
        debugFn.DefineMethod("disable", (_, a) => { _enabledNamespaces = ""; return JSValue.Undefined; });

        return debugFn;
    }

    private static string _enabledNamespaces = System.Environment.GetEnvironmentVariable("DEBUG") ?? "";

    private static bool IsEnabled(string namespace_)
    {
        if (string.IsNullOrEmpty(_enabledNamespaces)) return false;
        if (_enabledNamespaces == "*") return true;
        return _enabledNamespaces.Contains(namespace_);
    }
}
