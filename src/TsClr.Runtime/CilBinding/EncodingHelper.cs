namespace TsClr.Runtime.CilBinding;

/// <summary>
/// Shared encoding utilities for Buffer, Fs, and other modules that deal with
/// text encoding (utf-8, ascii, base64, hex, latin1, etc.).
/// </summary>
public static class EncodingHelper
{
    /// <summary>
    /// Resolve a JS encoding name to a .NET Encoding. Returns UTF8 by default.
    /// </summary>
    public static System.Text.Encoding ResolveEncoding(string? encoding)
    {
        return encoding?.ToLowerInvariant() switch
        {
            "ascii" => System.Text.Encoding.ASCII,
            "latin1" or "binary" => System.Text.Encoding.Latin1,
            "utf-16le" or "ucs2" or "ucs-2" => System.Text.Encoding.Unicode,
            _ => System.Text.Encoding.UTF8,
        };
    }

    /// <summary>
    /// Encode a string to bytes using JS encoding name.
    /// Handles special encodings (base64, hex) that aren't .NET Encoding instances.
    /// </summary>
    public static byte[] Encode(string str, string? encoding)
    {
        return encoding?.ToLowerInvariant() switch
        {
            "base64" => Convert.FromBase64String(str),
            "hex" => Convert.FromHexString(str),
            _ => ResolveEncoding(encoding).GetBytes(str),
        };
    }

    /// <summary>
    /// Decode bytes to string using JS encoding name.
    /// Handles special encodings (base64, hex) that aren't .NET Encoding instances.
    /// </summary>
    public static string Decode(byte[] bytes, string? encoding)
    {
        return encoding?.ToLowerInvariant() switch
        {
            "base64" => Convert.ToBase64String(bytes),
            "hex" => Convert.ToHexString(bytes).ToLowerInvariant(),
            _ => ResolveEncoding(encoding).GetString(bytes),
        };
    }
}
