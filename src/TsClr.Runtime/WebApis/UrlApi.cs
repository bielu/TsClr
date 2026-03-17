using TsClr.Runtime;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

/// <summary>
/// URL and URLSearchParams Web APIs.
/// </summary>
public static class UrlApi
{
    private static readonly Dictionary<int, List<(string Key, string Value)>> _searchParams = new();

    public static void Install(Realm realm)
    {
        var urlProto = CreateUrlPrototype(realm);
        var uspProto = CreateUrlSearchParamsPrototype(realm);

        // URL constructor
        var urlCtor = new JSFunction(
            (_, args) => CreateUrl(realm, urlProto, uspProto, args),
            (args, _) => CreateUrl(realm, urlProto, uspProto, args),
            "URL", 1
        );
        urlCtor.Set(new JSString("prototype"), urlProto);
        realm.GlobalObject.Set(new JSString("URL"), urlCtor);

        // URLSearchParams constructor
        var uspCtor = new JSFunction(
            (_, args) => CreateUrlSearchParams(realm, uspProto, args),
            (args, _) => CreateUrlSearchParams(realm, uspProto, args),
            "URLSearchParams", 0
        );
        uspCtor.Set(new JSString("prototype"), uspProto);
        realm.GlobalObject.Set(new JSString("URLSearchParams"), uspCtor);
    }

    private static JSObject CreateUrl(Realm realm, JSObject urlProto, JSObject uspProto, JSValue[] args)
    {
        var urlStr = args.Length > 0 ? args[0].ToStringJS() : "";
        var baseStr = args.Length > 1 && !args[1].IsNullOrUndefined ? args[1].ToStringJS() : null;

        Uri uri;
        try
        {
            if (baseStr != null)
                uri = new Uri(new Uri(baseStr), urlStr);
            else
                uri = new Uri(urlStr);
        }
        catch
        {
            throw new JSTypeError($"Invalid URL: {urlStr}");
        }

        var obj = realm.CreateObject();
        obj.Prototype = urlProto;

        // Store the URI for later use
        SetUrlProperties(obj, uri);

        // Create searchParams
        var sp = CreateUrlSearchParams(realm, uspProto, uri.Query.Length > 1
            ? [new JSString(uri.Query.Substring(1))]
            : []);
        obj.Set(new JSString("searchParams"), sp);

        return obj;
    }

    private static void SetUrlProperties(JSObject obj, Uri uri)
    {
        obj.Set(new JSString("href"), new JSString(uri.ToString()));
        obj.Set(new JSString("protocol"), new JSString(uri.Scheme + ":"));
        obj.Set(new JSString("host"), new JSString(uri.IsDefaultPort ? uri.Host : $"{uri.Host}:{uri.Port}"));
        obj.Set(new JSString("hostname"), new JSString(uri.Host));
        obj.Set(new JSString("port"), new JSString(uri.IsDefaultPort ? "" : uri.Port.ToString()));
        obj.Set(new JSString("pathname"), new JSString(uri.AbsolutePath));
        obj.Set(new JSString("search"), new JSString(uri.Query));
        obj.Set(new JSString("hash"), new JSString(uri.Fragment));
        obj.Set(new JSString("origin"), new JSString($"{uri.Scheme}://{(uri.IsDefaultPort ? uri.Host : $"{uri.Host}:{uri.Port}")}"));
        obj.Set(new JSString("username"), new JSString(Uri.UnescapeDataString(uri.UserInfo.Split(':')[0])));
        obj.Set(new JSString("password"), new JSString(uri.UserInfo.Contains(':') ? Uri.UnescapeDataString(uri.UserInfo.Split(':')[1]) : ""));
    }

    private static JSObject CreateUrlPrototype(Realm realm)
    {
        var proto = new JSObject();
        proto.Prototype = realm.ObjectPrototype;

        proto.DefineMethod("toString", (thisArg, _) =>
        {
            if (thisArg is JSObject obj)
                return obj.Get(new JSString("href"));
            return new JSString("");
        });

        proto.DefineMethod("toJSON", (thisArg, _) =>
        {
            if (thisArg is JSObject obj)
                return obj.Get(new JSString("href"));
            return new JSString("");
        });

        return proto;
    }

    internal static JSObject CreateUrlSearchParams(Realm realm, JSObject proto, JSValue[] args)
    {
        var obj = realm.CreateObject();
        obj.Prototype = proto;
        var pairs = new List<(string Key, string Value)>();
        _searchParams[obj.GetHashCode()] = pairs;

        if (args.Length > 0 && !args[0].IsNullOrUndefined)
        {
            var init = args[0];
            if (init is JSString str)
            {
                ParseQueryString(str.Value, pairs);
            }
            else if (init is JSObject initObj)
            {
                foreach (var key in initObj.OwnPropertyKeys())
                {
                    var val = initObj.Get(new JSString(key)).ToStringJS();
                    pairs.Add((key, val));
                }
            }
        }

        return obj;
    }

    private static void ParseQueryString(string qs, List<(string Key, string Value)> pairs)
    {
        if (qs.StartsWith("?")) qs = qs.Substring(1);
        if (string.IsNullOrEmpty(qs)) return;

        foreach (var part in qs.Split('&'))
        {
            var eq = part.IndexOf('=');
            if (eq >= 0)
                pairs.Add((Uri.UnescapeDataString(part.Substring(0, eq)), Uri.UnescapeDataString(part.Substring(eq + 1))));
            else
                pairs.Add((Uri.UnescapeDataString(part), ""));
        }
    }

    private static JSObject CreateUrlSearchParamsPrototype(Realm realm)
    {
        var proto = new JSObject();
        proto.Prototype = realm.ObjectPrototype;

        proto.DefineMethod("append", (thisArg, args) =>
        {
            if (thisArg is JSObject obj && _searchParams.TryGetValue(obj.GetHashCode(), out var pairs))
            {
                var name = args.Length > 0 ? args[0].ToStringJS() : "";
                var value = args.Length > 1 ? args[1].ToStringJS() : "";
                pairs.Add((name, value));
            }
            return JSValue.Undefined;
        }, 2);

        proto.DefineMethod("delete", (thisArg, args) =>
        {
            if (thisArg is JSObject obj && _searchParams.TryGetValue(obj.GetHashCode(), out var pairs))
            {
                var name = args.Length > 0 ? args[0].ToStringJS() : "";
                pairs.RemoveAll(p => p.Key == name);
            }
            return JSValue.Undefined;
        }, 1);

        proto.DefineMethod("get", (thisArg, args) =>
        {
            if (thisArg is JSObject obj && _searchParams.TryGetValue(obj.GetHashCode(), out var pairs))
            {
                var name = args.Length > 0 ? args[0].ToStringJS() : "";
                var found = pairs.Find(p => p.Key == name);
                if (found.Key != null) return new JSString(found.Value);
            }
            return JSValue.Null;
        }, 1);

        proto.DefineMethod("getAll", (thisArg, args) =>
        {
            if (thisArg is JSObject obj && _searchParams.TryGetValue(obj.GetHashCode(), out var pairs))
            {
                var name = args.Length > 0 ? args[0].ToStringJS() : "";
                var arr = realm.CreateArray();
                foreach (var p in pairs.Where(p => p.Key == name))
                    arr.Push(new JSString(p.Value));
                return arr;
            }
            return realm.CreateArray();
        }, 1);

        proto.DefineMethod("has", (thisArg, args) =>
        {
            if (thisArg is JSObject obj && _searchParams.TryGetValue(obj.GetHashCode(), out var pairs))
            {
                var name = args.Length > 0 ? args[0].ToStringJS() : "";
                return JSValue.FromBool(pairs.Any(p => p.Key == name));
            }
            return JSValue.False;
        }, 1);

        proto.DefineMethod("set", (thisArg, args) =>
        {
            if (thisArg is JSObject obj && _searchParams.TryGetValue(obj.GetHashCode(), out var pairs))
            {
                var name = args.Length > 0 ? args[0].ToStringJS() : "";
                var value = args.Length > 1 ? args[1].ToStringJS() : "";
                var idx = pairs.FindIndex(p => p.Key == name);
                if (idx >= 0)
                {
                    // Remove all with this name, set at first position
                    pairs.RemoveAll(p => p.Key == name);
                    pairs.Insert(Math.Min(idx, pairs.Count), (name, value));
                }
                else
                {
                    pairs.Add((name, value));
                }
            }
            return JSValue.Undefined;
        }, 2);

        proto.DefineMethod("sort", (thisArg, _) =>
        {
            if (thisArg is JSObject obj && _searchParams.TryGetValue(obj.GetHashCode(), out var pairs))
            {
                pairs.Sort((a, b) => string.Compare(a.Key, b.Key, StringComparison.Ordinal));
            }
            return JSValue.Undefined;
        });

        proto.DefineMethod("toString", (thisArg, _) =>
        {
            if (thisArg is JSObject obj && _searchParams.TryGetValue(obj.GetHashCode(), out var pairs))
            {
                return new JSString(string.Join("&",
                    pairs.Select(p => $"{Uri.EscapeDataString(p.Key)}={Uri.EscapeDataString(p.Value)}")));
            }
            return new JSString("");
        });

        proto.DefineMethod("entries", (thisArg, _) =>
        {
            if (thisArg is JSObject obj && _searchParams.TryGetValue(obj.GetHashCode(), out var pairs))
            {
                var arr = realm.CreateArray();
                foreach (var p in pairs)
                {
                    var entry = realm.CreateArray();
                    entry.Push(new JSString(p.Key));
                    entry.Push(new JSString(p.Value));
                    arr.Push(entry);
                }
                return arr;
            }
            return realm.CreateArray();
        });

        proto.DefineMethod("keys", (thisArg, _) =>
        {
            if (thisArg is JSObject obj && _searchParams.TryGetValue(obj.GetHashCode(), out var pairs))
            {
                var arr = realm.CreateArray();
                foreach (var p in pairs) arr.Push(new JSString(p.Key));
                return arr;
            }
            return realm.CreateArray();
        });

        proto.DefineMethod("values", (thisArg, _) =>
        {
            if (thisArg is JSObject obj && _searchParams.TryGetValue(obj.GetHashCode(), out var pairs))
            {
                var arr = realm.CreateArray();
                foreach (var p in pairs) arr.Push(new JSString(p.Value));
                return arr;
            }
            return realm.CreateArray();
        });

        proto.DefineMethod("forEach", (thisArg, args) =>
        {
            if (thisArg is JSObject obj && _searchParams.TryGetValue(obj.GetHashCode(), out var pairs))
            {
                var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
                if (callback.IsCallable)
                {
                    foreach (var p in pairs.ToArray())
                        callback.Call(thisArg, [new JSString(p.Value), new JSString(p.Key), thisArg]);
                }
            }
            return JSValue.Undefined;
        }, 1);

        return proto;
    }
}
