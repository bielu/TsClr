using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Builtins;

/// <summary>
///   const encoder = new TextEncoder();
///   const bytes = encoder.encode("hello");
/// </summary>
[JSExport("TextEncoder")]
public class TextEncoder : JSObject
{
    public string Encoding => "utf-8";

    public JSValue Encode(string str)
    {
        var bytes = System.Text.Encoding.UTF8.GetBytes(str);
        var uint8Ctor = Realm.Current.GlobalObject.TsClrGet("Uint8Array");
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
public class EncodeIntoResult : JSObject
{
    public double Read { get; }
    public double Written { get; }
    public EncodeIntoResult(double read, double written) { Read = read; Written = written; }
}