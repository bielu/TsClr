using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;
using TsClr.Runtime.Globals;
using TsClr.Runtime.WebApis;

namespace TsClr.Runtime.Node;

/// <summary>
///   import url from 'url';
///   url.parse("https://example.com")
///   url.format(urlObj)
///   const { URL } = require("url");
/// </summary>
[JSExport(Module = "url")]
public static class NodeUrlBindings
{
    public static JSValue Parse(string urlStr)
    {
        // Use the WebApis UrlBinding constructor
        return JSBindingRegistry.Wrap(Realm.Current, new UrlBinding([JSValue.FromString(urlStr)]));
    }

    public static string Format(JSValue[] args)
    {
        if (args.Length > 0 && args[0].Type == JSType.Object)
            return args[0].Get("href").ToStringJS();
        return "";
    }
}
