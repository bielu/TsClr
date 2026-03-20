using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Extensions.PackageShims.ProxyAddr;

/// <summary>
/// Built-in compatible implementation of 'proxy-addr' npm package.
/// </summary>
[JSExport(Module = "proxy-addr")]
public static class ProxyAddrModule
{
    [JSExport("default")]
    public static JSValue ProxyAddr(JSValue[] args)
    {
        // Basic implementation: return the first address
        // Real proxy-addr inspects X-Forwarded-For headers
        if (args.Length > 0 && args[0].IsObject)
        {
            var req = args[0].AsObject();
            var conn = req.TsClrGet("connection");
            if (!conn.IsNullOrUndefined)
            {
                var remoteAddr = conn.TsClrGet("remoteAddress");
                if (!remoteAddr.IsNullOrUndefined) return remoteAddr;
            }
            var socket = req.TsClrGet("socket");
            if (!socket.IsNullOrUndefined)
            {
                var remoteAddr = socket.TsClrGet("remoteAddress");
                if (!remoteAddr.IsNullOrUndefined) return remoteAddr;
            }
        }
        return JSValue.FromString("127.0.0.1");
    }

    [JSExport("all")]
    public static JSValue All(JSValue[] args)
    {
        var arr = Realm.Current.CreateArray();
        arr.Push(JSValue.FromString("127.0.0.1"));
        return arr;
    }

    [JSExport("compile")]
    public static JSValue Compile(JSValue[] args)
    {
        // compile(trustedSubnets) → function(addr) → boolean
        return JSValue.FromObject(new JSNativeFunction((_, a) =>
        {
            // Simple trust: trust nothing by default
            return JSValue.False;
        }));
    }
}
