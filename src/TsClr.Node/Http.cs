using System.Net;
using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
///   import http from 'http';
///   const server = http.createServer((req, res) => { res.end("hello"); });
///   server.listen(3000);
/// </summary>
[JSExport(Module = "http")]
public static class Http
{
    public static JSValue CreateServer(JSValue[] args)
    {
        // http.createServer([options], [requestListener])
        // If the first arg is callable, it's the listener. Otherwise, check the second arg.
        JSValue handler;
        if (args is [_, { IsCallable: true } _, ..])
            handler = args[1];
        else if (args is [{ IsCallable: true } _, ..])
            handler = args[0];
        else
            handler = JSValue.Undefined;
        var server = new HttpServer(handler);
        return JSValue.FromObject(server);
    }

    public static JSValue Get(JSValue[] args)
    {
        var url = args.Length > 0 ? args[0].ToStringJS() : "";
        var callback = args.Length > 1 ? args[1] : JSValue.Undefined;
        return Request(url, "GET", callback);
    }

    public static JSValue Request(JSValue[] args)
    {
        if (args.Length == 0) return JSValue.Undefined;
        string url;
        var method = "GET";
        var callback = JSValue.Undefined;

        if (args[0].IsString)
        {
            url = args[0].AsString();
            if (args.Length > 1) callback = args[1];
        }
        else if (args[0].IsObject)
        {
            var opts = args[0].AsObject();
            var hostname = opts.TsClrGet("hostname").ToStringJS();
            if (hostname == "undefined") hostname = opts.TsClrGet("host").ToStringJS();
            if (hostname == "undefined") hostname = "localhost";
            var port = opts.TsClrGet("port");
            var path = opts.TsClrGet("path").ToStringJS();
            if (path == "undefined") path = "/";
            method = opts.TsClrGet("method").ToStringJS();
            if (method == "undefined") method = "GET";
            var portStr = port.IsNullOrUndefined ? "" : $":{(int)port.ToNumber()}";
            url = $"http://{hostname}{portStr}{path}";
            if (args.Length > 1) callback = args[1];
        }
        else return JSValue.Undefined;

        return Request(url, method, callback);
    }

    private static JSValue Request(string url, string method, JSValue callback)
    {
        // Return an object with write/end methods for request body, fires callback with response
        var reqObj = Realm.Current.CreateObject();
        var bodyParts = new List<string>();
        var ended = false;

        reqObj.DefineMethod("write", (_, a) =>
        {
            if (a.Length > 0)
            {
                bodyParts.Add(a[0].ToStringJS());
            }
            return JSValue.Undefined;
        });

        reqObj.DefineMethod("end", (_, a) =>
        {
            if (a.Length > 0 && !a[0].IsCallable)
            {
                bodyParts.Add(a[0].ToStringJS());
            }
            if (ended)
            {
                return JSValue.Undefined;
            }
            ended = true;

            var loop = EventLoop.Current;
            Task.Run(async () =>
            {
                try
                {
                    using var client = new HttpClient();
                    var request = new HttpRequestMessage(new HttpMethod(method), url);
                    if (bodyParts.Count > 0)
                        request.Content = new StringContent(string.Join("", bodyParts));

                    var response = await client.SendAsync(request);
                    var body = await response.Content.ReadAsStringAsync();

                    loop?.EnqueueMicrotask(() =>
                    {
                        var resObj = Realm.Current.CreateObject();
                        resObj.TsClrSet("statusCode", (double)response.StatusCode);
                        resObj.TsClrSet("statusMessage", response.ReasonPhrase ?? "");
                        var headers = Realm.Current.CreateObject();
                        foreach (var h in response.Headers)
                            headers.TsClrSet(h.Key.ToLowerInvariant(), string.Join(", ", h.Value));
                        foreach (var h in response.Content.Headers)
                            headers.TsClrSet(h.Key.ToLowerInvariant(), string.Join(", ", h.Value));
                        resObj.TsClrSet("headers", headers);

                        // Store body for 'data' event
                        var dataHandlers = new List<JSValue>();
                        var endHandlers = new List<JSValue>();

                        resObj.DefineMethod("on", (_, eventArgs) =>
                        {
                            var eventName = eventArgs.Length > 0 ? eventArgs[0].ToStringJS() : "";
                            var handler = eventArgs.Length > 1 ? eventArgs[1] : JSValue.Undefined;
                            if (eventName == "data") dataHandlers.Add(handler);
                            else if (eventName == "end") endHandlers.Add(handler);
                            // Fire immediately since we have the full body
                            loop?.EnqueueMicrotask(() =>
                            {
                                if (eventName == "data")
                                    handler.Call(JSValue.Undefined, [JSValue.FromString(body)]);
                                else if (eventName == "end")
                                    handler.Call(JSValue.Undefined);
                            });
                            return resObj;
                        });

                        resObj.DefineMethod("setEncoding", (_, _a) => resObj);

                        if (callback.IsCallable)
                            callback.Call(JSValue.Undefined, [resObj]);
                    });
                }
                catch (Exception ex)
                {
                    loop?.EnqueueMicrotask(() =>
                    {
                        reqObj.TsClrGet("emit").Call(reqObj, [JSValue.FromString("error"), Fs.CreateNodeError(ex)]);
                    });
                }
            });

            return JSValue.Undefined;
        });

        reqObj.DefineMethod("on", (_, a) =>
        {
            // Stub event handler
            return reqObj;
        });

        return reqObj;
    }

    // Constructor references for Express compatibility
    // Express does: var res = Object.create(http.ServerResponse.prototype)
    [JSExport("ServerResponse")]
    public static JSValue ServerResponseCtor => Realm.Current.GlobalObject.TsClrGet("ServerResponse");

    [JSExport("IncomingMessage")]
    public static JSValue IncomingMessageCtor => Realm.Current.GlobalObject.TsClrGet("IncomingMessage");

    // Status codes
    [JSExport("STATUS_CODES")]
    public static JSValue StatusCodes
    {
        get
        {
            var obj = Realm.Current.CreateObject();
            obj.TsClrSet("200", "OK");
            obj.TsClrSet("201", "Created");
            obj.TsClrSet("204", "No Content");
            obj.TsClrSet("301", "Moved Permanently");
            obj.TsClrSet("302", "Found");
            obj.TsClrSet("304", "Not Modified");
            obj.TsClrSet("400", "Bad Request");
            obj.TsClrSet("401", "Unauthorized");
            obj.TsClrSet("403", "Forbidden");
            obj.TsClrSet("404", "Not Found");
            obj.TsClrSet("405", "Method Not Allowed");
            obj.TsClrSet("500", "Internal Server Error");
            obj.TsClrSet("502", "Bad Gateway");
            obj.TsClrSet("503", "Service Unavailable");
            return obj;
        }
    }

    [JSExport("METHODS")]
    public static JSValue Methods
    {
        get
        {
            var arr = Realm.Current.CreateArray();
            foreach (var m in new[] { "GET", "HEAD", "POST", "PUT", "DELETE", "CONNECT", "OPTIONS", "TRACE", "PATCH" })
                arr.Push(JSValue.FromString(m));
            return arr;
        }
    }
}

/// <summary>
/// HTTP Server backed by System.Net.HttpListener.
/// </summary>
[JSExport]
public class HttpServer : EventEmitter
{
    private readonly JSValue _requestHandler;
    private HttpListener? _listener;
    private CancellationTokenSource? _cts;
    private bool _listening;
    private readonly HashSet<HttpListenerContext> _open = []; // requests that are not answered yet

    internal HttpServer(JSValue handler)
    {
        _requestHandler = handler;
    }

    public bool Listening => _listening;

    public JSValue Listen(JSValue[] args)
    {
        var port = args.Length > 0 && !args[0].IsCallable ? (int)args[0].ToNumber() : 0;
        if (port == 0) port = FreePort(); // HttpListener cannot choose one
        var hostname = args.Length > 1 && args[1].IsString ? args[1].ToStringJS() : "0.0.0.0";
        var callback = args.Length > 0 && args[^1].IsCallable ? args[^1] : JSValue.Undefined;

        _listener = new HttpListener();
        // HttpListener uses "+" for all-interfaces, "localhost" for loopback.
        // Map Node.js conventions: 0.0.0.0 → try "+", fallback to "localhost"
        var listenHost = hostname == "0.0.0.0" ? "+" : hostname;
        _listener.Prefixes.Add($"http://{listenHost}:{port}/");
        _cts = new CancellationTokenSource();

        try
        {
            try { _listener.Start(); }
            catch (HttpListenerException) when (listenHost == "+")
            {
                // "+" requires admin on macOS — create new listener with localhost
                _listener.Close();
                _listener = new HttpListener();
                _listener.Prefixes.Add($"http://localhost:{port}/");
                _listener.Start();
            }
            _listening = true;
            EventLoop.Current?.Ref();

            // After listen() has returned: the callback may use what it returned, and once(server, "listening") is called after it
            if (callback.IsCallable) Once("listening", callback);
            if (EventLoop.Current is { } loop) loop.EnqueueMicrotask(() => Emit([JSValue.FromString("listening")]));
            else Emit([JSValue.FromString("listening")]);

            // Process requests in background
            _ = ProcessRequestsAsync(_cts.Token);
        }
        catch (Exception ex)
        {
            Emit([JSValue.FromString("error"), Fs.CreateNodeError(ex)]);
        }

        return JSValue.FromObject(this);
    }

    private static int FreePort()
    {
        using var probe = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0);
        probe.Start();
        return ((System.Net.IPEndPoint)probe.LocalEndpoint).Port;
    }

    public JSValue Address()
    {
        if (_listener == null) return JSValue.Null;
        var prefix = _listener.Prefixes.FirstOrDefault() ?? "";
        var obj = Realm.Current.CreateObject();
        // Normalize "+" wildcard to "localhost" for URI parsing (HttpListener uses + for all interfaces)
        var parseable = prefix.Replace("://+:", "://localhost:");
        if (Uri.TryCreate(parseable, UriKind.Absolute, out var uri))
        {
            obj.TsClrSet("port", (double)uri.Port);
            obj.TsClrSet("family", "IPv4");
            obj.TsClrSet("address", prefix.Contains("://+:") ? "0.0.0.0" : uri.Host);
        }
        return obj;
    }

    /// <summary>Drops the requests that are still being answered</summary>
    public void CloseAllConnections()
    {
        foreach (var request in _open.ToArray()) request.Response.Abort();
        _open.Clear();
    }

    /// <summary>HttpListener closes connections without a request itself</summary>
    public void CloseIdleConnections() { }

    public void Close(JSValue[] args)
    {
        if (!_listening)
        {
            if (args.Length > 0 && args[0].IsCallable) args[0].Call(JSValue.Undefined, [Fs.CreateNodeError(new InvalidOperationException("Server is not running."))]);
            return;
        }
        _cts?.Cancel();
        _listener?.Stop();
        _listening = false;
        EventLoop.Current?.Unref();
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        if (callback.IsCallable) Once("close", callback);
        // After close() has returned, for once(server, "close")
        if (EventLoop.Current is { } loop) loop.EnqueueMicrotask(() => Emit([JSValue.FromString("close")]));
        else Emit([JSValue.FromString("close")]);
    }

    private async Task ProcessRequestsAsync(CancellationToken ct)
    {
        var loop = EventLoop.Current;
        while (!ct.IsCancellationRequested && _listener!.IsListening)
        {
            try
            {
                var ctx = await _listener.GetContextAsync();
                if (loop != null)
                    loop.EnqueueMicrotask(() => HandleRequest(ctx));
                else
                    HandleRequest(ctx);
            }
            catch (HttpListenerException) { break; }
            catch (ObjectDisposedException) { break; }
        }
    }

    private void HandleRequest(HttpListenerContext ctx)
    {
        var req = new IncomingMessage(ctx.Request);
        var res = new ServerResponse(ctx.Response);
        _open.Add(ctx);
        res.On("close", JSValue.FromObject(new JSNativeFunction((_, _) =>
        {
            _open.Remove(ctx);
            return JSValue.Undefined;
        })));

        // Call the request handler
        if (_requestHandler.IsCallable)
        {
            try
            {
                var result = _requestHandler.Call(JSValue.Undefined, [JSValue.FromObject(req), JSValue.FromObject(res)]);
                // A handler that returns a promise goes on when its data arrives; only a rejection is seen here
                if (result.Type == JSType.Object && result.AsObject() is JSPromise promise)
                {
                    promise.Then(null, JSValue.FromObject(new JSNativeFunction((_, args) =>
                    {
                        try
                        {
                            ctx.Response.StatusCode = 500;
                            ctx.Response.OutputStream.Write(System.Text.Encoding.UTF8.GetBytes($"Internal Server Error: {(args.Length > 0 ? args[0].ToStringJS() : "")}"));
                            ctx.Response.Close();
                        }
                        catch (Exception e) when (e is InvalidOperationException or HttpListenerException or ObjectDisposedException) { } // answered before
                        return JSValue.Undefined;
                    })));
                }
            }
            catch (Exception ex)
            {
                var inner = ex is System.Reflection.TargetInvocationException tie ? tie.InnerException ?? ex : ex;
                var msg = inner.Message;
                Console.WriteLine($"[tsclr] {inner.GetType().FullName}: {msg}");
                // Walk exception chain to find one with a stack trace
                var curr = ex;
                while (curr != null) {
                    if (curr.StackTrace != null) { Console.WriteLine(curr.StackTrace); break; }
                    curr = curr.InnerException;
                }
                if (curr == null) Console.WriteLine("(no stack trace in exception chain)");
                try
                {
                    ctx.Response.StatusCode = 500;
                    var errorBytes = System.Text.Encoding.UTF8.GetBytes($"Internal Server Error: {msg}");
                    ctx.Response.OutputStream.Write(errorBytes);
                    ctx.Response.Close();
                }
                catch { }
            }
        }

        Emit([JSValue.FromString("request"), JSValue.FromObject(req), JSValue.FromObject(res)]);
    }
}

/// <summary>
/// Node.js http.IncomingMessage — represents an HTTP request.
/// </summary>
[JSExport("IncomingMessage")]
public class IncomingMessage : NodeReadable
{
    private readonly string? _body;

    internal IncomingMessage(HttpListenerRequest request)
    {
        TsClrSet("method", request.HttpMethod);
        TsClrSet("url", request.RawUrl ?? "/");
        TsClrSet("httpVersion", $"{request.ProtocolVersion.Major}.{request.ProtocolVersion.Minor}");

        var headers = new JSObject();
        foreach (var key in request.Headers.AllKeys)
        {
            headers.TsClrSet(key.ToLowerInvariant(), request.Headers[key] ?? "");
        }
        
        TsClrSet("headers", JSValue.FromObject(headers));

        // Create a socket-like object with remoteAddress/remotePort
        var socket = Realm.Current.CreateObject();
        var remoteEp = request.RemoteEndPoint;
        socket.TsClrSet("remoteAddress", remoteEp.Address.ToString());
        socket.TsClrSet("remotePort", (double)remoteEp.Port);
        TsClrSet("socket", socket);
        TsClrSet("connection", socket);

        if (request.HasEntityBody)
        {
            using var reader = new StreamReader(request.InputStream, request.ContentEncoding);
            _body = reader.ReadToEnd();
        }
    }

    /// <summary>
    /// Override On to fire data/end events immediately for buffered body.
    /// In real Node.js, IncomingMessage is a stream that emits these asynchronously.
    /// We buffer the entire body upfront and fire events on subscription.
    /// </summary>
    public override EventEmitter On(string eventName, JSValue handler)
    {
        base.On(eventName, handler);

        switch (eventName)
        {
            case "data" when _body != null && handler.IsCallable:
                // Fire immediately for buffered body data
                handler.Call(JSValue.Undefined, [JSValue.FromString(_body)]);
                break;
            case "end" when handler.IsCallable:
                handler.Call(JSValue.Undefined);
                break;
        }

        return this;
    }

}

/// <summary>
/// Node.js http.ServerResponse — represents an HTTP response.
/// </summary>
[JSExport("ServerResponse")]
public class ServerResponse : NodeWritable
{
    private readonly HttpListenerResponse _response;
    private readonly Dictionary<string, string> _headers = new(StringComparer.OrdinalIgnoreCase);
    private int _statusCode = 200;
    private bool _headersSent;
    private bool _gone; // the client closed the connection, which is seen when something is sent

    internal ServerResponse(HttpListenerResponse response)
    {
        _response = response;
        TsClrSet("statusCode", 200.0);
        TsClrSet("statusMessage", "OK");
        TsClrSet("headersSent", false);
        TsClrSet("finished", false);
    }

    /// <summary>writeHead(statusCode[, statusMessage][, headers])</summary>
    public JSValue WriteHead(JSValue[] args)
    {
        if (_headersSent)
        {
            throw new JSTypeError("Cannot set headers after they are sent to the client");
        }

        _statusCode = args.Length > 0 ? (int)args[0].ToNumber() : 200;
        TsClrSet("statusCode", (double)_statusCode);

        // writeHead(code, message, headers) or writeHead(code, headers)
        for (var i = 1; i < args.Length; i++)
        {
            if (args[i].IsString)
                TsClrSet("statusMessage", args[i].ToStringJS());
            else if (args[i].IsObject)
            {
                var h = args[i].AsObject();
                foreach (var key in h.OwnPropertyKeys())
                    _headers[key.ToLowerInvariant()] = h.TsClrGet(key).ToStringJS();
            }
        }
        return JSValue.FromObject(this);
    }

    /// <summary>setHeader(name, value) — case-insensitive</summary>
    public JSValue SetHeader(string name, string value)
    {
        _headers[name.ToLowerInvariant()] = value;
        return JSValue.FromObject(this);
    }

    /// <summary>getHeader(name) — case-insensitive</summary>
    public JSValue GetHeader(string name)
    {
        return _headers.TryGetValue(name.ToLowerInvariant(), out var val)
            ? JSValue.FromString(val) : JSValue.Undefined;
    }

    /// <summary>getHeaders() — return all headers as an object</summary>
    public JSValue GetHeaders()
    {
        var obj = Realm.Current.CreateObject();
        foreach (var kv in _headers)
            obj.TsClrSet(kv.Key, kv.Value);
        return obj;
    }

    /// <summary>removeHeader(name) — case-insensitive</summary>
    public JSValue RemoveHeader(string name)
    {
        _headers.Remove(name.ToLowerInvariant());
        return JSValue.Undefined;
    }

    /// <summary>hasHeader(name) — case-insensitive</summary>
    public bool HasHeader(string name) => _headers.ContainsKey(name.ToLowerInvariant());

    /// <summary>Flush headers to the underlying response if not yet sent.</summary>
    private void FlushHeaders()
    {
        if (_headersSent) return;
        _headersSent = true;

        // Read statusCode from JS property (Express's status() sets it there)
        var jsStatus = TsClrGet("statusCode");
        _response.StatusCode = jsStatus.IsNumber ? (int)jsStatus.ToNumber() : _statusCode;

        foreach (var kv in _headers)
        {
            if (kv.Key == "content-type")
                _response.ContentType = kv.Value;
            else if (kv.Key != "transfer-encoding")
                try { _response.AddHeader(kv.Key, kv.Value); } catch { }
        }

        // If content-length was set, use it; otherwise use chunked
        if (_headers.TryGetValue("content-length", out var cl) && long.TryParse(cl, out var len))
            _response.ContentLength64 = len;

        TsClrSet("headersSent", true);
    }

    /// <summary>Write bytes directly to the output stream.</summary>
    private void WriteBytes(byte[] data)
    {
        if (_gone) return;
        FlushHeaders();
        try { _response.OutputStream.Write(data, 0, data.Length); }
        catch (Exception e) when (e is IOException or HttpListenerException or ObjectDisposedException)
        {
            _gone = true;
            Emit([JSValue.FromString("close")]);
        }
    }

    /// <summary>Extract bytes from a JS chunk (Buffer or string).</summary>
    private static byte[]? ExtractBytes(JSValue chunk)
    {
        var buf = NodeBuffer.Extract(chunk);
        if (buf != null)
        {
            var bytes = new byte[buf.Length];
            Array.Copy(buf.Data, buf.Offset, bytes, 0, buf.Length);
            return bytes;
        }
        if (chunk is { IsNullOrUndefined: false, IsCallable: false })
            return System.Text.Encoding.UTF8.GetBytes(chunk.ToStringJS());
        return null;
    }

    /// <summary>Drops the connection instead of finishing the response</summary>
    public new void Destroy(JSValue[] args)
    {
        if (_gone) return;
        _gone = true;
        _response.Abort();
        Emit([JSValue.FromString("close")]);
    }

    /// <summary>write(chunk[, encoding][, callback]) — streams directly to output</summary>
    public JSValue Write(JSValue[] args)
    {
        if (args.Length > 0)
        {
            var bytes = ExtractBytes(args[0]);
            if (bytes != null) WriteBytes(bytes);
        }
        // Call callback if provided (last arg that's callable)
        if (args.Length > 0 && args[^1].IsCallable)
            args[^1].Call(JSValue.Undefined);
        return JSValue.True;
    }

    /// <summary>end([chunk][, encoding][, callback]) — write final chunk, close stream</summary>
    public JSValue End(JSValue[] args)
    {
        // Write final chunk if provided
        if (args.Length > 0 && !args[0].IsCallable)
        {
            var bytes = ExtractBytes(args[0]);
            if (bytes != null)
            {
                // If headers not sent yet and no content-length, set it now
                if (!_headersSent && !_headers.ContainsKey("content-length"))
                    _headers["content-length"] = bytes.Length.ToString();
                WriteBytes(bytes);
            }
            else
            {
                FlushHeaders();
            }
        }
        else
        {
            // No body — ensure headers are flushed
            if (!_headersSent && !_headers.ContainsKey("content-length"))
                _headers["content-length"] = "0";
            FlushHeaders();
        }

        if (_gone) return JSValue.Undefined;
        try { _response.Close(); }
        catch (Exception e) when (e is IOException or HttpListenerException or ObjectDisposedException) { _gone = true; }

        // Call callback if provided
        if (args.Length > 0 && args[^1].IsCallable)
            args[^1].Call(JSValue.Undefined);

        TsClrSet("finished", true);
        Emit([JSValue.FromString("finish")]);
        Emit([JSValue.FromString("close")]);
        return JSValue.Undefined;
    }
}
