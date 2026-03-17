using System.Text;
using System.Text.Json;
using TsClr.Runtime;
using TsClr.Runtime.Async;
using TsClr.Runtime.Builtins;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

/// <summary>
/// Fetch API: fetch(), Headers, Request, Response.
/// Backed by HttpClient.
/// </summary>
public static class FetchApi
{
    private const string HeadersSlot = "[[HeadersData]]";
    private const string BodySlot = "[[BodyData]]";

    public static void Install(Realm realm, HttpClient httpClient)
    {
        var headersProto = CreateHeadersPrototype(realm);
        var responseProto = CreateResponsePrototype(realm, headersProto);
        var requestProto = CreateRequestPrototype(realm, headersProto);

        // Headers constructor
        var headersCtor = new JSFunction(
            (_, args) => CreateHeaders(realm, headersProto, args),
            (args, _) => CreateHeaders(realm, headersProto, args),
            "Headers", 0
        );
        headersCtor.Set("prototype", headersProto);
        realm.GlobalObject.Set("Headers", headersCtor);

        // Request constructor
        var requestCtor = new JSFunction(
            (_, args) => CreateRequest(realm, requestProto, headersProto, args),
            (args, _) => CreateRequest(realm, requestProto, headersProto, args),
            "Request", 1
        );
        requestCtor.Set("prototype", requestProto);
        realm.GlobalObject.Set("Request", requestCtor);

        // Response constructor
        var responseCtor = new JSFunction(
            (_, args) => CreateResponse(realm, responseProto, headersProto, args),
            (args, _) => CreateResponse(realm, responseProto, headersProto, args),
            "Response", 0
        );
        responseCtor.Set("prototype", responseProto);

        // Response.json(data, init?)
        responseCtor.DefineMethod("json", (_, args) =>
        {
            var data = args.Length > 0 ? args[0] : JSValue.Undefined;
            var init = args.Length > 1 && args[1] is JSObject o ? o : null;
            var jsonStr = Stringify(data);
            var bodyBytes = Encoding.UTF8.GetBytes(jsonStr);
            var status = init != null ? (int)init.Get("status").ToNumber() : 200;
            if (status == 0) status = 200;

            var resp = realm.CreateObject();
            resp.Prototype = responseProto;
            resp.SetInternalSlot(BodySlot, bodyBytes);
            resp.Set("status", status);
            resp.Set("statusText", "");
            resp.Set("ok", JSValue.FromBool(status >= 200 && status < 300));
            resp.Set("url", "");
            resp.Set("redirected", JSValue.False);
            resp.Set("type", "default");
            resp.Set("bodyUsed", JSValue.False);

            var headers = CreateHeaders(realm, headersProto, []);
            SetHeader(headers, "content-type", "application/json");
            if (init != null)
            {
                var initHeaders = init.Get("headers");
                MergeHeaders(headers, initHeaders);
            }
            resp.Set("headers", headers);
            return resp;
        }, 1);

        // Response.redirect(url, status?)
        responseCtor.DefineMethod("redirect", (_, args) =>
        {
            var url = args.Length > 0 ? args[0].ToStringJS() : "";
            var status = args.Length > 1 ? (int)args[1].ToNumber() : 302;

            var resp = realm.CreateObject();
            resp.Prototype = responseProto;
            resp.SetInternalSlot(BodySlot, Array.Empty<byte>());
            resp.Set("status", status);
            resp.Set("statusText", "");
            resp.Set("ok", JSValue.False);
            resp.Set("url", "");
            resp.Set("redirected", JSValue.True);
            resp.Set("type", "default");
            resp.Set("bodyUsed", JSValue.False);

            var headers = CreateHeaders(realm, headersProto, []);
            SetHeader(headers, "location", url);
            resp.Set("headers", headers);
            return resp;
        }, 1);

        realm.GlobalObject.Set("Response", responseCtor);

        // fetch() global function
        realm.GlobalObject.DefineMethod("fetch", (_, args) =>
        {
            return FetchImpl(realm, httpClient, headersProto, responseProto, args);
        }, 1);
    }

    private static JSValue FetchImpl(Realm realm, HttpClient httpClient, JSObject headersProto, JSObject responseProto, JSValue[] args)
    {
        var promise = new JSPromise();
        promise.Prototype = realm.ObjectPrototype;

        var urlArg = args.Length > 0 ? args[0] : JSValue.Undefined;
        var options = args.Length > 1 && args[1] is JSObject o ? o : null;

        string url;
        string method = "GET";
        JSValue? bodyArg = null;
        JSValue? headersArg = null;
        CancellationToken ct = CancellationToken.None;

        // Handle Request object as first arg
        if (urlArg is JSObject reqObj && reqObj.Get("url").Type == JSType.String
            && reqObj.Get("method").Type == JSType.String)
        {
            url = reqObj.Get("url").ToStringJS();
            method = reqObj.Get("method").ToStringJS();
            headersArg = reqObj.Get("headers");
            var reqBody = reqObj.Get("body");
            if (!reqBody.IsNullOrUndefined) bodyArg = reqBody;
            var sig = reqObj.Get("signal");
            if (!sig.IsNullOrUndefined) ct = AbortApi.GetToken(sig);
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
            if (!sig.IsNullOrUndefined) ct = AbortApi.GetToken(sig);
        }

        var requestMessage = new HttpRequestMessage(new HttpMethod(method.ToUpperInvariant()), url);

        // Set headers
        if (headersArg != null && !headersArg.IsNullOrUndefined)
        {
            if (headersArg is JSObject hObj)
            {
                var hMap = hObj.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                if (hMap != null)
                {
                    foreach (var kvp in hMap)
                    {
                        foreach (var v in kvp.Value)
                            requestMessage.Headers.TryAddWithoutValidation(kvp.Key, v);
                    }
                }
                else
                {
                    foreach (var key in hObj.OwnPropertyKeys())
                    {
                        var val = hObj.Get(key).ToStringJS();
                        requestMessage.Headers.TryAddWithoutValidation(key, val);
                    }
                }
            }
        }

        // Set body
        if (bodyArg != null && !bodyArg.IsNullOrUndefined)
        {
            var bodyStr = bodyArg.ToStringJS();
            var content = new StringContent(bodyStr, Encoding.UTF8);

            // If content-type header was set, apply it
            if (headersArg is JSObject hObj2)
            {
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
                    try
                    {
                        content.Headers.Remove("Content-Type");
                        content.Headers.TryAddWithoutValidation("Content-Type", ct2);
                    }
                    catch { }
                }
            }
            requestMessage.Content = content;
        }

        // Capture the event loop from the calling thread before Task.Run
        var callerLoop = EventLoop.Current;

        // Fire async request
        Task.Run(async () =>
        {
            try
            {
                var response = await httpClient.SendAsync(requestMessage, ct);
                var responseBytes = await response.Content.ReadAsByteArrayAsync(ct);

                Action resolve = () =>
                {
                    var resp = realm.CreateObject();
                    resp.Prototype = responseProto;
                    resp.SetInternalSlot(BodySlot, responseBytes);
                    resp.Set("status", (int)response.StatusCode);
                    resp.Set("statusText", response.ReasonPhrase ?? "");
                    resp.Set("ok", JSValue.FromBool(response.IsSuccessStatusCode));
                    resp.Set("url", url);
                    resp.Set("redirected", JSValue.False);
                    resp.Set("type", "basic");
                    resp.Set("bodyUsed", JSValue.False);

                    var headers = CreateHeaders(realm, headersProto, []);
                    foreach (var h in response.Headers)
                        foreach (var v in h.Value)
                            AppendHeader(headers, h.Key.ToLowerInvariant(), v);
                    foreach (var h in response.Content.Headers)
                        foreach (var v in h.Value)
                            AppendHeader(headers, h.Key.ToLowerInvariant(), v);
                    resp.Set("headers", headers);

                    promise.Resolve(resp);
                };

                if (callerLoop != null) callerLoop.EnqueueMicrotask(resolve);
                else resolve();
            }
            catch (Exception ex)
            {
                Action reject = () =>
                {
                    promise.Reject(new JSString(ex.Message));
                };
                if (callerLoop != null) callerLoop.EnqueueMicrotask(reject);
                else reject();
            }
        });

        return promise;
    }

    // ===== Headers =====

    internal static JSObject CreateHeaders(Realm realm, JSObject proto, JSValue[] args)
    {
        var obj = realm.CreateObject();
        obj.Prototype = proto;
        var map = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
        obj.SetInternalSlot(HeadersSlot, map);

        if (args.Length > 0 && args[0] is JSObject init)
        {
            var srcMap = init.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
            if (srcMap != null)
            {
                foreach (var kvp in srcMap)
                    map[kvp.Key] = new List<string>(kvp.Value);
            }
            else
            {
                foreach (var key in init.OwnPropertyKeys())
                {
                    var val = init.Get(key).ToStringJS();
                    map[key.ToLowerInvariant()] = new List<string> { val };
                }
            }
        }

        return obj;
    }

    private static void SetHeader(JSObject headers, string name, string value)
    {
        var map = headers.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
        if (map != null)
            map[name.ToLowerInvariant()] = new List<string> { value };
    }

    private static void AppendHeader(JSObject headers, string name, string value)
    {
        var map = headers.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
        if (map != null)
        {
            var key = name.ToLowerInvariant();
            if (!map.TryGetValue(key, out var list))
            {
                list = new List<string>();
                map[key] = list;
            }
            list.Add(value);
        }
    }

    private static void MergeHeaders(JSObject target, JSValue source)
    {
        if (source.IsNullOrUndefined) return;
        if (source is JSObject obj)
        {
            var srcMap = obj.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
            if (srcMap != null)
            {
                var tgtMap = target.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                if (tgtMap != null)
                {
                    foreach (var kvp in srcMap)
                        tgtMap[kvp.Key] = new List<string>(kvp.Value);
                }
            }
            else
            {
                foreach (var key in obj.OwnPropertyKeys())
                {
                    var val = obj.Get(key).ToStringJS();
                    SetHeader(target, key, val);
                }
            }
        }
    }

    private static JSObject CreateHeadersPrototype(Realm realm)
    {
        var proto = new JSObject();
        proto.Prototype = realm.ObjectPrototype;

        proto.DefineMethod("get", (thisArg, args) =>
        {
            if (thisArg is JSObject obj)
            {
                var map = obj.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                if (map != null)
                {
                    var name = args.Length > 0 ? args[0].ToStringJS().ToLowerInvariant() : "";
                    if (map.TryGetValue(name, out var vals))
                        return new JSString(string.Join(", ", vals));
                }
            }
            return JSValue.Null;
        }, 1);

        proto.DefineMethod("set", (thisArg, args) =>
        {
            if (thisArg is JSObject obj)
            {
                var map = obj.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                if (map != null)
                {
                    var name = args.Length > 0 ? args[0].ToStringJS().ToLowerInvariant() : "";
                    var value = args.Length > 1 ? args[1].ToStringJS() : "";
                    map[name] = new List<string> { value };
                }
            }
            return JSValue.Undefined;
        }, 2);

        proto.DefineMethod("has", (thisArg, args) =>
        {
            if (thisArg is JSObject obj)
            {
                var map = obj.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                if (map != null)
                {
                    var name = args.Length > 0 ? args[0].ToStringJS().ToLowerInvariant() : "";
                    return JSValue.FromBool(map.ContainsKey(name));
                }
            }
            return JSValue.False;
        }, 1);

        proto.DefineMethod("delete", (thisArg, args) =>
        {
            if (thisArg is JSObject obj)
            {
                var map = obj.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                if (map != null)
                {
                    var name = args.Length > 0 ? args[0].ToStringJS().ToLowerInvariant() : "";
                    map.Remove(name);
                }
            }
            return JSValue.Undefined;
        }, 1);

        proto.DefineMethod("append", (thisArg, args) =>
        {
            if (thisArg is JSObject obj)
            {
                var map = obj.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                if (map != null)
                {
                    var name = args.Length > 0 ? args[0].ToStringJS().ToLowerInvariant() : "";
                    var value = args.Length > 1 ? args[1].ToStringJS() : "";
                    if (!map.TryGetValue(name, out var list))
                    {
                        list = new List<string>();
                        map[name] = list;
                    }
                    list.Add(value);
                }
            }
            return JSValue.Undefined;
        }, 2);

        proto.DefineMethod("entries", (thisArg, _) =>
        {
            if (thisArg is JSObject obj)
            {
                var map = obj.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                if (map != null)
                {
                    var arr = realm.CreateArray();
                    foreach (var kvp in map.OrderBy(k => k.Key))
                    {
                        var entry = realm.CreateArray();
                        entry.Push(new JSString(kvp.Key));
                        entry.Push(new JSString(string.Join(", ", kvp.Value)));
                        arr.Push(entry);
                    }
                    return arr;
                }
            }
            return realm.CreateArray();
        });

        proto.DefineMethod("keys", (thisArg, _) =>
        {
            if (thisArg is JSObject obj)
            {
                var map = obj.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                if (map != null)
                {
                    var arr = realm.CreateArray();
                    foreach (var key in map.Keys.OrderBy(k => k))
                        arr.Push(new JSString(key));
                    return arr;
                }
            }
            return realm.CreateArray();
        });

        proto.DefineMethod("values", (thisArg, _) =>
        {
            if (thisArg is JSObject obj)
            {
                var map = obj.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                if (map != null)
                {
                    var arr = realm.CreateArray();
                    foreach (var kvp in map.OrderBy(k => k.Key))
                        arr.Push(new JSString(string.Join(", ", kvp.Value)));
                    return arr;
                }
            }
            return realm.CreateArray();
        });

        proto.DefineMethod("forEach", (thisArg, args) =>
        {
            if (thisArg is JSObject obj)
            {
                var map = obj.GetInternalSlot<Dictionary<string, List<string>>>(HeadersSlot);
                if (map != null)
                {
                    var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
                    if (callback.IsCallable)
                    {
                        foreach (var kvp in map.OrderBy(k => k.Key))
                            callback.Call(thisArg, [new JSString(string.Join(", ", kvp.Value)), new JSString(kvp.Key), thisArg]);
                    }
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
        var options = args.Length > 1 && args[1] is JSObject o ? o : null;

        req.Set("url", url);
        req.Set("method", options?.Get("method").ToStringJS().ToUpperInvariant() ?? "GET");
        req.Set("bodyUsed", JSValue.False);
        req.Set("redirect", options?.Get("redirect").ToStringJS() ?? "follow");

        // Headers
        var headersInit = options?.Get("headers");
        var headers = (headersInit != null && !headersInit.IsNullOrUndefined)
            ? CreateHeaders(realm, headersProto, [headersInit])
            : CreateHeaders(realm, headersProto, []);
        req.Set("headers", headers);

        // Body
        var bodyInit = options?.Get("body");
        if (bodyInit != null && !bodyInit.IsNullOrUndefined)
        {
            var bodyStr = bodyInit.ToStringJS();
            req.SetInternalSlot(BodySlot, Encoding.UTF8.GetBytes(bodyStr));
            req.Set("body", bodyInit);
        }
        else
        {
            req.SetInternalSlot(BodySlot, Array.Empty<byte>());
            req.Set("body", JSValue.Null);
        }

        // Signal
        var signal = options?.Get("signal");
        if (signal != null && !signal.IsNullOrUndefined)
            req.Set("signal", signal);

        return req;
    }

    private static JSObject CreateRequestPrototype(Realm realm, JSObject headersProto)
    {
        var proto = new JSObject();
        proto.Prototype = realm.ObjectPrototype;

        proto.DefineMethod("clone", (thisArg, _) =>
        {
            if (thisArg is JSObject obj)
            {
                var clone = realm.CreateObject();
                clone.Prototype = proto;
                clone.Set("url", obj.Get("url"));
                clone.Set("method", obj.Get("method"));
                clone.Set("bodyUsed", JSValue.False);
                clone.Set("headers", obj.Get("headers"));
                clone.Set("body", obj.Get("body"));
                var body = obj.GetInternalSlot<byte[]>(BodySlot);
                if (body != null)
                    clone.SetInternalSlot(BodySlot, (byte[])body.Clone());
                return clone;
            }
            return JSValue.Undefined;
        });

        proto.DefineMethod("text", (thisArg, _) =>
        {
            if (thisArg is JSObject obj)
            {
                obj.Set("bodyUsed", JSValue.True);
                var body = obj.GetInternalSlot<byte[]>(BodySlot);
                if (body != null)
                    return JSPromise.Resolved(new JSString(Encoding.UTF8.GetString(body)));
            }
            return JSPromise.Resolved(new JSString(""));
        });

        proto.DefineMethod("json", (thisArg, _) =>
        {
            if (thisArg is JSObject obj)
            {
                obj.Set("bodyUsed", JSValue.True);
                var body = obj.GetInternalSlot<byte[]>(BodySlot);
                if (body != null)
                {
                    var text = Encoding.UTF8.GetString(body);
                    try
                    {
                        var parsed = ParseJson(text);
                        return JSPromise.Resolved(parsed);
                    }
                    catch
                    {
                        return JSPromise.Rejected(new JSString("SyntaxError: Unexpected token in JSON"));
                    }
                }
            }
            return JSPromise.Rejected(new JSString("No body"));
        });

        return proto;
    }

    // ===== Response =====

    private static JSObject CreateResponse(Realm realm, JSObject responseProto, JSObject headersProto, JSValue[] args)
    {
        var resp = realm.CreateObject();
        resp.Prototype = responseProto;

        var body = args.Length > 0 && !args[0].IsNullOrUndefined ? args[0].ToStringJS() : "";
        var init = args.Length > 1 && args[1] is JSObject o ? o : null;

        resp.SetInternalSlot(BodySlot, Encoding.UTF8.GetBytes(body));

        var status = init != null ? (int)init.Get("status").ToNumber() : 200;
        if (status == 0) status = 200;
        var statusText = init?.Get("statusText");

        resp.Set("status", status);
        resp.Set("statusText", statusText?.IsNullOrUndefined != false ? "" : statusText.ToStringJS());
        resp.Set("ok", JSValue.FromBool(status >= 200 && status < 300));
        resp.Set("url", "");
        resp.Set("redirected", JSValue.False);
        resp.Set("type", "default");
        resp.Set("bodyUsed", JSValue.False);

        var headersInit = init?.Get("headers");
        var headers = (headersInit != null && !headersInit.IsNullOrUndefined)
            ? CreateHeaders(realm, headersProto, [headersInit])
            : CreateHeaders(realm, headersProto, []);
        resp.Set("headers", headers);

        return resp;
    }

    private static JSObject CreateResponsePrototype(Realm realm, JSObject headersProto)
    {
        var proto = new JSObject();
        proto.Prototype = realm.ObjectPrototype;

        proto.DefineMethod("text", (thisArg, _) =>
        {
            if (thisArg is JSObject obj)
            {
                obj.Set("bodyUsed", JSValue.True);
                var body = obj.GetInternalSlot<byte[]>(BodySlot);
                if (body != null)
                    return JSPromise.Resolved(new JSString(Encoding.UTF8.GetString(body)));
            }
            return JSPromise.Resolved(new JSString(""));
        });

        proto.DefineMethod("json", (thisArg, _) =>
        {
            if (thisArg is JSObject obj)
            {
                obj.Set("bodyUsed", JSValue.True);
                var body = obj.GetInternalSlot<byte[]>(BodySlot);
                if (body != null)
                {
                    var text = Encoding.UTF8.GetString(body);
                    try
                    {
                        var parsed = ParseJson(text);
                        return JSPromise.Resolved(parsed);
                    }
                    catch
                    {
                        return JSPromise.Rejected(new JSString("SyntaxError: Unexpected token in JSON"));
                    }
                }
            }
            return JSPromise.Rejected(new JSString("No body"));
        });

        proto.DefineMethod("arrayBuffer", (thisArg, _) =>
        {
            if (thisArg is JSObject obj)
            {
                obj.Set("bodyUsed", JSValue.True);
                var body = obj.GetInternalSlot<byte[]>(BodySlot);
                if (body != null)
                {
                    var ab = realm.CreateArray();
                    foreach (var b in body) ab.Push(new JSNumber(b));
                    return JSPromise.Resolved(ab);
                }
            }
            return JSPromise.Resolved(JSValue.Undefined);
        });

        proto.DefineMethod("clone", (thisArg, _) =>
        {
            if (thisArg is JSObject obj)
            {
                var clone = realm.CreateObject();
                clone.Prototype = proto;
                clone.Set("status", obj.Get("status"));
                clone.Set("statusText", obj.Get("statusText"));
                clone.Set("ok", obj.Get("ok"));
                clone.Set("url", obj.Get("url"));
                clone.Set("redirected", obj.Get("redirected"));
                clone.Set("type", obj.Get("type"));
                clone.Set("bodyUsed", JSValue.False);
                clone.Set("headers", obj.Get("headers"));
                var body = obj.GetInternalSlot<byte[]>(BodySlot);
                if (body != null)
                    clone.SetInternalSlot(BodySlot, (byte[])body.Clone());
                return clone;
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
        if (value.Type == JSType.Number || value.Type == JSType.Boolean) return value.ToStringJS();
        if (value is JSArray arr)
        {
            var items = new List<string>();
            for (int i = 0; i < arr.ArrayLength; i++)
                items.Add(Stringify(arr.GetIndex(i)));
            return "[" + string.Join(",", items) + "]";
        }
        if (value is JSObject obj)
        {
            var entries = new List<string>();
            foreach (var key in obj.OwnPropertyKeys())
            {
                var desc = obj.GetOwnPropertyDescriptor(key);
                if (desc != null && desc.Enumerable)
                    entries.Add($"\"{EscapeJsonString(key)}\":{Stringify(desc.Value ?? JSValue.Undefined)}");
            }
            return "{" + string.Join(",", entries) + "}";
        }
        return "null";
    }

    private static string EscapeJsonString(string s)
    {
        return s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\n", "\\n").Replace("\r", "\\r").Replace("\t", "\\t");
    }

    private static JSValue ParseJson(string text)
    {
        using var doc = JsonDocument.Parse(text);
        return ConvertJsonElement(doc.RootElement);
    }

    private static JSValue ConvertJsonElement(JsonElement elem)
    {
        switch (elem.ValueKind)
        {
            case JsonValueKind.Null: return JSValue.Null;
            case JsonValueKind.True: return JSValue.True;
            case JsonValueKind.False: return JSValue.False;
            case JsonValueKind.Number: return new JSNumber(elem.GetDouble());
            case JsonValueKind.String: return new JSString(elem.GetString() ?? "");
            case JsonValueKind.Array:
                var arr = Realm.Current.CreateArray();
                foreach (var item in elem.EnumerateArray())
                    arr.Push(ConvertJsonElement(item));
                return arr;
            case JsonValueKind.Object:
                var obj = Realm.Current.CreateObject();
                foreach (var prop in elem.EnumerateObject())
                    obj.Set(prop.Name, ConvertJsonElement(prop.Value));
                return obj;
            default: return JSValue.Undefined;
        }
    }
}
