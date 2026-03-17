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
        headersCtor.Set(new JSString("prototype"), headersProto);
        realm.GlobalObject.Set(new JSString("Headers"), headersCtor);

        // Request constructor
        var requestCtor = new JSFunction(
            (_, args) => CreateRequest(realm, requestProto, headersProto, args),
            (args, _) => CreateRequest(realm, requestProto, headersProto, args),
            "Request", 1
        );
        requestCtor.Set(new JSString("prototype"), requestProto);
        realm.GlobalObject.Set(new JSString("Request"), requestCtor);

        // Response constructor
        var responseCtor = new JSFunction(
            (_, args) => CreateResponse(realm, responseProto, headersProto, args),
            (args, _) => CreateResponse(realm, responseProto, headersProto, args),
            "Response", 0
        );
        responseCtor.Set(new JSString("prototype"), responseProto);

        // Response.json(data, init?)
        responseCtor.DefineMethod("json", (_, args) =>
        {
            var data = args.Length > 0 ? args[0] : JSValue.Undefined;
            var init = args.Length > 1 && args[1] is JSObject o ? o : null;
            var jsonStr = Stringify(data);
            var bodyBytes = Encoding.UTF8.GetBytes(jsonStr);
            var status = init != null ? (int)init.Get(new JSString("status")).ToNumber() : 200;
            if (status == 0) status = 200;

            var resp = realm.CreateObject();
            resp.Prototype = responseProto;
            resp.SetInternalSlot(BodySlot, bodyBytes);
            resp.Set(new JSString("status"), new JSNumber(status));
            resp.Set(new JSString("statusText"), new JSString(""));
            resp.Set(new JSString("ok"), JSValue.FromBool(status >= 200 && status < 300));
            resp.Set(new JSString("url"), new JSString(""));
            resp.Set(new JSString("redirected"), JSValue.False);
            resp.Set(new JSString("type"), new JSString("default"));
            resp.Set(new JSString("bodyUsed"), JSValue.False);

            var headers = CreateHeaders(realm, headersProto, []);
            SetHeader(headers, "content-type", "application/json");
            if (init != null)
            {
                var initHeaders = init.Get(new JSString("headers"));
                MergeHeaders(headers, initHeaders);
            }
            resp.Set(new JSString("headers"), headers);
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
            resp.Set(new JSString("status"), new JSNumber(status));
            resp.Set(new JSString("statusText"), new JSString(""));
            resp.Set(new JSString("ok"), JSValue.False);
            resp.Set(new JSString("url"), new JSString(""));
            resp.Set(new JSString("redirected"), JSValue.True);
            resp.Set(new JSString("type"), new JSString("default"));
            resp.Set(new JSString("bodyUsed"), JSValue.False);

            var headers = CreateHeaders(realm, headersProto, []);
            SetHeader(headers, "location", url);
            resp.Set(new JSString("headers"), headers);
            return resp;
        }, 1);

        realm.GlobalObject.Set(new JSString("Response"), responseCtor);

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
        if (urlArg is JSObject reqObj && reqObj.Get(new JSString("url")).Type == JSType.String
            && reqObj.Get(new JSString("method")).Type == JSType.String)
        {
            url = reqObj.Get(new JSString("url")).ToStringJS();
            method = reqObj.Get(new JSString("method")).ToStringJS();
            headersArg = reqObj.Get(new JSString("headers"));
            var reqBody = reqObj.Get(new JSString("body"));
            if (!reqBody.IsNullOrUndefined) bodyArg = reqBody;
            var sig = reqObj.Get(new JSString("signal"));
            if (!sig.IsNullOrUndefined) ct = AbortApi.GetToken(sig);
        }
        else
        {
            url = urlArg.ToStringJS();
        }

        if (options != null)
        {
            var m = options.Get(new JSString("method"));
            if (!m.IsNullOrUndefined) method = m.ToStringJS();
            var h = options.Get(new JSString("headers"));
            if (!h.IsNullOrUndefined) headersArg = h;
            var b = options.Get(new JSString("body"));
            if (!b.IsNullOrUndefined) bodyArg = b;
            var sig = options.Get(new JSString("signal"));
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
                        var val = hObj.Get(new JSString(key)).ToStringJS();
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
                    var ctVal = hObj2.Get(new JSString("Content-Type"));
                    if (!ctVal.IsNullOrUndefined) ct2 = ctVal.ToStringJS();
                    else
                    {
                        ctVal = hObj2.Get(new JSString("content-type"));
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
                    resp.Set(new JSString("status"), new JSNumber((int)response.StatusCode));
                    resp.Set(new JSString("statusText"), new JSString(response.ReasonPhrase ?? ""));
                    resp.Set(new JSString("ok"), JSValue.FromBool(response.IsSuccessStatusCode));
                    resp.Set(new JSString("url"), new JSString(url));
                    resp.Set(new JSString("redirected"), JSValue.False);
                    resp.Set(new JSString("type"), new JSString("basic"));
                    resp.Set(new JSString("bodyUsed"), JSValue.False);

                    var headers = CreateHeaders(realm, headersProto, []);
                    foreach (var h in response.Headers)
                        foreach (var v in h.Value)
                            AppendHeader(headers, h.Key.ToLowerInvariant(), v);
                    foreach (var h in response.Content.Headers)
                        foreach (var v in h.Value)
                            AppendHeader(headers, h.Key.ToLowerInvariant(), v);
                    resp.Set(new JSString("headers"), headers);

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
                    var val = init.Get(new JSString(key)).ToStringJS();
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
                    var val = obj.Get(new JSString(key)).ToStringJS();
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

        req.Set(new JSString("url"), new JSString(url));
        req.Set(new JSString("method"), new JSString(options?.Get(new JSString("method")).ToStringJS().ToUpperInvariant() ?? "GET"));
        req.Set(new JSString("bodyUsed"), JSValue.False);
        req.Set(new JSString("redirect"), new JSString(options?.Get(new JSString("redirect")).ToStringJS() ?? "follow"));

        // Headers
        var headersInit = options?.Get(new JSString("headers"));
        var headers = (headersInit != null && !headersInit.IsNullOrUndefined)
            ? CreateHeaders(realm, headersProto, [headersInit])
            : CreateHeaders(realm, headersProto, []);
        req.Set(new JSString("headers"), headers);

        // Body
        var bodyInit = options?.Get(new JSString("body"));
        if (bodyInit != null && !bodyInit.IsNullOrUndefined)
        {
            var bodyStr = bodyInit.ToStringJS();
            req.SetInternalSlot(BodySlot, Encoding.UTF8.GetBytes(bodyStr));
            req.Set(new JSString("body"), bodyInit);
        }
        else
        {
            req.SetInternalSlot(BodySlot, Array.Empty<byte>());
            req.Set(new JSString("body"), JSValue.Null);
        }

        // Signal
        var signal = options?.Get(new JSString("signal"));
        if (signal != null && !signal.IsNullOrUndefined)
            req.Set(new JSString("signal"), signal);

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
                clone.Set(new JSString("url"), obj.Get(new JSString("url")));
                clone.Set(new JSString("method"), obj.Get(new JSString("method")));
                clone.Set(new JSString("bodyUsed"), JSValue.False);
                clone.Set(new JSString("headers"), obj.Get(new JSString("headers")));
                clone.Set(new JSString("body"), obj.Get(new JSString("body")));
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
                obj.Set(new JSString("bodyUsed"), JSValue.True);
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
                obj.Set(new JSString("bodyUsed"), JSValue.True);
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

        var status = init != null ? (int)init.Get(new JSString("status")).ToNumber() : 200;
        if (status == 0) status = 200;
        var statusText = init?.Get(new JSString("statusText"));

        resp.Set(new JSString("status"), new JSNumber(status));
        resp.Set(new JSString("statusText"), new JSString(statusText?.IsNullOrUndefined != false ? "" : statusText.ToStringJS()));
        resp.Set(new JSString("ok"), JSValue.FromBool(status >= 200 && status < 300));
        resp.Set(new JSString("url"), new JSString(""));
        resp.Set(new JSString("redirected"), JSValue.False);
        resp.Set(new JSString("type"), new JSString("default"));
        resp.Set(new JSString("bodyUsed"), JSValue.False);

        var headersInit = init?.Get(new JSString("headers"));
        var headers = (headersInit != null && !headersInit.IsNullOrUndefined)
            ? CreateHeaders(realm, headersProto, [headersInit])
            : CreateHeaders(realm, headersProto, []);
        resp.Set(new JSString("headers"), headers);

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
                obj.Set(new JSString("bodyUsed"), JSValue.True);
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
                obj.Set(new JSString("bodyUsed"), JSValue.True);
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
                obj.Set(new JSString("bodyUsed"), JSValue.True);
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
                clone.Set(new JSString("status"), obj.Get(new JSString("status")));
                clone.Set(new JSString("statusText"), obj.Get(new JSString("statusText")));
                clone.Set(new JSString("ok"), obj.Get(new JSString("ok")));
                clone.Set(new JSString("url"), obj.Get(new JSString("url")));
                clone.Set(new JSString("redirected"), obj.Get(new JSString("redirected")));
                clone.Set(new JSString("type"), obj.Get(new JSString("type")));
                clone.Set(new JSString("bodyUsed"), JSValue.False);
                clone.Set(new JSString("headers"), obj.Get(new JSString("headers")));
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
                    obj.Set(new JSString(prop.Name), ConvertJsonElement(prop.Value));
                return obj;
            default: return JSValue.Undefined;
        }
    }
}
