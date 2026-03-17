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
        url.Set("URL", urlCtor);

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
            obj.Set("href", uri.ToString());
            obj.Set("protocol", uri.Scheme + ":");
            obj.Set("host", uri.Host + (uri.Port > 0 ? ":" + uri.Port : ""));
            obj.Set("hostname", uri.Host);
            obj.Set("port", uri.Port > 0 ? uri.Port.ToString() : "");
            obj.Set("pathname", uri.AbsolutePath);
            obj.Set("search", uri.Query);
            obj.Set("hash", uri.Fragment);
            obj.Set("origin", $"{uri.Scheme}://{uri.Host}{(uri.Port > 0 ? ":" + uri.Port : "")}");
            obj.DefineMethod("toString", (thisArg, __) => thisArg.Get(new JSString("href")));
        }
        else
        {
            obj.Set("href", urlStr);
        }

        return obj;
    }
}
