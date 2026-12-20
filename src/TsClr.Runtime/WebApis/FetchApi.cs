using System.Text;
using System.Text.Json;
using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

/// <summary>
///   const res = await fetch("https://example.com");
///   const text = await res.text();
/// </summary>
[JSExport]
public class FetchApi : JSObject
{
    private readonly HttpClient _httpClient;

    public FetchApi(HttpClient httpClient) => _httpClient = httpClient;

    [JSExport("fetch")]
    public JSValue Fetch(JSValue[] args)
    {
        var realm = Realm.Current;
        var promise = new JSPromise();

        var urlArg = args.Length > 0 ? args[0] : JSValue.Undefined;
        var options = args.Length > 1 && args[1].Type == JSType.Object ? args[1].AsObject() : null;

        string url;
        var method = "GET";
        var bodyArg = JSValue.Undefined;
        var headersArg = JSValue.Undefined;
        var signal = JSValue.Undefined;

        if (urlArg.Type == JSType.Object)
        {
            var reqObj = urlArg.AsObject();
            if (reqObj.TsClrGet("url").Type == JSType.String && reqObj.TsClrGet("method").Type == JSType.String)
            {
                url = reqObj.TsClrGet("url").ToStringJS();
                method = reqObj.TsClrGet("method").ToStringJS();
                headersArg = reqObj.TsClrGet("headers");
                var reqBody = reqObj.TsClrGet("body");
                if (!reqBody.IsNullOrUndefined) bodyArg = reqBody;
                var sig = reqObj.TsClrGet("signal");
                if (!sig.IsNullOrUndefined) signal = sig;
            }
            else url = urlArg.ToStringJS();
        }
        else url = urlArg.ToStringJS();

        if (options != null)
        {
            var m = options.TsClrGet("method"); if (!m.IsNullOrUndefined) method = m.ToStringJS();
            var h = options.TsClrGet("headers"); if (!h.IsNullOrUndefined) headersArg = h;
            var b = options.TsClrGet("body"); if (!b.IsNullOrUndefined) bodyArg = b;
            var sig = options.TsClrGet("signal"); if (!sig.IsNullOrUndefined) signal = sig;
        }

        // A stream is read before it is sent
        if (bodyArg.IsObject && bodyArg.TsClrGet("getReader").IsCallable)
        {
            var whole = new FetchResponse([bodyArg]).ArrayBuffer();
            return JSValue.FromObject(JSPromise.Resolved(whole).Then(JSValue.FromObject(new JSNativeFunction((_, read) =>
            {
                var copy = realm.CreateObject();
                foreach (var key in options?.OwnPropertyKeys() ?? []) copy.TsClrSet(key, options!.TsClrGet(key));
                copy.TsClrSet("body", read[0]);
                return Fetch([urlArg, JSValue.FromObject(copy)]);
            }))));
        }

        var abort = signal.IsObject ? signal.AsObject() as AbortSignal : null;
        if (abort is { Aborted: true })
        {
            promise.Reject(abort.Reason);
            return JSValue.FromObject(promise);
        }
        var ct = abort?.Token ?? CancellationToken.None;

        var requestMessage = new HttpRequestMessage(new HttpMethod(method.ToUpperInvariant()), url);

        if (!bodyArg.IsNullOrUndefined)
        {
            requestMessage.Content = new ByteArrayContent(FetchBody.BytesOf(bodyArg));
            if (FetchBody.TypeOf(bodyArg) is { } type) requestMessage.Content.Headers.TryAddWithoutValidation("Content-Type", type);
        }

        // .NET keeps the headers that describe the body with the body
        foreach (var (name, value) in new FetchHeaders([headersArg]).Pairs)
            if (!requestMessage.Headers.TryAddWithoutValidation(name, value) && requestMessage.Content is { } content)
            {
                content.Headers.Remove(name);
                content.Headers.TryAddWithoutValidation(name, value);
            }

        var callerLoop = EventLoop.Current;
        callerLoop?.Ref(); // a request keeps the program alive

        Task.Run(async () =>
        {
            try
            {
                var response = await _httpClient.SendAsync(requestMessage, HttpCompletionOption.ResponseHeadersRead, ct);
                var body = new BodyStream(await response.Content.ReadAsStreamAsync(ct), ct, () => abort?.Reason ?? JSValue.Undefined);
                var isEmpty = requestMessage.Method == HttpMethod.Head || (int)response.StatusCode is 204 or 205 or 304;

                void Resolve()
                {
                    var resp = new FetchResponse(
                        isEmpty ? null : body,
                        (int)response.StatusCode,
                        response.ReasonPhrase ?? "",
                        response.IsSuccessStatusCode,
                        response.RequestMessage?.RequestUri?.AbsoluteUri ?? url);

                    foreach (var h in response.Headers)
                        resp.Headers.Set(h.Key, string.Join(", ", h.Value));
                    foreach (var h in response.Content.Headers)
                        resp.Headers.Set(h.Key, string.Join(", ", h.Value));

                    promise.Resolve(JSValue.FromObject(resp));
                }

                if (callerLoop != null) callerLoop.EnqueueMicrotask(() => { callerLoop.Unref(); Resolve(); });
                else Resolve();
            }
            catch (Exception ex)
            {
                void Reject()
                {
                    if (abort is { Aborted: true }) { promise.Reject(abort.Reason); return; }
                    var error = JSErrorHelper.CreateErrorObject("TypeError", "fetch failed");
                    error.AsObject().TsClrSet("cause", JSErrorHelper.CreateErrorObject("Error", ex.Message));
                    promise.Reject(error);
                }
                if (callerLoop != null) callerLoop.EnqueueMicrotask(() => { callerLoop.Unref(); Reject(); });
                else Reject();
            }
        });

        return JSValue.FromObject(promise);
    }

    // === JSON helpers ===
    [JSIgnore] internal static JSValue ParseJson(string text)
    {
        using var doc = JsonDocument.Parse(text);
        return ConvertElement(doc.RootElement);
    }

    private static JSValue ConvertElement(JsonElement e) => e.ValueKind switch
    {
        JsonValueKind.Null => JSValue.Null,
        JsonValueKind.True => JSValue.True,
        JsonValueKind.False => JSValue.False,
        JsonValueKind.Number => JSValue.FromDouble(e.GetDouble()),
        JsonValueKind.String => JSValue.FromString(e.GetString() ?? ""),
        JsonValueKind.Array => ConvertArray(e),
        JsonValueKind.Object => ConvertObject(e),
        _ => JSValue.Undefined
    };

    private static JSValue ConvertArray(JsonElement e)
    {
        var arr = Realm.Current.CreateArray();
        foreach (var item in e.EnumerateArray()) arr.Push(ConvertElement(item));
        return JSValue.FromObject(arr);
    }

    private static JSValue ConvertObject(JsonElement e)
    {
        var obj = Realm.Current.CreateObject();
        foreach (var prop in e.EnumerateObject()) obj.TsClrSet(prop.Name, ConvertElement(prop.Value));
        return JSValue.FromObject(obj);
    }
}

/// <summary>
///   const headers = new Headers({ "Content-Type": "application/json" });
///   headers.get("content-type")  // "application/json"
/// </summary>
[JSExport("Headers")]
public class FetchHeaders : JSObject
{
    private readonly Dictionary<string, List<string>> _map = new(StringComparer.OrdinalIgnoreCase);

    public FetchHeaders() { InstallSymbolIterator(); }

    public FetchHeaders(JSValue[] args)
    {
        if (args.Length > 0)
        {
            if (args[0].AsArray() is { } arr)
            {
                // new Headers([["key", "value"], ...])
                for (var i = 0; i < arr.ArrayLength; i++)
                {
                    var pair = arr.GetIndex(i).AsArray();
                    if (pair is { ArrayLength: >= 2 })
                        _map[pair.GetIndex(0).ToStringJS().ToLowerInvariant()] = [pair.GetIndex(1).ToStringJS()];
                }
            }
            else if (args[0].Type == JSType.Object)
            {
                var init = args[0].AsObject();
                if (init is FetchHeaders other)
                    foreach (var (key, values) in other._map) _map[key] = [.. values];
                else foreach (var key in init.OwnPropertyKeys())
                    _map[key.ToLowerInvariant()] = [init.TsClrGet(key).ToStringJS()];
            }
        }
        InstallSymbolIterator();
    }

    private void InstallSymbolIterator()
    {
        var iteratorFn = new JSNativeFunction((thisArg, _) =>
        {
            var self = thisArg.AsObject() as FetchHeaders ?? this;
            return Operations.JSRuntime.GetIterator(self.Entries());
        }, "[Symbol.iterator]");
        TsClrSet(JSValue.FromSymbol(JSSymbol.Iterator), JSValue.FromObject(iteratorFn));
    }

    public JSValue Get(string name)
    {
        var key = name.ToLowerInvariant();
        return _map.TryGetValue(key, out var vals) ? JSValue.FromString(string.Join(", ", vals)) : JSValue.Null;
    }

    public void Set(string name, string value) => _map[name.ToLowerInvariant()] = [value];

    public bool Has(string name) => _map.ContainsKey(name.ToLowerInvariant());

    [JSExport("delete")]
    public void Remove(string name) => _map.Remove(name.ToLowerInvariant());

    public void Append(string name, string value)
    {
        var key = name.ToLowerInvariant();
        if (!_map.TryGetValue(key, out var list)) { list = []; _map[key] = list; }
        list.Add(value);
    }

    [JSIgnore] internal IEnumerable<(string Name, string Value)> Pairs => _map.Select(entry => (entry.Key, string.Join(", ", entry.Value)));

    public JSValue Entries()
    {
        var arr = Realm.Current.CreateArray();
        foreach (var kvp in _map.OrderBy(k => k.Key))
        {
            var pair = Realm.Current.CreateArray();
            pair.Push(JSValue.FromString(kvp.Key));
            pair.Push(JSValue.FromString(string.Join(", ", kvp.Value)));
            arr.Push(JSValue.FromObject(pair));
        }
        return JSValue.FromObject(arr);
    }

    public JSValue Keys()
    {
        var arr = Realm.Current.CreateArray();
        foreach (var key in _map.Keys.OrderBy(k => k)) arr.Push(JSValue.FromString(key));
        return JSValue.FromObject(arr);
    }

    public JSValue Values()
    {
        var arr = Realm.Current.CreateArray();
        foreach (var kvp in _map.OrderBy(k => k.Key))
            arr.Push(JSValue.FromString(string.Join(", ", kvp.Value)));
        return JSValue.FromObject(arr);
    }

    public void ForEach(JSValue callback)
    {
        var self = JSValue.FromObject(this);
        foreach (var kvp in _map.OrderBy(k => k.Key))
            callback.Call(self, [JSValue.FromString(string.Join(", ", kvp.Value)), JSValue.FromString(kvp.Key), self]);
    }

    /// <summary>
    /// Make Headers iterable (for...of support). Yields [key, value] pairs.
    /// </summary>
    [JSIgnore]
    public void InstallIterator()
    {
        var entries = Entries();
        var iteratorFn = new JSNativeFunction((thisArg, _) =>
        {
            var self = thisArg.AsObject() as FetchHeaders;
            if (self == null) return JSValue.Undefined;
            var arr = self.Entries();
            return Operations.JSRuntime.GetIterator(arr);
        }, "[Symbol.iterator]");
        TsClrSet(JSValue.FromSymbol(JSSymbol.Iterator), JSValue.FromObject(iteratorFn));
    }
}

/// <summary>
///   const req = new Request("https://example.com", { method: "POST", body: "data" });
/// </summary>
[JSExport("Request")]
public class FetchRequest : FetchBody
{
    public string Url { get; }
    public string Method { get; }
    public string Redirect { get; }
    public FetchHeaders Headers { get; }
    public JSValue Signal { get; }

    public FetchRequest(JSValue[] args) : this(args.Length > 0 ? args[0] : JSValue.Undefined, args.Length > 1 ? args[1] : JSValue.Undefined) { }

    private FetchRequest(JSValue input, JSValue init) : base(First(init, input, "body"))
    {
        Url = input.IsObject && input.AsObject() is FetchRequest request ? request.Url : new UrlBinding([input]).Href;
        Method = First(init, input, "method") is { IsNullOrUndefined: false } method ? method.ToStringJS().ToUpperInvariant() : "GET";
        Redirect = First(init, input, "redirect") is { IsNullOrUndefined: false } redirect ? redirect.ToStringJS() : "follow";
        Headers = new FetchHeaders([First(init, input, "headers")]);
        Signal = First(init, input, "signal") is { IsNullOrUndefined: false } signal ? signal : new AbortController().Signal;
        Describe(Headers);
    }

    /// <summary>What the options say, or else the request that is copied</summary>
    private static JSValue First(JSValue init, JSValue input, string name)
    {
        if (init.IsObject && init.TsClrGet(name) is { IsUndefined: false } value) return value;
        return input.IsObject && input.AsObject() is FetchRequest ? input.TsClrGet(name) : JSValue.Undefined;
    }

    public FetchRequest Clone()
    {
        var init = Realm.Current.CreateObject();
        init.TsClrSet("body", CopyOfBody());
        return new FetchRequest(JSValue.FromObject(this), JSValue.FromObject(init));
    }
}

/// <summary>
///   const res = new Response("body", { status: 200 });
///   await res.text()  // "body"
/// </summary>
[JSExport("Response")]
public class FetchResponse : FetchBody
{
    public double Status { get; private set; }
    public string StatusText { get; private set; } = "";
    public bool Ok { get; private set; }
    public string Url { get; private set; } = "";
    public bool Redirected { get; private set; }
    public string Type { get; private set; } = "";
    public FetchHeaders Headers { get; private set; } = null!;

    public FetchResponse(JSValue[] args) : base(args.Length > 0 ? args[0] : JSValue.Undefined)
    {
        var init = args.Length > 1 && args[1].Type == JSType.Object ? args[1].AsObject() : null;

        var status = init != null ? (int)init.TsClrGet("status").ToNumber() : 200;
        if (status == 0) status = 200;

        Status = status;
        StatusText = init != null && !init.TsClrGet("statusText").IsNullOrUndefined ? init.TsClrGet("statusText").ToStringJS() : "";
        Ok = status is >= 200 and < 300;
        Url = "";
        Redirected = false;
        Type = "default";
        Headers = new FetchHeaders(init != null ? [init.TsClrGet("headers")] : []);
        Describe(Headers);
    }

    internal FetchResponse(BodyStream? body, int status, string statusText, bool ok, string url) : base(body) => Describe(status, statusText, ok, url);

    internal FetchResponse(byte[] body, int status, string statusText, bool ok, string url) : base(body) => Describe(status, statusText, ok, url);

    private void Describe(int status, string statusText, bool ok, string url)
    {
        Status = status;
        StatusText = statusText;
        Ok = ok;
        Url = url;
        Redirected = false;
        Type = "basic";
        Headers = new FetchHeaders();
    }

    // Response.json(data, init?) — static factory
    [JSExport("json")]
    public static FetchResponse JsonFactory(JSValue[] args)
    {
        var data = args.Length > 0 ? args[0] : JSValue.Undefined;
        var init = args.Length > 1 && args[1].Type == JSType.Object ? args[1].AsObject() : null;
        var jsonStr = Stringify(data);
        var bodyBytes = Encoding.UTF8.GetBytes(jsonStr);
        var status = init != null ? (int)init.TsClrGet("status").ToNumber() : 200;
        if (status == 0) status = 200;
        var resp = new FetchResponse(bodyBytes, status, "", status is >= 200 and < 300, "");
        resp.Headers.Set("content-type", "application/json");
        return resp;
    }

    // Response.redirect(url, status?) — static factory
    [JSExport("redirect")]
    public static FetchResponse RedirectFactory(JSValue[] args)
    {
        var url = args.Length > 0 ? args[0].ToStringJS() : "";
        var status = args.Length > 1 ? (int)args[1].ToNumber() : 302;
        var resp = new FetchResponse([], status, "", false, "");
        resp.Headers.Set("location", url);
        return resp;
    }

    private static string Stringify(JSValue value)
    {
        if (value.IsNullOrUndefined) return "null";
        if (value.Type == JSType.String) return $"\"{Escape(value.ToStringJS())}\"";
        if (value.Type is JSType.Number or JSType.Boolean) return value.ToStringJS();
        if (value.AsArray() is { } arr)
        {
            var items = new List<string>();
            for (var i = 0; i < arr.ArrayLength; i++) items.Add(Stringify(arr.GetIndex(i)));
            return "[" + string.Join(",", items) + "]";
        }
        if (value.Type == JSType.Object)
        {
            var obj = value.AsObject();
            var entries = new List<string>();
            foreach (var key in obj.OwnPropertyKeys())
            {
                var desc = obj.GetOwnPropertyDescriptor(key);
                if (desc is { Enumerable: true }) entries.Add($"\"{Escape(key)}\":{Stringify(desc.Value ?? JSValue.Undefined)}");
            }
            return "{" + string.Join(",", entries) + "}";
        }
        return "null";
    }

    private static string Escape(string s) =>
        s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\n", "\\n").Replace("\r", "\\r").Replace("\t", "\\t");
}
