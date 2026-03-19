using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Extensions.PackageShims.ToIdentifier;

/// <summary>
/// Built-in compatible implementation of 'toidentifier' npm package.
///   toIdentifier('Not Found') -> 'NotFound'
/// </summary>
[JSExport(Module = "toidentifier")]
public static class ToIdentifierModule
{
    [JSExport("default")]
    public static string ToIdentifier(JSValue[] args)
    {
        var str = args.Length > 0 ? args[0].ToStringJS() : "";
        // Convert "Not Found" to "NotFoundError" style
        var parts = str.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        return string.Join("", parts.Select(p =>
            char.ToUpperInvariant(p[0]) + p[1..].ToLowerInvariant()));
    }
}
