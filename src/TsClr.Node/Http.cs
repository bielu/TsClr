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
        var handler = args.Length > 0 ? args[0] : JSValue.Undefined;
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
        string method = "GET";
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
            if (a.Length > 0) bodyParts.Add(a[0].ToStringJS());
            return JSValue.Undefined;
        });

        reqObj.DefineMethod("end", (_, a) =>
        {
            if (a.Length > 0 && !a[0].IsCallable) bodyParts.Add(a[0].ToStringJS());
            if (ended) return JSValue.Undefined;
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

    internal HttpServer(JSValue handler)
    {
        _requestHandler = handler;
    }

    public bool Listening => _listening;

    public JSValue Listen(JSValue[] args)
    {
        var port = args.Length > 0 ? (int)args[0].ToNumber() : 3000;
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

            if (callback.IsCallable)
                callback.Call(JSValue.Undefined);

            Emit([JSValue.FromString("listening")]);

            // Process requests in background
            _ = ProcessRequestsAsync(_cts.Token);
        }
        catch (Exception ex)
        {
            Emit([JSValue.FromString("error"), Fs.CreateNodeError(ex)]);
        }

        return JSValue.FromObject(this);
    }

    public void Close(JSValue[] args)
    {
        _cts?.Cancel();
        _listener?.Stop();
        _listening = false;
        EventLoop.Current?.Unref();
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        if (callback.IsCallable) callback.Call(JSValue.Undefined);
        Emit([JSValue.FromString("close")]);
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

        // Call the request handler
        if (_requestHandler.IsCallable)
        {
            try { _requestHandler.Call(JSValue.Undefined, [JSValue.FromObject(req), JSValue.FromObject(res)]); }
            catch (Exception ex)
            {
                var msg = ex is System.Reflection.TargetInvocationException tie
                    ? tie.InnerException?.Message ?? ex.Message : ex.Message;
                Console.Error.WriteLine($"[tsclr] Request handler error: {msg}");
                Console.Error.WriteLine(ex.InnerException?.StackTrace ?? ex.StackTrace);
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
[JSExport]
public class IncomingMessage : JSObject
{
    private readonly string? _body;

    internal IncomingMessage(HttpListenerRequest request)
    {
        TsClrSet("method", request.HttpMethod);
        TsClrSet("url", request.RawUrl ?? "/");
        TsClrSet("httpVersion", $"{request.ProtocolVersion.Major}.{request.ProtocolVersion.Minor}");

        var headers = new JSObject();
        foreach (string key in request.Headers.AllKeys)
            headers.TsClrSet(key.ToLowerInvariant(), request.Headers[key] ?? "");
        TsClrSet("headers", JSValue.FromObject(headers));

        if (request.HasEntityBody)
        {
            using var reader = new StreamReader(request.InputStream, request.ContentEncoding);
            _body = reader.ReadToEnd();
        }

        // Own property so it survives Object.setPrototypeOf
        DefineMethod("on", (_, a) => On(a));
    }

    public JSValue On(JSValue[] args)
    {
        var eventName = args.Length > 0 ? args[0].ToStringJS() : "";
        var handler = args.Length > 1 ? args[1] : JSValue.Undefined;

        if (eventName == "data" && _body != null && handler.IsCallable)
            handler.Call(JSValue.Undefined, [JSValue.FromString(_body)]);
        else if (eventName == "end" && handler.IsCallable)
            handler.Call(JSValue.Undefined);

        return JSValue.FromObject(this);
    }
}

/// <summary>
/// Node.js http.ServerResponse — represents an HTTP response.
/// </summary>
[JSExport]
public class ServerResponse : JSObject
{
    private readonly HttpListenerResponse _response;
    private readonly Dictionary<string, string> _headers = new();
    private readonly List<string> _body = new();
    private int _statusCode = 200;

    internal ServerResponse(HttpListenerResponse response)
    {
        _response = response;
        TsClrSet("statusCode", 200.0);
        TsClrSet("headersSent", false);

        // Install methods as own properties so they survive Object.setPrototypeOf
        // (Express replaces the prototype with its own response prototype)
        DefineMethod("writeHead", (_, a) => WriteHead(a));
        DefineMethod("setHeader", (_, a) => SetHeader(a.Length > 0 ? a[0].ToStringJS() : "", a.Length > 1 ? a[1].ToStringJS() : ""));
        DefineMethod("getHeader", (_, a) => GetHeader(a.Length > 0 ? a[0].ToStringJS() : ""));
        DefineMethod("removeHeader", (_, a) => RemoveHeader(a.Length > 0 ? a[0].ToStringJS() : ""));
        DefineMethod("hasHeader", (_, a) => JSValue.FromBool(HasHeader(a.Length > 0 ? a[0].ToStringJS() : "")));
        DefineMethod("write", (_, a) => Write(a));
        DefineMethod("end", (_, a) => End(a));
    }

    public JSValue WriteHead(JSValue[] args)
    {
        _statusCode = args.Length > 0 ? (int)args[0].ToNumber() : 200;
        TsClrSet("statusCode", (double)_statusCode);
        if (args.Length > 1 && args[1].IsObject)
        {
            var h = args[1].AsObject();
            foreach (var key in h.OwnPropertyKeys())
                _headers[key] = h.TsClrGet(key).ToStringJS();
        }
        return JSValue.FromObject(this);
    }

    public JSValue SetHeader(string name, string value)
    {
        _headers[name] = value;
        return JSValue.Undefined;
    }

    public JSValue GetHeader(string name)
    {
        return _headers.TryGetValue(name, out var val) ? JSValue.FromString(val) : JSValue.Undefined;
    }

    public JSValue RemoveHeader(string name)
    {
        _headers.Remove(name);
        return JSValue.Undefined;
    }

    public bool HasHeader(string name) => _headers.ContainsKey(name);

    public JSValue Write(JSValue[] args)
    {
        if (args.Length > 0) _body.Add(args[0].ToStringJS());
        return JSValue.True;
    }

    public JSValue End(JSValue[] args)
    {
        if (args.Length > 0 && !args[0].IsCallable) _body.Add(args[0].ToStringJS());

        _response.StatusCode = _statusCode;
        foreach (var kv in _headers)
        {
            if (kv.Key.Equals("content-type", StringComparison.OrdinalIgnoreCase))
                _response.ContentType = kv.Value;
            else
                _response.AddHeader(kv.Key, kv.Value);
        }
        var body = string.Join("", _body);
        var bytes = System.Text.Encoding.UTF8.GetBytes(body);
        _response.ContentLength64 = bytes.Length;
        _response.OutputStream.Write(bytes);
        _response.Close();
        TsClrSet("headersSent", true);
        return JSValue.Undefined;
    }
}
