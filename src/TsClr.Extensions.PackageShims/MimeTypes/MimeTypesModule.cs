using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Extensions.PackageShims.MimeTypes;

/// <summary>
/// Built-in compatible implementation of 'mime-types' npm package.
/// Provides MIME type lookup for common content types.
/// </summary>
[JSExport(Module = "mime-types")]
public static class MimeTypesModule
{
    private static readonly Dictionary<string, string> ExtToMime = new(StringComparer.OrdinalIgnoreCase)
    {
        [".html"] = "text/html", [".htm"] = "text/html",
        [".css"] = "text/css", [".js"] = "application/javascript",
        [".json"] = "application/json", [".xml"] = "application/xml",
        [".txt"] = "text/plain", [".csv"] = "text/csv",
        [".png"] = "image/png", [".jpg"] = "image/jpeg", [".jpeg"] = "image/jpeg",
        [".gif"] = "image/gif", [".svg"] = "image/svg+xml", [".ico"] = "image/x-icon",
        [".webp"] = "image/webp", [".avif"] = "image/avif",
        [".pdf"] = "application/pdf", [".zip"] = "application/zip",
        [".gz"] = "application/gzip", [".tar"] = "application/x-tar",
        [".mp3"] = "audio/mpeg", [".mp4"] = "video/mp4",
        [".woff"] = "font/woff", [".woff2"] = "font/woff2",
        [".ttf"] = "font/ttf", [".otf"] = "font/otf",
        [".wasm"] = "application/wasm",
        [".map"] = "application/json",
        [".ts"] = "application/typescript",
        [".mjs"] = "application/javascript",
        [".cjs"] = "application/javascript",
    };

    private static readonly Dictionary<string, string> MimeToExt = new(StringComparer.OrdinalIgnoreCase);

    static MimeTypesModule()
    {
        foreach (var (ext, mime) in ExtToMime)
            MimeToExt.TryAdd(mime, ext);
    }

    public static JSValue Lookup(JSValue[] args)
    {
        var pathOrExt = args.Length > 0 ? args[0].ToStringJS() : "";
        var ext = pathOrExt.Contains('.') ? System.IO.Path.GetExtension(pathOrExt) : "." + pathOrExt;
        return ExtToMime.TryGetValue(ext, out var mime) ? JSValue.FromString(mime) : JSValue.False;
    }

    public static JSValue ContentType(JSValue[] args)
    {
        var str = args.Length > 0 ? args[0].ToStringJS() : "";
        if (str.Contains('/')) return JSValue.FromString(str); // Already a MIME type
        var ext = str.StartsWith('.') ? str : "." + str;
        return ExtToMime.TryGetValue(ext, out var mime) ? JSValue.FromString(mime) : JSValue.False;
    }

    public static JSValue Extension(JSValue[] args)
    {
        var mime = args.Length > 0 ? args[0].ToStringJS() : "";
        return MimeToExt.TryGetValue(mime, out var ext) ? JSValue.FromString(ext.TrimStart('.')) : JSValue.False;
    }

    public static string Charset(JSValue[] args)
    {
        var mime = args.Length > 0 ? args[0].ToStringJS() : "";
        if (mime.StartsWith("text/") || mime == "application/javascript" || mime == "application/json")
            return "UTF-8";
        return "";
    }
}
