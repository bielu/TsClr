using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Extensions.PackageShims.Statuses;

/// <summary>
/// Built-in compatible implementation of 'statuses' npm package.
/// Maps HTTP status codes to messages and vice versa.
/// </summary>
[JSExport(Module = "statuses")]
public static class StatusesModule
{
    internal static readonly Dictionary<int, string> CodeToMessage = new()
    {
        [100] = "Continue", [101] = "Switching Protocols", [102] = "Processing",
        [200] = "OK", [201] = "Created", [202] = "Accepted", [204] = "No Content",
        [301] = "Moved Permanently", [302] = "Found", [304] = "Not Modified",
        [307] = "Temporary Redirect", [308] = "Permanent Redirect",
        [400] = "Bad Request", [401] = "Unauthorized", [403] = "Forbidden",
        [404] = "Not Found", [405] = "Method Not Allowed", [406] = "Not Acceptable",
        [408] = "Request Timeout", [409] = "Conflict", [410] = "Gone",
        [413] = "Payload Too Large", [414] = "URI Too Long", [415] = "Unsupported Media Type",
        [422] = "Unprocessable Entity", [429] = "Too Many Requests",
        [500] = "Internal Server Error", [501] = "Not Implemented",
        [502] = "Bad Gateway", [503] = "Service Unavailable", [504] = "Gateway Timeout",
    };

    [JSExport("default")]
    public static JSValue GetDefault()
    {
        // Return a callable function with .codes, .message, .code properties attached
        var fn = new JSNativeFunction((_, args) =>
        {
            if (args.Length == 0) return JSValue.Undefined;
            var val = args[0];
            if (val.IsNumber)
            {
                var code = (int)val.AsNumber();
                return CodeToMessage.TryGetValue(code, out var msg) ? JSValue.FromString(msg) : JSValue.Undefined;
            }
            if (val.IsString)
            {
                var name = val.AsString().ToLowerInvariant();
                foreach (var (c, m) in CodeToMessage)
                    if (m.ToLowerInvariant() == name) return JSValue.FromDouble(c);
            }
            return JSValue.Undefined;
        }, "statuses");

        // Attach properties
        var messageObj = Realm.Current.CreateObject();
        var codeObj = Realm.Current.CreateObject();
        var codesArr = Realm.Current.CreateArray();
        foreach (var (code, msg) in CodeToMessage.OrderBy(kv => kv.Key))
        {
            messageObj.TsClrSet(code.ToString(), msg);
            codeObj.TsClrSet(msg, (double)code);
            codesArr.Push(JSValue.FromDouble(code));
        }
        fn.TsClrSet("message", messageObj);
        fn.TsClrSet("code", codeObj);
        fn.TsClrSet("codes", codesArr);

        // Empty, redirect, retry
        var emptyObj = Realm.Current.CreateObject();
        foreach (var c in new[] { 204, 205, 304 }) emptyObj.TsClrSet(c.ToString(), true);
        fn.TsClrSet("empty", emptyObj);

        var redirectObj = Realm.Current.CreateObject();
        foreach (var c in new[] { 300, 301, 302, 303, 305, 307, 308 }) redirectObj.TsClrSet(c.ToString(), true);
        fn.TsClrSet("redirect", redirectObj);

        return fn;
    }

    // Keep the old API for direct imports
    [JSIgnore]
    public static JSValue GetStatus(JSValue[] args)
    {
        if (args.Length == 0) return JSValue.Undefined;
        var val = args[0];
        if (val.IsNumber)
        {
            var code = (int)val.AsNumber();
            return CodeToMessage.TryGetValue(code, out var msg) ? JSValue.FromString(msg) : JSValue.Undefined;
        }
        if (val.IsString)
        {
            var name = val.AsString().ToLowerInvariant();
            foreach (var (code, msg) in CodeToMessage)
                if (msg.ToLowerInvariant() == name) return JSValue.FromDouble(code);
        }
        return JSValue.Undefined;
    }

    [JSExport("message")]
    public static JSValue Message
    {
        get
        {
            var obj = Realm.Current.CreateObject();
            foreach (var (code, msg) in CodeToMessage)
                obj.TsClrSet(code.ToString(), msg);
            return obj;
        }
    }

    [JSExport("code")]
    public static JSValue Code
    {
        get
        {
            var obj = Realm.Current.CreateObject();
            foreach (var (code, msg) in CodeToMessage)
                obj.TsClrSet(msg, (double)code);
            return obj;
        }
    }

    [JSExport("codes")]
    public static JSValue Codes
    {
        get
        {
            var arr = Realm.Current.CreateArray();
            foreach (var code in CodeToMessage.Keys.OrderBy(k => k))
                arr.Push(JSValue.FromDouble(code));
            return arr;
        }
    }

    [JSExport("empty")]
    public static JSValue Empty
    {
        get
        {
            var obj = Realm.Current.CreateObject();
            foreach (var code in new[] { 204, 205, 304 })
                obj.TsClrSet(code.ToString(), true);
            return obj;
        }
    }

    [JSExport("redirect")]
    public static JSValue Redirect
    {
        get
        {
            var obj = Realm.Current.CreateObject();
            foreach (var code in new[] { 300, 301, 302, 303, 305, 307, 308 })
                obj.TsClrSet(code.ToString(), true);
            return obj;
        }
    }

    [JSExport("retry")]
    public static JSValue Retry
    {
        get
        {
            var obj = Realm.Current.CreateObject();
            foreach (var code in new[] { 502, 503, 504 })
                obj.TsClrSet(code.ToString(), true);
            return obj;
        }
    }
}
