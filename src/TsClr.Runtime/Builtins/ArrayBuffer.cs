using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Builtins;

/// <summary>
///   const ab = new ArrayBuffer(16);
///   ab.byteLength  // 16
///   ab.slice(0, 8)
/// </summary>
[JSExport("ArrayBuffer")]
public class ArrayBuffer : JSObject
{
    [JSIgnore] internal readonly byte[] Buffer;

    public double ByteLength => Buffer.Length;

    public ArrayBuffer(double byteLength)
    {
        Buffer = new byte[(int)byteLength];
    }

    internal ArrayBuffer(byte[] buffer)
    {
        Buffer = buffer;
    }

    public ArrayBuffer Slice(JSValue[] args)
    {
        var begin = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        var end = args.Length > 1 ? (int)args[1].ToNumber() : Buffer.Length;
        if (begin < 0) begin = Math.Max(Buffer.Length + begin, 0);
        if (end < 0) end = Math.Max(Buffer.Length + end, 0);
        end = Math.Min(end, Buffer.Length);
        var len = Math.Max(end - begin, 0);
        var newBuf = new byte[len];
        Array.Copy(Buffer, begin, newBuf, 0, len);
        return new ArrayBuffer(newBuf);
    }

    public static bool IsView(JSValue[] args)
    {
        if (args.Length == 0) return false;
        return TypedArrayConstructor.IsTypedArray(args[0]) || IsDataView(args[0]);
    }

    // === Static helpers for TypedArray and DataView ===

    [JSIgnore]
    public static JSObject WrapBuffer(Realm realm, byte[] buf) =>
        JSValue.FromObject(new ArrayBuffer(buf)).AsObject();

    [JSIgnore]
    public static bool HasBuffer(JSObject obj)
    {
        var backing = obj.GetInternalSlot<object>("[[Backing]]");
        return backing is ArrayBuffer;
    }

    [JSIgnore]
    public static byte[] GetBuffer(JSObject obj)
    {
        var backing = obj.GetInternalSlot<object>("[[Backing]]");
        return backing is ArrayBuffer ab ? ab.Buffer : throw new JSTypeError("Not an ArrayBuffer");
    }

    [JSIgnore]
    internal static byte[] GetBufferOrThrow(JSValue val)
    {
        if (val.Type == JSType.Object)
        {
            // `new ArrayBuffer` gives the object itself; a buffer made by the runtime is wrapped
            var obj = val.AsObject();
            if ((obj as ArrayBuffer ?? obj.GetInternalSlot<object>("[[Backing]]")) is ArrayBuffer ab) return ab.Buffer;
        }
        throw new JSTypeError("Not an ArrayBuffer");
    }

    [JSIgnore]
    private static bool IsDataView(JSValue val) =>
        val.Type == JSType.Object && val.AsObject().GetInternalSlot<object>("[[Backing]]") is DataView;
}