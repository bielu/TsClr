using System.Text;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

/// <summary>
/// Installs WinterTC Minimum Common Web Platform APIs into a Realm.
/// These are the server-side subset required by all modern JS runtimes.
/// </summary>
public static class WebApisInstaller
{
    private static readonly HttpClient SharedHttpClient = new()
    {
        Timeout = TimeSpan.FromSeconds(30),
    };

    public static void Install(Realm realm)
    {
        // Globals with no dedicated API class
        InstallStructuredClone(realm);
        InstallAtobBtoa(realm);

        // Full Web Platform API implementations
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

    private static JSValue StructuredClone(JSValue value, Dictionary<JSObject, JSObject> visited)
    {
        if (value.Type != JSType.Object || value.IsNullOrUndefined)
            return value;

        var obj = value.AsObject();
        if (visited.TryGetValue(obj, out var existing))
            return existing;

        if (value.Type == JSType.Object && value.AsObject() is JSArray srcArr)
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
                    newArr.Set(key, StructuredClone(desc.Value ?? JSValue.Undefined, visited));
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
                clone.Set(key, StructuredClone(desc.Value ?? JSValue.Undefined, visited));
        }
        return clone;
    }
}
