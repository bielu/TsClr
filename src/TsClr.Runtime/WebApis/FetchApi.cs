using System.Text;
using System.Text.Json;
using TsClr.Runtime;
using TsClr.Runtime.Async;
using TsClr.Runtime.Environment;
using TsClr.Runtime.Globals;

namespace TsClr.Runtime.WebApis;

/// <summary>
/// Fetch API: fetch(), Headers, Request, Response.
/// Instance-based binding — HttpClient injected via constructor.
///
/// Usage:
///   var fetchApi = new FetchApi(httpClient);
///   fetchApi.Install(realm);
///   // — OR via binding registry for fetch() only: —
///   JSBindingRegistry.Install(realm, fetchApi);
///   fetchApi.InstallConstructors(realm);
/// </summary>
[JSScope("global")]
public class FetchApi
{
    private const string HeadersSlot = "[[HeadersData]]";
    private const string BodySlot = "[[BodyData]]";

    private readonly HttpClient _httpClient;

    // Shared prototypes — created during Install
    private JSObject? _headersProto;
    private JSObject? _responseProto;
    private JSObject? _requestProto;

    public FetchApi(HttpClient httpClient) => _httpClient = httpClient;

    /// <summary>
    /// Full install: fetch() global + Headers/Request/Response constructors.
    /// </summary>
    public void Install(Realm realm)
    {
        _headersProto = CreateHeadersPrototype(realm);
        _responseProto = CreateResponsePrototype(realm, _headersProto);
        _requestProto = CreateRequestPrototype(realm, _headersProto);

        // Headers constructor
        var headersCtor = new JSFunction(
            (_, args) => CreateHeaders(realm, _headersProto, args),
            (args, _) => CreateHeaders(realm, _headersProto, args),
            "Headers", 0
        );
        headersCtor.Set("prototype", JSValue.FromObject(_headersProto));
        realm.GlobalObject.Set("Headers", JSValue.FromObject(headersCtor));

        // Request constructor
        var requestCtor = new JSFunction(
            (_, args) => CreateRequest(realm, _requestProto, _headersProto, args),
            (args, _) => CreateRequest(realm, _requestProto, _headersProto, args),
            "Request", 1
        );
        requestCtor.Set("prototype", JSValue.FromObject(_requestProto));
        realm.GlobalObject.Set("Request", JSValue.FromObject(requestCtor));

        // Response constructor
        var responseCtor = new JSFunction(
            (_, args) => CreateResponse(realm, _responseProto, _headersProto, args),
            (args, _) => CreateResponse(realm, _responseProto, _headersProto, args),
            "Response", 0
        );
        responseCtor.Set("prototype", JSValue.FromObject(_responseProto));

        // Response.json(data, init?)
        responseCtor.DefineMethod("json", (_, args) =>
        {
            var data = args.Length > 0 ? args[0] : JSValue.Undefined;
            var init = args.Length > 1 && args[1].Type == JSType.Object ? args[1].AsObject() : null;
            var jsonStr = Stringify(data);
            var bodyBytes = Encoding.UTF8.GetBytes(jsonStr);
            var status = init != null ? (int)init.Get("status").ToNumber() : 200;
            if (status == 0) status = 200;

            var resp = realm.CreateObject();
            resp.Prototype = _responseProto;
            resp.SetInternalSlot(BodySlot, bodyBytes);
            resp.Set("status", (double)status);
            resp.Set("statusText", "");
            resp.Set("ok", JSValue.FromBool(status >= 200 && status < 300));
            resp.Set("url", "");
            resp.Set("redirected", JSValue.False);
            resp.Set("type", "default");
            resp.Set("bodyUsed", JSValue.False);

            var headers = CreateHeaders(realm, _headersProto, []);
            SetHeader(headers, "content-type", "application/json");
            if (init != null)
            {
                var initHeaders = init.Get("headers");
                MergeHeaders(headers, initHeaders);
            }
            resp.Set("headers", JSValue.FromObject(headers));
            return JSValue.FromObject(resp);
        }, 1);

        // Response.redirect(url, status?)
        responseCtor.DefineMethod("redirect", (_, args) =>
        {
            var url = args.Length > 0 ? args[0].ToStringJS() : "";
            var status = args.Length > 1 ? (int)args[1].ToNumber() : 302;

            var resp = realm.CreateObject();
            resp.Prototype = _responseProto;
            resp.SetInternalSlot(BodySlot, Array.Empty<byte>());
            resp.Set("status", (double)status);
            resp.Set("statusText", "");
            resp.Set("ok", JSValue.False);
            resp.Set("url", "");
            resp.Set("redirected", JSValue.True);
            resp.Set("type", "default");
            resp.Set("bodyUsed", JSValue.False);

            var headers = CreateHeaders(realm, _headersProto, []);
            SetHeader(headers, "location", url);
            resp.Set("headers", JSValue.FromObject(headers));
            return JSValue.FromObject(resp);
        }, 1);

        realm.GlobalObject.Set("Response", JSValue.FromObject(responseCtor));

        // fetch() global — uses the binding attribute
        realm.GlobalObject.DefineMethod("fetch", (_, args) => Fetch(args), 1);
    }

    // ===== fetch() — the main export =====

    [JSExport("fetch")]
    public JSValue Fetch(JSValue[] args)
    {
        var realm = Realm.Current;
        var promise = new JSPromise { Prototype = realm.ObjectPrototype };

        var urlArg = args.Length > 0 ? args[0] : JSValue.Undefined;
        var options = args.Length > 1 && args[1].Type == JSType.Object ? args[1].AsObject() : null;

        string url;
        string method = "GET";
        JSValue bodyArg = JSValue.Undefined;
        JSValue headersArg = JSValue.Undefined;
        CancellationToken ct = CancellationToken.None;

        // Handle Request object as first arg
        if (urlArg.Type == JSType.Object)
        {
            var reqObj = urlArg.AsObject();
            if (reqObj.Get("url").Type == JSType.String && reqObj.Get("method").Type == JSType.String)
            {
                url = reqObj.Get("url").ToStringJS();
                method = reqObj.Get("method").ToStringJS();
                headersArg = reqObj.Get("headers");
                var reqBody = reqObj.Get("body");
                if (!reqBody.IsNullOrUndefined) bodyArg = reqBody;
                var sig = reqObj.Get("signal");
                if (!sig.IsNullOrUndefined) ct = AbortSignal.GetToken(sig);
            }
            else
            {
                url = urlArg.ToStringJS();
            }
        }
        else
        {
            url = urlArg.ToStringJS();
        }

        if (options != null)
        {
            var m = options.Get("method");
            if (!m.IsNullOrUndefined) method = m.ToStringJS();
            var h = options.Get("headers");
            if (!h.IsNullOrUndefined) headersArg = h;
            var b = options.Get("body");
            if (!b.IsNullOrUndefined) bodyArg = b;
            var sig = options.Get("signal");
            if (!sig.IsNullOrUndefined) ct = AbortSignal.GetToken(sig);
        }

        var requestMessage = new HttpRequestMessage(new HttpMethod(method.ToUpperInvariant()), url);

        // Set headers
        if (!headersArg.IsNullOrUndefined && headersArg.Type == JSType.Object)
        {
            var hObj = headersArg.AsObject();
            var hMap = hObj.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
            if (hMap != null)
            {
                foreach (var kvp in hMap)
                    foreach (var v in kvp.Value)
                        requestMessage.Headers.TryAddWithoutValidation(kvp.Key, v);
            }
            else
            {
                foreach (var key in hObj.OwnPropertyKeys())
                    requestMessage.Headers.TryAddWithoutValidation(key, hObj.Get(key).ToStringJS());
            }
        }

        // Set body
        if (!bodyArg.IsNullOrUndefined)
        {
            var bodyStr = bodyArg.ToStringJS();
            var content = new StringContent(bodyStr, Encoding.UTF8);

            if (headersArg.Type == JSType.Object)
            {
                var hObj2 = headersArg.AsObject();
                string? ct2 = null;
                var hMap2 = hObj2.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                if (hMap2 != null && hMap2.TryGetValue("content-type", out var vals))
                    ct2 = vals.FirstOrDefault();
                else
                {
                    var ctVal = hObj2.Get("Content-Type");
                    if (!ctVal.IsNullOrUndefined) ct2 = ctVal.ToStringJS();
                    else
                    {
                        ctVal = hObj2.Get("content-type");
                        if (!ctVal.IsNullOrUndefined) ct2 = ctVal.ToStringJS();
                    }
                }
                if (ct2 != null)
                {
                    try { content.Headers.Remove("Content-Type"); content.Headers.TryAddWithoutValidation("Content-Type", ct2); }
                    catch { }
                }
            }
            requestMessage.Content = content;
        }

        var callerLoop = EventLoop.Current;
        var headersProto = _headersProto;
        var responseProto = _responseProto;

        Task.Run(async () =>
        {
            try
            {
                var response = await _httpClient.SendAsync(requestMessage, ct);
                var responseBytes = await response.Content.ReadAsByteArrayAsync(ct);

                void Resolve()
                {
                    var resp = realm.CreateObject();
                    if (responseProto != null) resp.Prototype = responseProto;
                    resp.SetInternalSlot(BodySlot, responseBytes);
                    resp.Set("status", (double)(int)response.StatusCode);
                    resp.Set("statusText", response.ReasonPhrase ?? "");
                    resp.Set("ok", JSValue.FromBool(response.IsSuccessStatusCode));
                    resp.Set("url", url);
                    resp.Set("redirected", JSValue.False);
                    resp.Set("type", "basic");
                    resp.Set("bodyUsed", JSValue.False);

                    if (headersProto != null)
                    {
                        var headers = CreateHeaders(realm, headersProto, []);
                        foreach (var h2 in response.Headers)
                            foreach (var v in h2.Value)
                                AppendHeader(headers, h2.Key.ToLowerInvariant(), v);
                        foreach (var h2 in response.Content.Headers)
                            foreach (var v in h2.Value)
                                AppendHeader(headers, h2.Key.ToLowerInvariant(), v);
                        resp.Set("headers", JSValue.FromObject(headers));
                    }

                    promise.Resolve(JSValue.FromObject(resp));
                }

                if (callerLoop != null) callerLoop.EnqueueMicrotask(Resolve);
                else Resolve();
            }
            catch (Exception ex)
            {
                void Reject() => promise.Reject(JSValue.FromString(ex.Message));
                if (callerLoop != null) callerLoop.EnqueueMicrotask(Reject);
                else Reject();
            }
        }, ct);

        return JSValue.FromObject(promise);
    }

    // ===== Headers =====

    internal static JSObject CreateHeaders(Realm realm, JSObject proto, JSValue[] args)
    {
        var obj = realm.CreateObject();
        obj.Prototype = proto;
        var map = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
        obj.SetInternalSlot(HeadersSlot, map);

        if (args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSObject init)
        {
            var srcMap = init.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
            if (srcMap != null)
                foreach (var kvp in srcMap) map[kvp.Key] = [..kvp.Value];
            else
                foreach (var key in init.OwnPropertyKeys())
                    map[key.ToLowerInvariant()] = [init.Get(key).ToStringJS()];
        }

        return obj;
    }

    private static void SetHeader(JSObject headers, string name, string value)
    {
        headers.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot)
            ?[name.ToLowerInvariant()] = [value];
    }

    private static void AppendHeader(JSObject headers, string name, string value)
    {
        var map = headers.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
        if (map != null)
        {
            var key = name.ToLowerInvariant();
            if (!map.TryGetValue(key, out var list)) { list = []; map[key] = list; }
            list.Add(value);
        }
    }

    private static void MergeHeaders(JSObject target, JSValue source)
    {
        if (source.IsNullOrUndefined) return;
        if (source.Type != JSType.Object) return;
        var obj = source.AsObject();
        var srcMap = obj.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
        if (srcMap != null)
        {
            var tgtMap = target.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
            if (tgtMap != null) foreach (var kvp in srcMap) tgtMap[kvp.Key] = [..kvp.Value];
        }
        else
        {
            foreach (var key in obj.OwnPropertyKeys())
                SetHeader(target, key, obj.Get(key).ToStringJS());
        }
    }

    private static JSObject CreateHeadersPrototype(Realm realm)
    {
        var proto = new JSObject { Prototype = realm.ObjectPrototype };

        proto.DefineMethod("get", (thisArg, args) =>
        {
            if (thisArg.Type == JSType.Object)
            {
                var map = thisArg.AsObject().GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                if (map != null)
                {
                    var name = args.Length > 0 ? args[0].ToStringJS().ToLowerInvariant() : "";
                    if (map.TryGetValue(name, out var vals)) return JSValue.FromString(string.Join(", ", vals));
                }
            }
            return JSValue.Null;
        }, 1);

        proto.DefineMethod("set", (thisArg, args) =>
        {
            if (thisArg.Type == JSType.Object)
            {
                var map = thisArg.AsObject().GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                if (map != null) map[args.Length > 0 ? args[0].ToStringJS().ToLowerInvariant() : ""] = [args.Length > 1 ? args[1].ToStringJS() : ""];
            }
            return JSValue.Undefined;
        }, 2);

        proto.DefineMethod("has", (thisArg, args) =>
        {
            if (thisArg.Type == JSType.Object)
            {
                var map = thisArg.AsObject().GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                if (map != null) return JSValue.FromBool(map.ContainsKey(args.Length > 0 ? args[0].ToStringJS().ToLowerInvariant() : ""));
            }
            return JSValue.False;
        }, 1);

        proto.DefineMethod("delete", (thisArg, args) =>
        {
            if (thisArg.Type == JSType.Object)
            {
                var map = thisArg.AsObject().GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                map?.Remove(args.Length > 0 ? args[0].ToStringJS().ToLowerInvariant() : "");
            }
            return JSValue.Undefined;
        }, 1);

        proto.DefineMethod("append", (thisArg, args) =>
        {
            if (thisArg.Type == JSType.Object)
            {
                var map = thisArg.AsObject().GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                if (map != null)
                {
                    var name = args.Length > 0 ? args[0].ToStringJS().ToLowerInvariant() : "";
                    if (!map.TryGetValue(name, out var list)) { list = []; map[name] = list; }
                    list.Add(args.Length > 1 ? args[1].ToStringJS() : "");
                }
            }
            return JSValue.Undefined;
        }, 2);

        proto.DefineMethod("entries", (thisArg, _) =>
        {
            if (thisArg.Type == JSType.Object)
            {
                var map = thisArg.AsObject().GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                if (map != null)
                {
                    var arr = realm.CreateArray();
                    foreach (var kvp in map.OrderBy(k => k.Key))
                    {
                        var entry = realm.CreateArray();
                        entry.Push(JSValue.FromString(kvp.Key));
                        entry.Push(JSValue.FromString(string.Join(", ", kvp.Value)));
                        arr.Push(JSValue.FromObject(entry));
                    }
                    return JSValue.FromObject(arr);
                }
            }
            return JSValue.FromObject(realm.CreateArray());
        });

        proto.DefineMethod("keys", (thisArg, _) =>
        {
            if (thisArg.Type == JSType.Object)
            {
                var map = thisArg.AsObject().GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                if (map != null)
                {
                    var arr = realm.CreateArray();
                    foreach (var key in map.Keys.OrderBy(k => k)) arr.Push(JSValue.FromString(key));
                    return JSValue.FromObject(arr);
                }
            }
            return JSValue.FromObject(realm.CreateArray());
        });

        proto.DefineMethod("values", (thisArg, _) =>
        {
            if (thisArg.Type == JSType.Object)
            {
                var map = thisArg.AsObject().GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                if (map != null)
                {
                    var arr = realm.CreateArray();
                    foreach (var kvp in map.OrderBy(k => k.Key)) arr.Push(JSValue.FromString(string.Join(", ", kvp.Value)));
                    return JSValue.FromObject(arr);
                }
            }
            return JSValue.FromObject(realm.CreateArray());
        });

        proto.DefineMethod("forEach", (thisArg, args) =>
        {
            if (thisArg.Type == JSType.Object)
            {
                var map = thisArg.AsObject().GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                if (map != null)
                {
                    var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
                    if (callback.IsCallable)
                        foreach (var kvp in map.OrderBy(k => k.Key))
                            callback.Call(thisArg, [JSValue.FromString(string.Join(", ", kvp.Value)), JSValue.FromString(kvp.Key), thisArg]);
                }
            }
            return JSValue.Undefined;
        }, 1);

        return proto;
    }

    // ===== Request =====

    private static JSObject CreateRequest(Realm realm, JSObject requestProto, JSObject headersProto, JSValue[] args)
    {
        var req = realm.CreateObject();
        req.Prototype = requestProto;
        var url = args.Length > 0 ? args[0].ToStringJS() : "";
        var options = args.Length > 1 && args[1].Type == JSType.Object ? args[1].AsObject() : null;

        req.Set("url", url);
        req.Set("method", options?.Get("method").ToStringJS().ToUpperInvariant() ?? "GET");
        req.Set("bodyUsed", JSValue.False);
        req.Set("redirect", options?.Get("redirect").ToStringJS() ?? "follow");

        var headersInit = options != null ? options.Get("headers") : JSValue.Undefined;
        req.Set("headers", JSValue.FromObject(!headersInit.IsNullOrUndefined
            ? CreateHeaders(realm, headersProto, [headersInit])
            : CreateHeaders(realm, headersProto, [])));

        var bodyInit = options != null ? options.Get("body") : JSValue.Undefined;
        if (!bodyInit.IsNullOrUndefined)
        {
            req.SetInternalSlot(BodySlot, Encoding.UTF8.GetBytes(bodyInit.ToStringJS()));
            req.Set("body", bodyInit);
        }
        else
        {
            req.SetInternalSlot(BodySlot, Array.Empty<byte>());
            req.Set("body", JSValue.Null);
        }

        var signal = options != null ? options.Get("signal") : JSValue.Undefined;
        if (!signal.IsNullOrUndefined) req.Set("signal", signal);

        return req;
    }

    private static JSObject CreateRequestPrototype(Realm realm, JSObject headersProto)
    {
        var proto = new JSObject { Prototype = realm.ObjectPrototype };

        proto.DefineMethod("clone", (thisArg, _) =>
        {
            if (thisArg.Type != JSType.Object) return JSValue.Undefined;
            var obj = thisArg.AsObject();
            var clone = realm.CreateObject();
            clone.Prototype = proto;
            clone.Set("url", obj.Get("url")); clone.Set("method", obj.Get("method"));
            clone.Set("bodyUsed", JSValue.False); clone.Set("headers", obj.Get("headers")); clone.Set("body", obj.Get("body"));
            var body = obj.GetInternalSlot<byte[]>(BodySlot);
            if (body != null) clone.SetInternalSlot(BodySlot, (byte[])body.Clone());
            return JSValue.FromObject(clone);
        });

        proto.DefineMethod("text", (thisArg, _) =>
        {
            if (thisArg.Type != JSType.Object) return JSValue.FromObject(JSPromise.Resolved(JSValue.FromString("")));
            var obj = thisArg.AsObject();
            obj.Set("bodyUsed", JSValue.True);
            var body = obj.GetInternalSlot<byte[]>(BodySlot);
            return JSValue.FromObject(JSPromise.Resolved(body != null ? JSValue.FromString(Encoding.UTF8.GetString(body)) : JSValue.FromString("")));
        });

        proto.DefineMethod("json", (thisArg, _) =>
        {
            if (thisArg.Type == JSType.Object)
            {
                var obj = thisArg.AsObject();
                obj.Set("bodyUsed", JSValue.True);
                var body = obj.GetInternalSlot<byte[]>(BodySlot);
                if (body != null)
                {
                    try { return JSValue.FromObject(JSPromise.Resolved(ParseJson(Encoding.UTF8.GetString(body)))); }
                    catch { return JSValue.FromObject(JSPromise.Rejected(JSValue.FromString("SyntaxError: Unexpected token in JSON"))); }
                }
            }
            return JSValue.FromObject(JSPromise.Rejected(JSValue.FromString("No body")));
        });

        return proto;
    }

    // ===== Response =====

    private static JSObject CreateResponse(Realm realm, JSObject responseProto, JSObject headersProto, JSValue[] args)
    {
        var resp = realm.CreateObject();
        resp.Prototype = responseProto;
        var body = args.Length > 0 && !args[0].IsNullOrUndefined ? args[0].ToStringJS() : "";
        var init = args.Length > 1 && args[1].Type == JSType.Object ? args[1].AsObject() : null;

        resp.SetInternalSlot(BodySlot, Encoding.UTF8.GetBytes(body));
        var status = init != null ? (int)init.Get("status").ToNumber() : 200;
        if (status == 0) status = 200;
        var statusText = init != null ? init.Get("statusText") : JSValue.Undefined;

        resp.Set("status", (double)status);
        resp.Set("statusText", statusText.IsNullOrUndefined ? "" : statusText.ToStringJS());
        resp.Set("ok", JSValue.FromBool(status >= 200 && status < 300));
        resp.Set("url", ""); resp.Set("redirected", JSValue.False); resp.Set("type", "default"); resp.Set("bodyUsed", JSValue.False);

        var headersInit = init != null ? init.Get("headers") : JSValue.Undefined;
        resp.Set("headers", JSValue.FromObject(!headersInit.IsNullOrUndefined
            ? CreateHeaders(realm, headersProto, [headersInit])
            : CreateHeaders(realm, headersProto, [])));

        return resp;
    }

    private static JSObject CreateResponsePrototype(Realm realm, JSObject headersProto)
    {
        var proto = new JSObject { Prototype = realm.ObjectPrototype };

        proto.DefineMethod("text", (thisArg, _) =>
        {
            if (thisArg.Type == JSType.Object)
            {
                var obj = thisArg.AsObject();
                obj.Set("bodyUsed", JSValue.True);
                var body = obj.GetInternalSlot<byte[]>(BodySlot);
                if (body != null) return JSValue.FromObject(JSPromise.Resolved(JSValue.FromString(Encoding.UTF8.GetString(body))));
            }
            return JSValue.FromObject(JSPromise.Resolved(JSValue.FromString("")));
        });

        proto.DefineMethod("json", (thisArg, _) =>
        {
            if (thisArg.Type == JSType.Object)
            {
                var obj = thisArg.AsObject();
                obj.Set("bodyUsed", JSValue.True);
                var body = obj.GetInternalSlot<byte[]>(BodySlot);
                if (body != null)
                {
                    try { return JSValue.FromObject(JSPromise.Resolved(ParseJson(Encoding.UTF8.GetString(body)))); }
                    catch { return JSValue.FromObject(JSPromise.Rejected(JSValue.FromString("SyntaxError: Unexpected token in JSON"))); }
                }
            }
            return JSValue.FromObject(JSPromise.Rejected(JSValue.FromString("No body")));
        });

        proto.DefineMethod("arrayBuffer", (thisArg, _) =>
        {
            if (thisArg.Type == JSType.Object)
            {
                var obj = thisArg.AsObject();
                obj.Set("bodyUsed", JSValue.True);
                var body = obj.GetInternalSlot<byte[]>(BodySlot);
                if (body != null)
                {
                    var ab = realm.CreateArray();
                    foreach (var b in body) ab.Push(JSValue.FromDouble(b));
                    return JSValue.FromObject(JSPromise.Resolved(JSValue.FromObject(ab)));
                }
            }
            return JSValue.FromObject(JSPromise.Resolved(JSValue.Undefined));
        });

        proto.DefineMethod("clone", (thisArg, _) =>
        {
            if (thisArg.Type == JSType.Object)
            {
                var obj = thisArg.AsObject();
                var clone = realm.CreateObject();
                clone.Prototype = proto;
                clone.Set("status", obj.Get("status")); clone.Set("statusText", obj.Get("statusText"));
                clone.Set("ok", obj.Get("ok")); clone.Set("url", obj.Get("url"));
                clone.Set("redirected", obj.Get("redirected")); clone.Set("type", obj.Get("type"));
                clone.Set("bodyUsed", JSValue.False); clone.Set("headers", obj.Get("headers"));
                var body = obj.GetInternalSlot<byte[]>(BodySlot);
                if (body != null) clone.SetInternalSlot(BodySlot, (byte[])body.Clone());
                return JSValue.FromObject(clone);
            }
            return JSValue.Undefined;
        });

        return proto;
    }

    // ===== Helpers =====

    private static string Stringify(JSValue value)
    {
        if (value.IsNullOrUndefined) return "null";
        if (value.Type == JSType.String) return $"\"{EscapeJsonString(value.ToStringJS())}\"";
        if (value.Type is JSType.Number or JSType.Boolean) return value.ToStringJS();
        if (value.Type == JSType.Object && value.AsObject() is JSArray arr)
        {
            var items = new List<string>();
            for (int i = 0; i < arr.ArrayLength; i++) items.Add(Stringify(arr.GetIndex(i)));
            return "[" + string.Join(",", items) + "]";
        }
        if (value.Type == JSType.Object)
        {
            var obj = value.AsObject();
            var entries = new List<string>();
            foreach (var key in obj.OwnPropertyKeys())
            {
                var desc = obj.GetOwnPropertyDescriptor(key);
                if (desc is { Enumerable: true }) entries.Add($"\"{EscapeJsonString(key)}\":{Stringify(desc.Value ?? JSValue.Undefined)}");
            }
            return "{" + string.Join(",", entries) + "}";
        }
        return "null";
    }

    private static string EscapeJsonString(string s) =>
        s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\n", "\\n").Replace("\r", "\\r").Replace("\t", "\\t");

    private static JSValue ParseJson(string text)
    {
        using var doc = JsonDocument.Parse(text);
        return ConvertJsonElement(doc.RootElement);
    }

    private static JSValue ConvertJsonElement(JsonElement elem) => elem.ValueKind switch
    {
        JsonValueKind.Null => JSValue.Null,
        JsonValueKind.True => JSValue.True,
        JsonValueKind.False => JSValue.False,
        JsonValueKind.Number => JSValue.FromDouble(elem.GetDouble()),
        JsonValueKind.String => JSValue.FromString(elem.GetString() ?? ""),
        JsonValueKind.Array => ConvertArray(elem),
        JsonValueKind.Object => ConvertObject(elem),
        _ => JSValue.Undefined
    };

    private static JSValue ConvertArray(JsonElement elem)
    {
        var arr = Realm.Current.CreateArray();
        foreach (var item in elem.EnumerateArray()) arr.Push(ConvertJsonElement(item));
        return JSValue.FromObject(arr);
    }

    private static JSValue ConvertObject(JsonElement elem)
    {
        var obj = Realm.Current.CreateObject();
        foreach (var prop in elem.EnumerateObject()) obj.Set(prop.Name, ConvertJsonElement(prop.Value));
        return JSValue.FromObject(obj);
    }
}
