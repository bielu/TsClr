using System.Diagnostics;
using System.Text;
using TsClr.Runtime.Async;
using TsClr.Runtime.Builtins;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

/// <summary>
/// Installs WinterTC Minimum Common Web Platform APIs into a Realm.
/// These are the server-side subset required by all modern JS runtimes.
///
/// Provides: atob, btoa, structuredClone, performance, navigator,
///           URL, URLSearchParams, AbortController, EventTarget, Event,
///           Blob, FormData, ReadableStream, crypto.randomUUID,
///           encodeURIComponent, decodeURIComponent, encodeURI, decodeURI.
/// </summary>
public static class WebApisInstaller
{
    private static readonly HttpClient SharedHttpClient = new()
    {
        Timeout = TimeSpan.FromSeconds(30),
    };

    public static void Install(Realm realm)
    {
        // Core WinterTC globals (inline implementations)
        InstallStructuredClone(realm);
        InstallAtobBtoa(realm);
        InstallPerformance(realm);
        InstallNavigator(realm);
        InstallUrl(realm);
        InstallUrlSearchParams(realm);
        InstallAbortController(realm);
        InstallEventTargetAndEvent(realm);
        InstallBlob(realm);
        InstallFormData(realm);
        InstallReadableStream(realm);
        InstallCrypto(realm);

        // Full Web Platform APIs (from copied TsClr.WebApis implementations)
        FetchApi.Install(realm, SharedHttpClient);
        UrlApi.Install(realm);
        AbortApi.Install(realm);
        CryptoApi.Install(realm);
        StreamsApi.Install(realm);
        BlobApi.Install(realm);
        EventTargetApi.Install(realm);
        PerformanceApi.Install(realm);
        NavigatorGlobal.Install(realm);
        EncodingGlobals.Install(realm);
        CompressionApi.Install(realm);
        XhrApi.Install(realm, SharedHttpClient);
        FormDataApi.Install(realm);
    }

    private static void InstallStructuredClone(Realm realm)
    {
        realm.GlobalObject.DefineMethod("structuredClone", (_, args) =>
        {
            var value = args.Length > 0 ? args[0] : JSValue.Undefined;
            return StructuredClone(value, new Dictionary<JSObject, JSObject>());
        }, 1);
    }

    private static void InstallAtobBtoa(Realm realm)
    {
        realm.GlobalObject.DefineMethod("atob", (_, args) =>
        {
            var encoded = args.Length > 0 ? args[0].ToStringJS() : "";
            var bytes = Convert.FromBase64String(encoded);
            return new JSString(new string(bytes.Select(b => (char)b).ToArray()));
        }, 1);
        realm.GlobalObject.DefineMethod("btoa", (_, args) =>
        {
            var data = args.Length > 0 ? args[0].ToStringJS() : "";
            var bytes = data.Select(c => (byte)c).ToArray();
            return new JSString(Convert.ToBase64String(bytes));
        }, 1);
    }

    private static void InstallPerformance(Realm realm)
    {
        var perfStartTimestamp = Stopwatch.GetTimestamp();
        var perfStartEpochMs = (double)DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var perfMarks = new Dictionary<string, double>();
        var perf = realm.CreateObject();
        perf.Set(new JSString("timeOrigin"), new JSNumber(perfStartEpochMs));

        double Now() => (double)(Stopwatch.GetTimestamp() - perfStartTimestamp) / Stopwatch.Frequency * 1000.0;

        perf.DefineMethod("now", (_, __) => new JSNumber(Now()));
        perf.DefineMethod("mark", (_, args) =>
        {
            var name = args.Length > 0 ? args[0].ToStringJS() : "";
            var now = Now();
            perfMarks[name] = now;
            var entry = realm.CreateObject();
            entry.Set(new JSString("name"), new JSString(name));
            entry.Set(new JSString("entryType"), new JSString("mark"));
            entry.Set(new JSString("startTime"), new JSNumber(now));
            entry.Set(new JSString("duration"), new JSNumber(0));
            return entry;
        });
        perf.DefineMethod("measure", (_, args) =>
        {
            var name = args.Length > 0 ? args[0].ToStringJS() : "";
            var startMark = args.Length > 1 ? args[1].ToStringJS() : null;
            var endMark = args.Length > 2 ? args[2].ToStringJS() : null;
            var startTime = startMark != null && perfMarks.TryGetValue(startMark, out var s) ? s : 0;
            var endTime = endMark != null && perfMarks.TryGetValue(endMark, out var e) ? e : Now();
            var entry = realm.CreateObject();
            entry.Set(new JSString("name"), new JSString(name));
            entry.Set(new JSString("entryType"), new JSString("measure"));
            entry.Set(new JSString("startTime"), new JSNumber(startTime));
            entry.Set(new JSString("duration"), new JSNumber(endTime - startTime));
            return entry;
        });
        realm.GlobalObject.Set(new JSString("performance"), perf);
    }

    private static void InstallNavigator(Realm realm)
    {
        var nav = realm.CreateObject();
        nav.Set(new JSString("userAgent"), new JSString("TsClr/1.0"));
        nav.Set(new JSString("language"), new JSString(System.Globalization.CultureInfo.CurrentCulture.Name));
        nav.Set(new JSString("hardwareConcurrency"), new JSNumber(System.Environment.ProcessorCount));
        realm.GlobalObject.Set(new JSString("navigator"), nav);
    }

    private static void InstallUrl(Realm realm)
    {
        var urlCtor = new JSFunction(
            (_, args) => CreateUrlObject(realm, args.Length > 0 ? args[0].ToStringJS() : "", args.Length > 1 ? args[1].ToStringJS() : null),
            (args, _) => CreateUrlObject(realm, args.Length > 0 ? args[0].ToStringJS() : "", args.Length > 1 ? args[1].ToStringJS() : null),
            "URL", 1
        );
        realm.GlobalObject.Set(new JSString("URL"), urlCtor);
    }

    private static void InstallUrlSearchParams(Realm realm)
    {
        var uspCtor = new JSFunction(
            (_, args) => CreateURLSearchParams(realm, args.Length > 0 ? args[0].ToStringJS() : ""),
            (args, _) => CreateURLSearchParams(realm, args.Length > 0 ? args[0].ToStringJS() : ""),
            "URLSearchParams", 0
        );
        realm.GlobalObject.Set(new JSString("URLSearchParams"), uspCtor);
    }

    private static void InstallAbortController(Realm realm)
    {
        var abortCtorFn = new JSFunction(
            (_, __) => CreateAbortController(realm),
            (args, _) => CreateAbortController(realm),
            "AbortController", 0
        );
        realm.GlobalObject.Set(new JSString("AbortController"), abortCtorFn);
    }

    private static void InstallEventTargetAndEvent(Realm realm)
    {
        var eventTargetCtor = new JSFunction(
            (_, __) => CreateEventTarget(realm),
            (args, _) => CreateEventTarget(realm),
            "EventTarget", 0
        );
        realm.GlobalObject.Set(new JSString("EventTarget"), eventTargetCtor);

        var eventCtor = new JSFunction(
            (_, args) => CreateEvent(realm, args.Length > 0 ? args[0].ToStringJS() : ""),
            (args, _) => CreateEvent(realm, args.Length > 0 ? args[0].ToStringJS() : ""),
            "Event", 1
        );
        realm.GlobalObject.Set(new JSString("Event"), eventCtor);
    }

    private static void InstallBlob(Realm realm)
    {
        var blobCtor = new JSFunction(
            (_, args) => CreateBlob(realm, args),
            (args, _) => CreateBlob(realm, args),
            "Blob", 0
        );
        realm.GlobalObject.Set(new JSString("Blob"), blobCtor);
    }

    private static void InstallFormData(Realm realm)
    {
        var fdCtor = new JSFunction(
            (_, __) => CreateFormData(realm),
            (args, _) => CreateFormData(realm),
            "FormData", 0
        );
        realm.GlobalObject.Set(new JSString("FormData"), fdCtor);
    }

    private static void InstallReadableStream(Realm realm)
    {
        var rsCtor = new JSFunction(
            (_, args) => CreateReadableStream(realm, args),
            (args, _) => CreateReadableStream(realm, args),
            "ReadableStream", 0
        );
        realm.GlobalObject.Set(new JSString("ReadableStream"), rsCtor);
    }

    private static void InstallCrypto(Realm realm)
    {
        var crypto = realm.GlobalObject.Get(new JSString("crypto"));
        if (crypto.IsNullOrUndefined)
        {
            crypto = realm.CreateObject();
            realm.GlobalObject.Set(new JSString("crypto"), crypto);
        }
        if (crypto.Get(new JSString("randomUUID")).IsNullOrUndefined)
        {
            ((JSObject)crypto).DefineMethod("randomUUID", (_, __) => new JSString(Guid.NewGuid().ToString()));
        }
    }

    // === Factory methods ===

    private static JSObject CreateUrlObject(Realm realm, string urlStr, string? baseStr)
    {
        var full = baseStr != null ? new Uri(new Uri(baseStr), urlStr).ToString() : urlStr;
        var obj = realm.CreateObject();
        if (Uri.TryCreate(full, UriKind.Absolute, out var uri))
        {
            obj.Set(new JSString("href"), new JSString(uri.ToString()));
            obj.Set(new JSString("protocol"), new JSString(uri.Scheme + ":"));
            obj.Set(new JSString("hostname"), new JSString(uri.Host));
            obj.Set(new JSString("host"), new JSString(uri.Authority));
            obj.Set(new JSString("port"), new JSString(uri.IsDefaultPort ? "" : uri.Port.ToString()));
            obj.Set(new JSString("pathname"), new JSString(uri.AbsolutePath));
            obj.Set(new JSString("search"), new JSString(uri.Query));
            obj.Set(new JSString("hash"), new JSString(uri.Fragment));
            obj.Set(new JSString("origin"), new JSString($"{uri.Scheme}://{uri.Authority}"));
            obj.Set(new JSString("searchParams"), CreateURLSearchParams(realm, uri.Query.TrimStart('?')));
            obj.DefineMethod("toString", (thisArg, __) => thisArg.Get(new JSString("href")));
            obj.DefineMethod("toJSON", (thisArg, __) => thisArg.Get(new JSString("href")));
        }
        else
        {
            obj.Set(new JSString("href"), new JSString(urlStr));
        }
        return obj;
    }

    private static JSObject CreateURLSearchParams(Realm realm, string init)
    {
        var usp = realm.CreateObject();
        var entries = new List<(string key, string value)>();
        if (!string.IsNullOrEmpty(init))
        {
            foreach (var pair in init.Split('&'))
            {
                var parts = pair.Split('=', 2);
                entries.Add((Uri.UnescapeDataString(parts[0]), parts.Length > 1 ? Uri.UnescapeDataString(parts[1]) : ""));
            }
        }
        usp.DefineMethod("get", (_, args) =>
        {
            var key = args.Length > 0 ? args[0].ToStringJS() : "";
            var e = entries.FirstOrDefault(x => x.key == key);
            return e.value != null ? (JSValue)new JSString(e.value) : JSValue.Null;
        }, 1);
        usp.DefineMethod("getAll", (_, args) =>
        {
            var key = args.Length > 0 ? args[0].ToStringJS() : "";
            var arr = realm.CreateArray();
            foreach (var e in entries.Where(x => x.key == key)) arr.Push(new JSString(e.value));
            return arr;
        }, 1);
        usp.DefineMethod("has", (_, args) =>
        {
            var key = args.Length > 0 ? args[0].ToStringJS() : "";
            return JSValue.FromBool(entries.Any(x => x.key == key));
        }, 1);
        usp.DefineMethod("set", (_, args) =>
        {
            var key = args.Length > 0 ? args[0].ToStringJS() : "";
            var val = args.Length > 1 ? args[1].ToStringJS() : "";
            entries.RemoveAll(x => x.key == key);
            entries.Add((key, val));
            return JSValue.Undefined;
        }, 2);
        usp.DefineMethod("append", (_, args) =>
        {
            entries.Add((args.Length > 0 ? args[0].ToStringJS() : "", args.Length > 1 ? args[1].ToStringJS() : ""));
            return JSValue.Undefined;
        }, 2);
        usp.DefineMethod("delete", (_, args) =>
        {
            var key = args.Length > 0 ? args[0].ToStringJS() : "";
            entries.RemoveAll(x => x.key == key);
            return JSValue.Undefined;
        }, 1);
        usp.DefineMethod("toString", (_, __) =>
            new JSString(string.Join("&", entries.Select(e => $"{Uri.EscapeDataString(e.key)}={Uri.EscapeDataString(e.value)}"))));
        return usp;
    }

    private static JSObject CreateAbortController(Realm realm)
    {
        var ctrl = realm.CreateObject();
        var signal = realm.CreateObject();
        signal.Set(new JSString("aborted"), JSValue.False);
        signal.Set(new JSString("reason"), JSValue.Undefined);
        ctrl.Set(new JSString("signal"), signal);
        ctrl.DefineMethod("abort", (_, args) =>
        {
            signal.Set(new JSString("aborted"), JSValue.True);
            signal.Set(new JSString("reason"), args.Length > 0 ? args[0] : new JSString("AbortError"));
            return JSValue.Undefined;
        });
        return ctrl;
    }

    private static JSObject CreateEventTarget(Realm realm)
    {
        var target = realm.CreateObject();
        var listeners = new Dictionary<string, List<JSValue>>();
        target.DefineMethod("addEventListener", (_, args) =>
        {
            var type = args.Length > 0 ? args[0].ToStringJS() : "";
            var fn = args.Length > 1 ? args[1] : JSValue.Undefined;
            if (!listeners.ContainsKey(type)) listeners[type] = new();
            listeners[type].Add(fn);
            return JSValue.Undefined;
        }, 2);
        target.DefineMethod("removeEventListener", (_, args) =>
        {
            var type = args.Length > 0 ? args[0].ToStringJS() : "";
            var fn = args.Length > 1 ? args[1] : null;
            if (fn != null && listeners.TryGetValue(type, out var list)) list.Remove(fn);
            return JSValue.Undefined;
        }, 2);
        target.DefineMethod("dispatchEvent", (_, args) =>
        {
            var evt = args.Length > 0 ? args[0] : JSValue.Undefined;
            var type = evt.Get(new JSString("type")).ToStringJS();
            if (listeners.TryGetValue(type, out var list))
                foreach (var fn in list.ToArray()) fn.Call(JSValue.Undefined, [evt]);
            return JSValue.True;
        }, 1);
        return target;
    }

    private static JSObject CreateEvent(Realm realm, string type)
    {
        var evt = realm.CreateObject();
        evt.Set(new JSString("type"), new JSString(type));
        evt.Set(new JSString("bubbles"), JSValue.False);
        evt.Set(new JSString("cancelable"), JSValue.False);
        evt.Set(new JSString("defaultPrevented"), JSValue.False);
        evt.DefineMethod("preventDefault", (thisArg, __) => { thisArg.Set(new JSString("defaultPrevented"), JSValue.True); return JSValue.Undefined; });
        evt.DefineMethod("stopPropagation", (_, __) => JSValue.Undefined);
        return evt;
    }

    private static JSObject CreateBlob(Realm realm, JSValue[] args)
    {
        var parts = new List<byte>();
        if (args.Length > 0 && args[0] is JSArray arr)
        {
            for (int i = 0; i < arr.ArrayLength; i++)
            {
                var part = arr.GetIndex(i);
                if (part is JSString str)
                    parts.AddRange(Encoding.UTF8.GetBytes(str.Value));
                else
                    parts.AddRange(Encoding.UTF8.GetBytes(part.ToStringJS()));
            }
        }
        var type = args.Length > 1 && args[1].Type == JSType.Object
            ? args[1].Get(new JSString("type")).ToStringJS() : "";
        var bytes = parts.ToArray();

        var blob = realm.CreateObject();
        blob.Set(new JSString("size"), new JSNumber(bytes.Length));
        blob.Set(new JSString("type"), new JSString(type));
        blob.DefineMethod("text", (_, __) =>
        {
            var p = JSPromise.Resolved(new JSString(Encoding.UTF8.GetString(bytes)));
            p.Prototype = realm.ObjectPrototype;
            return p;
        });
        blob.DefineMethod("arrayBuffer", (_, __) =>
        {
            var ab = realm.CreateArray();
            foreach (var b in bytes) ab.Push(new JSNumber(b));
            var p = JSPromise.Resolved(ab);
            p.Prototype = realm.ObjectPrototype;
            return p;
        });
        blob.DefineMethod("slice", (_, a) =>
        {
            var start = a.Length > 0 ? (int)a[0].ToNumber() : 0;
            var end = a.Length > 1 ? (int)a[1].ToNumber() : bytes.Length;
            return CreateBlob(realm, [realm.CreateArray(bytes[start..end].Select(b => (JSValue)new JSNumber(b)))]);
        });
        return blob;
    }

    private static JSObject CreateFormData(Realm realm)
    {
        var fd = realm.CreateObject();
        var entries = new List<(string key, JSValue value)>();
        fd.DefineMethod("append", (_, a) => { entries.Add((a[0].ToStringJS(), a.Length > 1 ? a[1] : JSValue.Undefined)); return JSValue.Undefined; }, 2);
        fd.DefineMethod("set", (_, a) => { var k = a[0].ToStringJS(); entries.RemoveAll(e => e.key == k); entries.Add((k, a.Length > 1 ? a[1] : JSValue.Undefined)); return JSValue.Undefined; }, 2);
        fd.DefineMethod("get", (_, a) => { var k = a[0].ToStringJS(); var e = entries.FirstOrDefault(x => x.key == k); return e.value ?? JSValue.Null; }, 1);
        fd.DefineMethod("getAll", (_, a) => { var k = a[0].ToStringJS(); var r = realm.CreateArray(); foreach (var e in entries.Where(x => x.key == k)) r.Push(e.value); return r; }, 1);
        fd.DefineMethod("has", (_, a) => JSValue.FromBool(entries.Any(x => x.key == a[0].ToStringJS())), 1);
        fd.DefineMethod("delete", (_, a) => { entries.RemoveAll(x => x.key == a[0].ToStringJS()); return JSValue.Undefined; }, 1);
        return fd;
    }

    private static JSObject CreateReadableStream(Realm realm, JSValue[] args)
    {
        var stream = realm.CreateObject();
        var queue = new Queue<JSValue>();
        var closed = false;

        if (args.Length > 0 && args[0].Type == JSType.Object)
        {
            var controller = realm.CreateObject();
            controller.DefineMethod("enqueue", (_, a) => { if (a.Length > 0) queue.Enqueue(a[0]); return JSValue.Undefined; });
            controller.DefineMethod("close", (_, __) => { closed = true; return JSValue.Undefined; });
            var startFn = args[0].Get(new JSString("start"));
            if (startFn.IsCallable) startFn.Call(args[0], [controller]);
        }
        stream.Set(new JSString("locked"), JSValue.False);
        stream.DefineMethod("getReader", (thisArg, __) =>
        {
            thisArg.Set(new JSString("locked"), JSValue.True);
            var reader = realm.CreateObject();
            reader.DefineMethod("read", (_, ___) =>
            {
                var result = realm.CreateObject();
                if (queue.Count > 0) { result.Set(new JSString("value"), queue.Dequeue()); result.Set(new JSString("done"), JSValue.False); }
                else { result.Set(new JSString("value"), JSValue.Undefined); result.Set(new JSString("done"), JSValue.True); }
                var p = JSPromise.Resolved(result); p.Prototype = realm.ObjectPrototype; return p;
            });
            reader.DefineMethod("releaseLock", (_, ___) => { thisArg.Set(new JSString("locked"), JSValue.False); return JSValue.Undefined; });
            return reader;
        });
        return stream;
    }

    private static JSValue StructuredClone(JSValue value, Dictionary<JSObject, JSObject> visited)
    {
        if (value.Type != JSType.Object || value.IsNullOrUndefined)
            return value;

        var obj = (JSObject)value;
        if (visited.TryGetValue(obj, out var existing))
            return existing;

        if (value is JSArray srcArr)
        {
            var realm = Realm.Current;
            var newArr = realm.CreateArray();
            visited[obj] = newArr;
            for (int i = 0; i < srcArr.ArrayLength; i++)
                newArr.Push(StructuredClone(srcArr.GetIndex(i), visited));
            foreach (var key in srcArr.OwnPropertyKeys())
            {
                if (uint.TryParse(key, out _) || key == "length") continue;
                var desc = srcArr.GetOwnPropertyDescriptor(key);
                if (desc != null && desc.Enumerable)
                    newArr.Set(new JSString(key), StructuredClone(desc.Value ?? JSValue.Undefined, visited));
            }
            return newArr;
        }

        var realm2 = Realm.Current;
        var clone = realm2.CreateObject();
        visited[obj] = clone;
        foreach (var key in obj.OwnPropertyKeys())
        {
            var desc = obj.GetOwnPropertyDescriptor(key);
            if (desc != null && desc.Enumerable && desc.IsDataDescriptor)
                clone.Set(new JSString(key), StructuredClone(desc.Value ?? JSValue.Undefined, visited));
        }
        return clone;
    }
}
