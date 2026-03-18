using System.Text;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Builtins;

/// <summary>
///   const encoder = new TextEncoder();
///   const bytes = encoder.encode("hello");
/// </summary>
[JSExport("TextEncoder")]
public class TextEncoder
{
    public string Encoding => "utf-8";

    public JSValue Encode(string str)
    {
        var bytes = System.Text.Encoding.UTF8.GetBytes(str);
        var uint8Ctor = Realm.Current.GlobalObject.Get("Uint8Array");
        var result = uint8Ctor.Construct([JSValue.FromDouble(bytes.Length)]);
        if (result.Type == JSType.Object)
        {
            var data = TypedArrayConstructor.GetData(result.AsObject());
            if (data != null)
                Array.Copy(bytes, 0, data.Buffer, data.ByteOffset, bytes.Length);
        }
        return result;
    }

    public JSValue EncodeInto(JSValue[] args)
    {
        var str = args.Length > 0 ? args[0].ToStringJS() : "";
        var dest = args.Length > 1 ? args[1] : JSValue.Undefined;
        var bytes = System.Text.Encoding.UTF8.GetBytes(str);
        var data = dest.Type == JSType.Object ? TypedArrayConstructor.GetData(dest.AsObject()) : null;
        int written = 0;
        if (data != null)
        {
            written = Math.Min(bytes.Length, data.Length);
            Array.Copy(bytes, 0, data.Buffer, data.ByteOffset, written);
        }
        var result = new EncodeIntoResult(str.Length, written);
        return JSBindingRegistry.Wrap(Realm.Current, result);
    }
}

[JSExport]
public record EncodeIntoResult(double Read, double Written);

/// <summary>
///   const decoder = new TextDecoder();
///   const str = decoder.decode(uint8Array);
/// </summary>
[JSExport("TextDecoder")]
public class TextDecoder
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

        if (ArrayBufferConstructor.HasBuffer(obj))
            return System.Text.Encoding.UTF8.GetString(ArrayBufferConstructor.GetBuffer(obj));

        return "";
    }
}
