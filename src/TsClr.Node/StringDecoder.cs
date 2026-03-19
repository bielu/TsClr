using System.Text;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
///   import { StringDecoder } from 'string_decoder';
///   const decoder = new StringDecoder('utf-8');
///   decoder.write(buffer) → string
///   decoder.end() → remaining string
/// </summary>
[JSExport("StringDecoder", Module = "string_decoder")]
public class StringDecoderBinding
{
    private readonly Decoder _decoder;
    private readonly string _encoding;

    public StringDecoderBinding(JSValue[] args)
    {
        _encoding = args.Length > 0 && !args[0].IsNullOrUndefined ? args[0].ToStringJS() : "utf-8";
        var enc = EncodingHelper.ResolveEncoding(_encoding);
        _decoder = enc.GetDecoder();
    }

    public string Write(JSValue[] args)
    {
        var bytes = GetBytes(args);
        var chars = new char[_decoder.GetCharCount(bytes, 0, bytes.Length, false)];
        _decoder.GetChars(bytes, 0, bytes.Length, chars, 0, false);
        return new string(chars);
    }

    public string End(JSValue[] args)
    {
        byte[] bytes = args.Length > 0 ? GetBytes(args) : [];
        var chars = new char[_decoder.GetCharCount(bytes, 0, bytes.Length, true)];
        _decoder.GetChars(bytes, 0, bytes.Length, chars, 0, true);
        return new string(chars);
    }

    [JSExport("encoding")]
    public string Encoding => _encoding;

    [JSIgnore]
    private static byte[] GetBytes(JSValue[] args)
    {
        if (args.Length == 0) return [];
        var val = args[0];
        if (val.IsObject)
        {
            var backing = val.AsObject().GetInternalSlot<object>("[[Backing]]") as NodeBuffer;
            if (backing != null)
            {
                var result = new byte[backing.Length];
                Array.Copy(backing.Data, backing.Offset, result, 0, backing.Length);
                return result;
            }
        }
        if (val.IsString)
            return System.Text.Encoding.UTF8.GetBytes(val.AsString());
        return [];
    }
}
