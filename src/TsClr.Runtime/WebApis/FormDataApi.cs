using TsClr.Runtime;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

public static class FormDataApi
{
    public static void Install(Realm realm)
    {
        var ctor = new JSFunction(
            (_, __) => CreateFormData(realm),
            (args, _) => CreateFormData(realm),
            "FormData", 0
        );
        realm.GlobalObject.Set("FormData", ctor);
    }

    private static JSObject CreateFormData(Realm realm)
    {
        var fd = realm.CreateObject();
        var entries = new List<(string key, JSValue value)>();

        fd.DefineMethod("append", (_, args) =>
        {
            var key = args.Length > 0 ? args[0].ToStringJS() : "";
            var value = args.Length > 1 ? args[1] : JSValue.Undefined;
            entries.Add((key, value));
            return JSValue.Undefined;
        }, 2);

        fd.DefineMethod("set", (_, args) =>
        {
            var key = args.Length > 0 ? args[0].ToStringJS() : "";
            var value = args.Length > 1 ? args[1] : JSValue.Undefined;
            entries.RemoveAll(e => e.key == key);
            entries.Add((key, value));
            return JSValue.Undefined;
        }, 2);

        fd.DefineMethod("get", (_, args) =>
        {
            var key = args.Length > 0 ? args[0].ToStringJS() : "";
            var entry = entries.FirstOrDefault(e => e.key == key);
            return entry.key != null ? entry.value : JSValue.Null;
        }, 1);

        fd.DefineMethod("getAll", (_, args) =>
        {
            var key = args.Length > 0 ? args[0].ToStringJS() : "";
            var result = realm.CreateArray();
            foreach (var e in entries.Where(e => e.key == key))
                result.Push(e.value);
            return result;
        }, 1);

        fd.DefineMethod("has", (_, args) =>
        {
            var key = args.Length > 0 ? args[0].ToStringJS() : "";
            return JSValue.FromBool(entries.Any(e => e.key == key));
        }, 1);

        fd.DefineMethod("delete", (_, args) =>
        {
            var key = args.Length > 0 ? args[0].ToStringJS() : "";
            entries.RemoveAll(e => e.key == key);
            return JSValue.Undefined;
        }, 1);

        fd.DefineMethod("entries", (_, __) =>
        {
            var result = realm.CreateArray();
            foreach (var e in entries)
            {
                var pair = realm.CreateArray();
                pair.Push(new JSString(e.key));
                pair.Push(e.value);
                result.Push(pair);
            }
            return result;
        });

        fd.DefineMethod("keys", (_, __) =>
        {
            var result = realm.CreateArray();
            foreach (var e in entries) result.Push(new JSString(e.key));
            return result;
        });

        fd.DefineMethod("values", (_, __) =>
        {
            var result = realm.CreateArray();
            foreach (var e in entries) result.Push(e.value);
            return result;
        });

        fd.DefineMethod("forEach", (_, args) =>
        {
            var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
            foreach (var e in entries)
                callback.Call(JSValue.Undefined, [e.value, new JSString(e.key), fd]);
            return JSValue.Undefined;
        }, 1);

        return fd;
    }
}
