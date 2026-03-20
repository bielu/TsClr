using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Extensions.PackageShims.MimeDb;

[JSExport(Module = "mime-db")]
public static class MimeDbModule
{
    [JSExport("default")]
    public static JSValue GetDb()
    {
        // Return a minimal mime-db compatible object
        var obj = Realm.Current.CreateObject();
        var types = new Dictionary<string, string>
        {
            ["text/html"] = "html", ["text/css"] = "css", ["text/plain"] = "txt",
            ["application/javascript"] = "js", ["application/json"] = "json",
            ["application/xml"] = "xml", ["image/png"] = "png", ["image/jpeg"] = "jpeg",
            ["image/gif"] = "gif", ["image/svg+xml"] = "svg",
            ["application/pdf"] = "pdf", ["application/zip"] = "zip",
        };
        foreach (var (mime, ext) in types)
        {
            var entry = Realm.Current.CreateObject();
            entry.TsClrSet("source", "iana");
            var exts = Realm.Current.CreateArray();
            exts.Push(JSValue.FromString(ext));
            entry.TsClrSet("extensions", exts);
            obj.TsClrSet(mime, entry);
        }
        return obj;
    }
}
