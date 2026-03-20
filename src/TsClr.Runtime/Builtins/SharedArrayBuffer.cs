using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
///   const sab = new SharedArrayBuffer(16);
///   sab.byteLength  // 16
///   sab.slice(0, 8)
/// </summary>
[JSExport("SharedArrayBuffer")]
public class SharedArrayBuffer : JSObject
{
    [JSIgnore] internal readonly byte[] Buffer;

    public double ByteLength => Buffer.Length;

    public SharedArrayBuffer(double byteLength)
    {
        Buffer = new byte[(int)byteLength];
    }

    internal SharedArrayBuffer(byte[] buffer)
    {
        Buffer = buffer;
    }

    public SharedArrayBuffer Slice(JSValue[] args)
    {
        var begin = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        var end = args.Length > 1 ? (int)args[1].ToNumber() : Buffer.Length;
        if (begin < 0) begin = Math.Max(Buffer.Length + begin, 0);
        if (end < 0) end = Math.Max(Buffer.Length + end, 0);
        end = Math.Min(end, Buffer.Length);
        var len = Math.Max(end - begin, 0);
        var newBuf = new byte[len];
        Array.Copy(Buffer, begin, newBuf, 0, len);
        return new SharedArrayBuffer(newBuf);
    }

    // Static helpers for other code (TypedArray etc.)
    [JSIgnore]
    public static bool HasBuffer(JSObject obj)
    {
        var backing = obj.GetInternalSlot<object>("[[Backing]]");
        return backing is SharedArrayBuffer;
    }

    [JSIgnore]
    public static byte[] GetBuffer(JSObject obj)
    {
        var backing = obj.GetInternalSlot<object>("[[Backing]]");
        return backing is SharedArrayBuffer sab ? sab.Buffer : throw new JSTypeError("Not a SharedArrayBuffer");
    }
}
