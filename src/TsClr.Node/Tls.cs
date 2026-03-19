using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography.X509Certificates;
using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
///   import tls from 'tls';
///   const server = tls.createServer({ key, cert }, socket => { ... });
///   tls.connect({ host, port }, () => { ... });
/// </summary>
[JSExport(Module = "tls")]
public static class Tls
{
    public static TlsServer CreateServer(JSValue[] args)
    {
        JSValue options = JSValue.Undefined;
        JSValue handler = JSValue.Undefined;

        if (args.Length > 0 && args[0].IsObject && !args[0].IsFunction) options = args[0];
        if (args.Length > 0 && args[^1].IsFunction) handler = args[^1];
        if (args.Length > 1 && args[1].IsFunction) handler = args[1];

        return new TlsServer(options, handler);
    }

    public static TlsSocket Connect(JSValue[] args)
    {
        int port = 443;
        string host = "localhost";
        JSValue options = JSValue.Undefined;
        JSValue callback = JSValue.Undefined;

        if (args.Length > 0 && args[0].IsObject)
        {
            options = args[0];
            var opts = args[0].AsObject();
            var p = opts.Get("port");
            if (!p.IsNullOrUndefined) port = (int)p.ToNumber();
            var h = opts.Get("host");
            if (!h.IsNullOrUndefined) host = h.ToStringJS();
        }
        else if (args.Length > 0)
        {
            port = (int)args[0].ToNumber();
            if (args.Length > 1 && args[1].IsString) host = args[1].AsString();
        }

        if (args.Length > 0 && args[^1].IsCallable) callback = args[^1];

        var socket = new TlsSocket();
        socket.ConnectAsync(host, port, options, callback);
        return socket;
    }

    [JSExport("DEFAULT_MIN_VERSION")]
    public static string DefaultMinVersion => "TLSv1.2";

    [JSExport("DEFAULT_MAX_VERSION")]
    public static string DefaultMaxVersion => "TLSv1.3";
}

[JSExport]
public class TlsServer : EventEmitter
{
    private readonly JSValue _options;
    private readonly JSValue _connectionHandler;
    private TcpListener? _listener;
    private CancellationTokenSource? _cts;
    private bool _listening;

    internal TlsServer(JSValue options, JSValue handler)
    {
        _options = options;
        _connectionHandler = handler;
    }

    public bool Listening => _listening;

    public TlsServer Listen(JSValue[] args)
    {
        var port = args.Length > 0 ? (int)args[0].ToNumber() : 443;
        var callback = args.Length > 0 && args[^1].IsCallable ? args[^1] : JSValue.Undefined;

        _listener = new TcpListener(IPAddress.Any, port);
        _cts = new CancellationTokenSource();

        try
        {
            _listener.Start();
            _listening = true;
            if (callback.IsCallable) callback.Call(JSValue.Undefined);
            Emit([JSValue.FromString("listening")]);
            _ = AcceptAsync(_cts.Token);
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
        obj.Set("address", ep.Address.ToString());
        return obj;
    }

    private async Task AcceptAsync(CancellationToken ct)
    {
        var loop = EventLoop.Current;
        var cert = LoadCertificate();

        while (!ct.IsCancellationRequested)
        {
            try
            {
                var client = await _listener!.AcceptTcpClientAsync(ct);
                _ = Task.Run(async () =>
                {
                    try
                    {
                        var sslStream = new SslStream(client.GetStream(), false);
                        if (cert != null)
                            await sslStream.AuthenticateAsServerAsync(cert, false, SslProtocols.None, false);

                        var socket = new TlsSocket(client, sslStream);
                        loop?.EnqueueMicrotask(() =>
                        {
                            if (_connectionHandler.IsCallable)
                                _connectionHandler.Call(JSValue.Undefined, [JSBindingRegistry.Wrap(Realm.Current, socket)]);
                            Emit([JSValue.FromString("secureConnection"), JSBindingRegistry.Wrap(Realm.Current, socket)]);
                            socket.StartReading();
                        });
                    }
                    catch (Exception ex)
                    {
                        loop?.EnqueueMicrotask(() => Emit([JSValue.FromString("tlsClientError"), Fs.CreateNodeError(ex)]));
                        client.Dispose();
                    }
                }, ct);
            }
            catch (OperationCanceledException) { break; }
            catch (ObjectDisposedException) { break; }
        }
    }

    private X509Certificate2? LoadCertificate()
    {
        if (!_options.IsObject) return null;
        var opts = _options.AsObject();
        var pfx = opts.Get("pfx");
        var cert = opts.Get("cert");
        var key = opts.Get("key");

        // PFX/PKCS12 path
        if (!pfx.IsNullOrUndefined)
        {
            var passphrase = opts.Get("passphrase");
            var pass = passphrase.IsNullOrUndefined ? "" : passphrase.ToStringJS();
            if (pfx.IsObject)
            {
                var backing = pfx.AsObject().GetInternalSlot<object>("[[Backing]]") as NodeBuffer;
                if (backing != null)
                    return new X509Certificate2(backing.Data.AsSpan(backing.Offset, backing.Length), pass);
            }
            return new X509Certificate2(pfx.ToStringJS(), pass);
        }

        // PEM cert + key (common in Node.js)
        if (!cert.IsNullOrUndefined && !key.IsNullOrUndefined)
        {
            var certPem = cert.ToStringJS();
            var keyPem = key.ToStringJS();
            return X509Certificate2.CreateFromPem(certPem, keyPem);
        }

        return null;
    }
}

[JSExport]
public class TlsSocket : EventEmitter
{
    private TcpClient? _client;
    private SslStream? _sslStream;
    private bool _destroyed;
    private bool _authorized;

    internal TlsSocket() { }
    internal TlsSocket(TcpClient client, SslStream sslStream)
    {
        _client = client;
        _sslStream = sslStream;
        _authorized = sslStream.IsAuthenticated;
    }

    public bool Destroyed => _destroyed;
    public bool Authorized => _authorized;
    public string? Encrypted => _sslStream != null ? "true" : "false";

    public JSValue GetPeerCertificate()
    {
        var cert = _sslStream?.RemoteCertificate;
        if (cert == null) return JSValue.Undefined;
        var obj = Realm.Current.CreateObject();
        obj.Set("subject", cert.Subject);
        obj.Set("issuer", cert.Issuer);
        return obj;
    }

    public string GetProtocol()
    {
        if (_sslStream == null) return "";
        return _sslStream.SslProtocol switch
        {
            SslProtocols.Tls12 => "TLSv1.2",
            SslProtocols.Tls13 => "TLSv1.3",
            _ => _sslStream.SslProtocol.ToString()
        };
    }

    [JSIgnore]
    internal void ConnectAsync(string host, int port, JSValue options, JSValue callback)
    {
        var loop = EventLoop.Current;
        var rejectUnauthorized = true;
        if (options.IsObject)
        {
            var r = options.AsObject().Get("rejectUnauthorized");
            if (!r.IsNullOrUndefined) rejectUnauthorized = r.ToBoolean();
        }

        Task.Run(async () =>
        {
            try
            {
                _client = new TcpClient();
                await _client.ConnectAsync(host, port);
                _sslStream = new SslStream(_client.GetStream(), false,
                    rejectUnauthorized ? null : (_, _, _, _) => true);
                await _sslStream.AuthenticateAsClientAsync(host);
                _authorized = _sslStream.IsAuthenticated;

                loop?.EnqueueMicrotask(() =>
                {
                    if (callback.IsCallable) callback.Call(JSValue.Undefined);
                    Emit([JSValue.FromString("secureConnect")]);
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
        if (_sslStream == null) return;
        var loop = EventLoop.Current;
        Task.Run(async () =>
        {
            var buffer = new byte[4096];
            try
            {
                while (true)
                {
                    var read = await _sslStream.ReadAsync(buffer);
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
        if (_sslStream == null || _destroyed) return false;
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

        try { _sslStream.Write(bytes); return true; }
        catch { return false; }
    }

    public void End(JSValue[] args)
    {
        if (args.Length > 0) Write(args);
        _sslStream?.Flush();
        Destroy([]);
    }

    public void Destroy(JSValue[] args)
    {
        if (_destroyed) return;
        _destroyed = true;
        _sslStream?.Dispose();
        _client?.Dispose();
        Emit([JSValue.FromString("close")]);
    }

    public TlsSocket SetEncoding(string encoding) => this;
}
