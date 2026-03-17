using TsClr.Runtime;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Node;

public static class UrlModule
{
    public static JSObject Create()
    {
        var url = Realm.Current.CreateObject();

        // URL class
        var urlCtor = new JSFunction(
            (_, args) => CreateUrlObject(args.Length > 0 ? args[0].ToStringJS() : ""),
            (args, _) => CreateUrlObject(args.Length > 0 ? args[0].ToStringJS() : ""),
            "URL", 1
        );
        url.Set(new JSString("URL"), urlCtor);

        // Legacy url.parse
        url.DefineMethod("parse", (_, args) =>
        {
            return CreateUrlObject(args.Length > 0 ? args[0].ToStringJS() : "");
        }, 1);

        url.DefineMethod("format", (_, args) =>
        {
            if (args.Length > 0 && args[0].Type == JSType.Object)
                return args[0].Get(new JSString("href"));
            return new JSString("");
        }, 1);

        return url;
    }

    private static JSValue CreateUrlObject(string urlStr)
    {
        var realm = Realm.Current;
        var obj = realm.CreateObject();

        if (Uri.TryCreate(urlStr, UriKind.Absolute, out var uri))
        {
            obj.Set(new JSString("href"), new JSString(uri.ToString()));
            obj.Set(new JSString("protocol"), new JSString(uri.Scheme + ":"));
            obj.Set(new JSString("host"), new JSString(uri.Host + (uri.Port > 0 ? ":" + uri.Port : "")));
            obj.Set(new JSString("hostname"), new JSString(uri.Host));
            obj.Set(new JSString("port"), new JSString(uri.Port > 0 ? uri.Port.ToString() : ""));
            obj.Set(new JSString("pathname"), new JSString(uri.AbsolutePath));
            obj.Set(new JSString("search"), new JSString(uri.Query));
            obj.Set(new JSString("hash"), new JSString(uri.Fragment));
            obj.Set(new JSString("origin"), new JSString($"{uri.Scheme}://{uri.Host}{(uri.Port > 0 ? ":" + uri.Port : "")}"));
            obj.DefineMethod("toString", (thisArg, __) => thisArg.Get(new JSString("href")));
        }
        else
        {
            obj.Set(new JSString("href"), new JSString(urlStr));
        }

        return obj;
    }
}
