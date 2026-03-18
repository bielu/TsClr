using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Globals;
namespace TsClr.Runtime.WebApis;

/// <summary>
/// Base64 encoding/decoding globals: atob and btoa.
/// These are installed directly on the global object.
/// </summary>
[JSExport]
public static class EncodingBindings
{
    [JSExport("atob")]
    public static string Atob(string encoded)
    {
        try
        {
            var bytes = Convert.FromBase64String(encoded);
            // atob returns a "binary string" — each byte as a char
            return new string(bytes.Select(b => (char)b).ToArray());
        }
        catch
        {
            throw new JSException(new JSString("Failed to execute 'atob': The string is not correctly encoded."));
        }
    }

    [JSExport("btoa")]
    public static string Btoa(string data)
    {
        try
        {
            // btoa takes a "binary string" — each char must be 0-255
            var bytes = data.Select(c =>
            {
                if (c > 255) throw new InvalidOperationException();
                return (byte)c;
            }).ToArray();
            return Convert.ToBase64String(bytes);
        }
        catch
        {
            throw new JSException(new JSString("Failed to execute 'btoa': The string contains characters outside of the Latin1 range."));
        }
    }
}
