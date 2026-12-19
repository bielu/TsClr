using System.Net;
using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
///   import dns from 'dns';
///   dns.lookup("example.com", (err, address) => { ... });
///   import { promises as dnsPromises } from 'dns';
/// </summary>
[JSExport(Module = "dns")]
public static class Dns
{
    public static void Lookup(JSValue[] args)
    {
        var hostname = Args.RequireString(args, 0, "hostname");
        var callback = args.Length > 1 && args[^1].IsCallable ? args[^1] : JSValue.Undefined;
        var loop = EventLoop.Current;
        loop?.Ref();

        Task.Run(async () =>
        {
            try
            {
                var addresses = await System.Net.Dns.GetHostAddressesAsync(hostname);
                var addr = addresses.Length > 0 ? addresses[0].ToString() : "";
                var family = addresses.Length > 0 && addresses[0].AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork ? 4 : 6;
                loop?.EnqueueMicrotask(() =>
                {
                    callback.Call(JSValue.Undefined,
                        [JSValue.Null, JSValue.FromString(addr), JSValue.FromDouble(family)]);
                    loop?.Unref();
                });
            }
            catch (Exception ex)
            {
                loop?.EnqueueMicrotask(() =>
                {
                    callback.Call(JSValue.Undefined, [Fs.CreateNodeError(ex)]);
                    loop?.Unref();
                });
            }
        });
    }

    public static void Resolve(JSValue[] args)
    {
        var hostname = Args.RequireString(args, 0, "hostname");
        var callback = args.Length > 1 && args[^1].IsCallable ? args[^1] : JSValue.Undefined;
        var loop = EventLoop.Current;
        loop?.Ref();

        Task.Run(async () =>
        {
            try
            {
                var addresses = await System.Net.Dns.GetHostAddressesAsync(hostname);
                var arr = Realm.Current.CreateArray();
                foreach (var addr in addresses)
                    arr.Push(JSValue.FromString(addr.ToString()));
                loop?.EnqueueMicrotask(() =>
                {
                    callback.Call(JSValue.Undefined, [JSValue.Null, JSValue.FromObject(arr)]);
                    loop?.Unref();
                });
            }
            catch (Exception ex)
            {
                loop?.EnqueueMicrotask(() =>
                {
                    callback.Call(JSValue.Undefined, [Fs.CreateNodeError(ex)]);
                    loop?.Unref();
                });
            }
        });
    }

    public static JSValue Reverse(JSValue[] args)
    {
        var ip = Args.RequireString(args, 0, "ip");
        var promise = new JSPromise();
        var loop = EventLoop.Current;
        loop?.Ref();

        Task.Run(async () =>
        {
            try
            {
                var entry = await System.Net.Dns.GetHostEntryAsync(ip);
                var arr = Realm.Current.CreateArray();
                arr.Push(JSValue.FromString(entry.HostName));
                loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Resolve(arr); });
            }
            catch (Exception ex)
            {
                loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Reject(Fs.CreateNodeError(ex)); });
            }
        });
        return promise;
    }

    // Sync lookup for convenience
    public static string LookupSync(string hostname)
    {
        var addresses = System.Net.Dns.GetHostAddresses(hostname);
        return addresses.Length > 0 ? addresses[0].ToString() : "";
    }
}
