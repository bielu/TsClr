using System.Net;
using System.Net.Sockets;
using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
///   import net from 'net';
///   const server = net.createServer(socket => { socket.write("hello"); socket.end(); });
///   server.listen(8080);
///   const client = net.createConnection({ port: 8080 });
/// </summary>
[JSExport(Module = "net")]
public static class Net
{
    public static NetServer CreateServer(JSValue[] args)
    {
        var handler = args.Length > 0 ? args[0] : JSValue.Undefined;
        return new NetServer(handler);
    }

    public static NetSocket CreateConnection(JSValue[] args)
    {
        int port = 0;
        string host = "localhost";
        var callback = JSValue.Undefined;

        if (args.Length > 0 && args[0].IsObject)
        {
            var opts = args[0].AsObject();
            port = (int)opts.Get("port").ToNumber();
            var h = opts.Get("host");
            if (!h.IsNullOrUndefined) host = h.ToStringJS();
            if (args.Length > 1) callback = args[1];
        }
        else if (args.Length > 0)
        {
            port = (int)args[0].ToNumber();
            if (args.Length > 1 && args[1].IsString) host = args[1].AsString();
            if (args.Length > 1 && args[^1].IsCallable) callback = args[^1];
        }

        var socket = new NetSocket();
        socket.Connect(port, host, callback);
        return socket;
    }

    public static bool IsIP(string input)
    {
        return IPAddress.TryParse(input, out _);
    }

    public static double IsIPv4(string input)
    {
        return IPAddress.TryParse(input, out var addr) && addr.AddressFamily == AddressFamily.InterNetwork ? 4 : 0;
    }

    public static double IsIPv6(string input)
    {
        return IPAddress.TryParse(input, out var addr) && addr.AddressFamily == AddressFamily.InterNetworkV6 ? 6 : 0;
    }
}

[JSExport]
public class NetServer : EventEmitter
{
    private readonly JSValue _connectionHandler;
    private TcpListener? _listener;
    private CancellationTokenSource? _cts;
    private bool _listening;

    internal NetServer(JSValue handler) => _connectionHandler = handler;

    public bool Listening => _listening;

    public NetServer Listen(JSValue[] args)
    {
        var port = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        var callback = args.Length > 0 && args[^1].IsCallable ? args[^1] : JSValue.Undefined;

        _listener = new TcpListener(IPAddress.Any, port);
        _cts = new CancellationTokenSource();

        try
        {
            _listener.Start();
            _listening = true;
            TsClr.Runtime.Async.EventLoop.Current?.Ref();
            if (callback.IsCallable) callback.Call(JSValue.Undefined);
            Emit([JSValue.FromString("listening")]);
            _ = AcceptConnectionsAsync(_cts.Token);
        }
        catch (Exception ex)
        {
            Emit([JSValue.FromString("error"), Fs.CreateNodeError(ex)]);
        }
        return this;
    }

    public void Close(JSValue[] args)
    {
        _cts?.Cancel();
        _listener?.Stop();
        _listening = false;
        TsClr.Runtime.Async.EventLoop.Current?.Unref();
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        if (callback.IsCallable) callback.Call(JSValue.Undefined);
        Emit([JSValue.FromString("close")]);
    }

    public JSValue Address()
    {
        if (_listener == null) return JSValue.Null;
        var ep = (IPEndPoint)_listener.LocalEndpoint;
        var obj = Realm.Current.CreateObject();
        obj.Set("port", (double)ep.Port);
        obj.Set("family", ep.AddressFamily == AddressFamily.InterNetwork ? "IPv4" : "IPv6");
        obj.Set("address", ep.Address.ToString());
        return obj;
    }

    private async Task AcceptConnectionsAsync(CancellationToken ct)
    {
        var loop = EventLoop.Current;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                var client = await _listener!.AcceptTcpClientAsync(ct);
                loop?.EnqueueMicrotask(() =>
                {
                    var socket = new NetSocket(client);
                    if (_connectionHandler.IsCallable)
                        _connectionHandler.Call(JSValue.Undefined, [JSBindingRegistry.Wrap(Realm.Current, socket)]);
                    Emit([JSValue.FromString("connection"), JSBindingRegistry.Wrap(Realm.Current, socket)]);
                    socket.StartReading();
                });
            }
            catch (OperationCanceledException) { break; }
            catch (ObjectDisposedException) { break; }
        }
    }
}

[JSExport]
public class NetSocket : EventEmitter
{
    private TcpClient? _client;
    private NetworkStream? _stream;
    private bool _destroyed;

    internal NetSocket() { }
    internal NetSocket(TcpClient client) { _client = client; _stream = client.GetStream(); }

    public bool Destroyed => _destroyed;

    [JSIgnore]
    internal void Connect(int port, string host, JSValue callback)
    {
        var loop = EventLoop.Current;
        Task.Run(async () =>
        {
            try
            {
                _client = new TcpClient();
                await _client.ConnectAsync(host, port);
                _stream = _client.GetStream();
                loop?.EnqueueMicrotask(() =>
                {
                    if (callback.IsCallable) callback.Call(JSValue.Undefined);
                    Emit([JSValue.FromString("connect")]);
                    StartReading();
                });
            }
            catch (Exception ex)
            {
                loop?.EnqueueMicrotask(() => Emit([JSValue.FromString("error"), Fs.CreateNodeError(ex)]));
            }
        });
    }

    [JSIgnore]
    internal void StartReading()
    {
        if (_stream == null) return;
        var loop = EventLoop.Current;
        Task.Run(async () =>
        {
            var buffer = new byte[4096];
            try
            {
                while (true)
                {
                    var read = await _stream.ReadAsync(buffer);
                    if (read == 0) break;
                    var data = new byte[read];
                    Array.Copy(buffer, data, read);
                    loop?.EnqueueMicrotask(() =>
                        Emit([JSValue.FromString("data"), JSBindingRegistry.Wrap(Realm.Current, new NodeBuffer(data))]));
                }
                loop?.EnqueueMicrotask(() => Emit([JSValue.FromString("end")]));
            }
            catch (Exception ex)
            {
                loop?.EnqueueMicrotask(() => Emit([JSValue.FromString("error"), Fs.CreateNodeError(ex)]));
            }
        });
    }

    public bool Write(JSValue[] args)
    {
        if (_stream == null || _destroyed) return false;
        var data = args.Length > 0 ? args[0] : JSValue.Undefined;
        byte[] bytes;
        if (data.IsObject)
        {
            var backing = data.AsObject().GetInternalSlot<object>("[[Backing]]") as NodeBuffer;
            if (backing != null)
            {
                bytes = new byte[backing.Length];
                Array.Copy(backing.Data, backing.Offset, bytes, 0, backing.Length);
            }
            else bytes = System.Text.Encoding.UTF8.GetBytes(data.ToStringJS());
        }
        else bytes = System.Text.Encoding.UTF8.GetBytes(data.ToStringJS());

        try { _stream.Write(bytes); return true; }
        catch { return false; }
    }

    public void End(JSValue[] args)
    {
        if (args.Length > 0) Write(args);
        _stream?.Flush();
        Destroy([]);
    }

    public void Destroy(JSValue[] args)
    {
        if (_destroyed) return;
        _destroyed = true;
        _stream?.Dispose();
        _client?.Dispose();
        Emit([JSValue.FromString("close")]);
    }

    public NetSocket SetEncoding(string encoding) => this; // stub

    [JSExport("remoteAddress")]
    public string? RemoteAddress => _client?.Client.RemoteEndPoint is IPEndPoint ep ? ep.Address.ToString() : null;

    [JSExport("remotePort")]
    public double RemotePort => _client?.Client.RemoteEndPoint is IPEndPoint ep ? ep.Port : 0;
}
