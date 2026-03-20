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

        // Create a JSObject wrapper with methods exposed directly
        var realm = TsClr.Runtime.Environment.Realm.Current;
        var obj = realm.CreateObject();
        obj.DefineMethod("listen", (_, a) => server.Listen(a));
        obj.DefineMethod("close", (_, a) => { server.Close(a); return JSValue.Undefined; });
        obj.DefineMethod("on", (_, a) => {
            if (a.Length >= 2) server.On(a[0].ToStringJS(), a[1]);
            return JSValue.FromObject(obj);
        });
        obj.DefineMethod("once", (_, a) => {
            if (a.Length >= 2) server.Once(a[0].ToStringJS(), a[1]);
            return JSValue.FromObject(obj);
        });
        obj.DefineMethod("emit", (_, a) => {
            server.Emit(a);
            return JSValue.FromObject(obj);
        });
        obj.Set("listening", false);

        return JSValue.FromObject(obj);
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
            var hostname = opts.Get("hostname").ToStringJS();
            if (hostname == "undefined") hostname = opts.Get("host").ToStringJS();
            if (hostname == "undefined") hostname = "localhost";
            var port = opts.Get("port");
            var path = opts.Get("path").ToStringJS();
            if (path == "undefined") path = "/";
            method = opts.Get("method").ToStringJS();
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
                        resObj.Set("statusCode", (double)response.StatusCode);
                        resObj.Set("statusMessage", response.ReasonPhrase ?? "");
                        var headers = Realm.Current.CreateObject();
                        foreach (var h in response.Headers)
                            headers.Set(h.Key.ToLowerInvariant(), string.Join(", ", h.Value));
                        foreach (var h in response.Content.Headers)
                            headers.Set(h.Key.ToLowerInvariant(), string.Join(", ", h.Value));
                        resObj.Set("headers", headers);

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
                        reqObj.Get("emit").Call(reqObj, [JSValue.FromString("error"), Fs.CreateNodeError(ex)]);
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
            obj.Set("200", "OK");
            obj.Set("201", "Created");
            obj.Set("204", "No Content");
            obj.Set("301", "Moved Permanently");
            obj.Set("302", "Found");
            obj.Set("304", "Not Modified");
            obj.Set("400", "Bad Request");
            obj.Set("401", "Unauthorized");
            obj.Set("403", "Forbidden");
            obj.Set("404", "Not Found");
            obj.Set("405", "Method Not Allowed");
            obj.Set("500", "Internal Server Error");
            obj.Set("502", "Bad Gateway");
            obj.Set("503", "Service Unavailable");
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
                // "+" requires admin on macOS — fall back to localhost
                _listener.Prefixes.Clear();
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

        return JSValue.Undefined; // return self — the Wrap mechanism handles this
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
        var realm = Realm.Current;

        // Build IncomingMessage (req)
        var req = realm.CreateObject();
        req.Set("method", ctx.Request.HttpMethod);
        req.Set("url", ctx.Request.RawUrl ?? "/");
        req.Set("httpVersion", $"{ctx.Request.ProtocolVersion.Major}.{ctx.Request.ProtocolVersion.Minor}");
        var headers = realm.CreateObject();
        foreach (string key in ctx.Request.Headers.AllKeys)
            headers.Set(key.ToLowerInvariant(), ctx.Request.Headers[key] ?? "");
        req.Set("headers", headers);

        // Body reading
        string? bodyStr = null;
        if (ctx.Request.HasEntityBody)
        {
            using var reader = new StreamReader(ctx.Request.InputStream, ctx.Request.ContentEncoding);
            bodyStr = reader.ReadToEnd();
        }
        req.DefineMethod("on", (_, a) =>
        {
            var evName = a.Length > 0 ? a[0].ToStringJS() : "";
            var handler = a.Length > 1 ? a[1] : JSValue.Undefined;
            if (evName == "data" && bodyStr != null && handler.IsCallable)
                handler.Call(JSValue.Undefined, [JSValue.FromString(bodyStr)]);
            if (evName == "end" && handler.IsCallable)
                handler.Call(JSValue.Undefined);
            return req;
        });

        // Build ServerResponse (res)
        var res = realm.CreateObject();
        var statusCode = 200;
        var responseHeaders = new Dictionary<string, string>();
        var responseBody = new List<string>();
        var headersSent = false;

        res.Set("statusCode", 200.0);
        res.Set("headersSent", false);

        res.DefineMethod("writeHead", (_, a) =>
        {
            statusCode = a.Length > 0 ? (int)a[0].ToNumber() : 200;
            res.Set("statusCode", (double)statusCode);
            if (a.Length > 1 && a[1].IsObject)
            {
                var h = a[1].AsObject();
                foreach (var key in h.OwnPropertyKeys())
                    responseHeaders[key] = h.Get(key).ToStringJS();
            }
            return res;
        });

        res.DefineMethod("setHeader", (_, a) =>
        {
            if (a.Length >= 2) responseHeaders[a[0].ToStringJS()] = a[1].ToStringJS();
            return JSValue.Undefined;
        });

        res.DefineMethod("getHeader", (_, a) =>
        {
            var name = a.Length > 0 ? a[0].ToStringJS() : "";
            return responseHeaders.TryGetValue(name, out var val) ? JSValue.FromString(val) : JSValue.Undefined;
        });

        res.DefineMethod("write", (_, a) =>
        {
            if (a.Length > 0) responseBody.Add(a[0].ToStringJS());
            return JSValue.True;
        });

        res.DefineMethod("end", (_, a) =>
        {
            if (a.Length > 0 && !a[0].IsCallable) responseBody.Add(a[0].ToStringJS());
            // Send response
            ctx.Response.StatusCode = statusCode;
            foreach (var kv in responseHeaders)
            {
                if (kv.Key.Equals("content-type", StringComparison.OrdinalIgnoreCase))
                    ctx.Response.ContentType = kv.Value;
                else
                    ctx.Response.AddHeader(kv.Key, kv.Value);
            }
            var body = string.Join("", responseBody);
            var bytes = System.Text.Encoding.UTF8.GetBytes(body);
            ctx.Response.ContentLength64 = bytes.Length;
            ctx.Response.OutputStream.Write(bytes);
            ctx.Response.Close();
            res.Set("headersSent", true);
            return JSValue.Undefined;
        });

        // Call the request handler
        if (_requestHandler.IsCallable)
        {
            try { _requestHandler.Call(JSValue.Undefined, [req, res]); }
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

        Emit([JSValue.FromString("request"), req, res]);
    }
}
