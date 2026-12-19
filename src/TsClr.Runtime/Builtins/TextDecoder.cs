using System.Text;
using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
///   const decoder = new TextDecoder();
///   const str = decoder.decode(uint8Array);
/// With { stream: true } the bytes of an incomplete character at the end wait for the next call.
/// </summary>
[JSExport("TextDecoder")]
public class TextDecoder : JSObject
{
    private const char ByteOrderMark = '\uFEFF';

    private readonly Decoder _decoder;
    private bool _atStart = true;

    public TextDecoder(JSValue[] args)
    {
        var (encoding, name) = Find(args.Length > 0 && !args[0].IsUndefined ? args[0].ToStringJS() : "utf-8");
        var options = args.Length > 1 && args[1].Type == JSType.Object ? args[1].AsObject() : null;
        Encoding = name;
        Fatal = options?.TsClrGet("fatal").ToBoolean() ?? false;
        IgnoreBOM = options?.TsClrGet("ignoreBOM").ToBoolean() ?? false;
        encoding = (Encoding)encoding.Clone();
        encoding.DecoderFallback = Fatal ? DecoderFallback.ExceptionFallback : new DecoderReplacementFallback("\uFFFD");
        _decoder = encoding.GetDecoder();
    }

    public string Encoding { get; }

    public bool Fatal { get; }

    public bool IgnoreBOM { get; }

    public string Decode(JSValue[] args)
    {
        var bytes = args.Length > 0 ? Bytes(args[0]) : default;
        var stream = args.Length > 1 && args[1].Type == JSType.Object && args[1].AsObject().TsClrGet("stream").ToBoolean();
        string text;
        try
        {
            var chars = new char[_decoder.GetCharCount(bytes, flush: !stream)];
            text = new string(chars, 0, _decoder.GetChars(bytes, chars, flush: !stream));
        }
        catch (DecoderFallbackException)
        {
            _decoder.Reset();
            _atStart = true;
            throw new JSTypeError($"The encoded data was not valid for encoding {Encoding}");
        }

        if (_atStart && !IgnoreBOM && text.StartsWith(ByteOrderMark)) text = text[1..];
        _atStart = !stream || (_atStart && text.Length == 0);
        return text;
    }

    private static ReadOnlySpan<byte> Bytes(JSValue source)
    {
        if (source.IsUndefined) return default;
        if (source.Type == JSType.Object)
        {
            var obj = source.AsObject();
            if (TypedArrayConstructor.GetData(obj) is { } data) return data.Buffer.AsSpan(data.ByteOffset, data.Length * data.BytesPerElement);
            if (ArrayBuffer.HasBuffer(obj)) return ArrayBuffer.GetBuffer(obj);
        }
        throw new JSTypeError("The \"list\" argument must be an instance of ArrayBuffer or ArrayBufferView.");
    }

    private static (Encoding Encoding, string Name) Find(string label) => label.Trim().ToLowerInvariant() switch
    {
        "utf-8" or "utf8" or "unicode-1-1-utf-8" => (System.Text.Encoding.UTF8, "utf-8"),
        "utf-16le" or "utf-16" or "ucs-2" or "unicode" => (System.Text.Encoding.Unicode, "utf-16le"),
        "utf-16be" => (System.Text.Encoding.BigEndianUnicode, "utf-16be"),
        "latin1" or "iso-8859-1" or "ascii" or "us-ascii" or "windows-1252" => (System.Text.Encoding.Latin1, "windows-1252"),
        _ => throw new JSRangeError($"The \"{label}\" encoding is not supported"),
    };
}
