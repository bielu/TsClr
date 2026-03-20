using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
///   const decoder = new TextDecoder();
///   const str = decoder.decode(uint8Array);
/// </summary>
[JSExport("TextDecoder")]
public class TextDecoder : JSObject
{
    public string Encoding => "utf-8";

    public string Decode(JSValue[] args)
    {
        if (args.Length == 0) return "";
        var src = args[0];
        if (src.Type != JSType.Object) return "";

        var obj = src.AsObject();
        var data = TypedArrayConstructor.GetData(obj);
        if (data != null)
            return System.Text.Encoding.UTF8.GetString(data.Buffer, data.ByteOffset, data.Length);

        if (ArrayBuffer.HasBuffer(obj))
            return System.Text.Encoding.UTF8.GetString(ArrayBuffer.GetBuffer(obj));

        return "";
    }
}