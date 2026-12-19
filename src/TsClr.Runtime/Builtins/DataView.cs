using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
///   const dv = new DataView(buffer, byteOffset?, byteLength?);
///   dv.getInt32(0, true)
/// </summary>
[JSExport("DataView")]
public class DataView : JSObject
{
    [JSIgnore] internal readonly byte[] Buffer;
    [JSIgnore] internal readonly int Offset;

    /// <summary>The ArrayBuffer the view was made over</summary>
    [JSExport("buffer")]
    public JSValue ViewedBuffer { get; }

    public double ByteLength { get; }
    public double ByteOffset => Offset;

    public DataView(JSValue[] args)
    {
        if (args.Length == 0) throw new JSTypeError("DataView requires an ArrayBuffer argument");
        Buffer = ArrayBuffer.GetBufferOrThrow(args[0]);
        ViewedBuffer = args[0];
        Offset = args.Length > 1 ? (int)args[1].ToNumber() : 0;
        ByteLength = args.Length > 2 ? (int)args[2].ToNumber() : Buffer.Length - Offset;
    }

    // Get methods
    public double GetInt8(double offset) => (sbyte)Buffer[Offset + (int)offset];
    public double GetUint8(double offset) => Buffer[Offset + (int)offset];

    public double GetInt16(JSValue[] args) => ReadAs<short>(args, 2, BitConverter.ToInt16);
    public double GetUint16(JSValue[] args) => ReadAs<ushort>(args, 2, BitConverter.ToUInt16);
    public double GetInt32(JSValue[] args) => ReadAs<int>(args, 4, BitConverter.ToInt32);
    public double GetUint32(JSValue[] args) => ReadAs<uint>(args, 4, BitConverter.ToUInt32);
    public double GetFloat32(JSValue[] args) => ReadAs<float>(args, 4, BitConverter.ToSingle);
    public double GetFloat64(JSValue[] args) => ReadAs<double>(args, 8, BitConverter.ToDouble);
    public JSValue GetBigInt64(JSValue[] args) => JSValue.FromBigInt(new JSBigInt((long)ReadAsU64(args)));
    public JSValue GetBigUint64(JSValue[] args) => JSValue.FromBigInt(new JSBigInt(ReadAsU64(args)));

    // Set methods
    public void SetInt8(double offset, double value) => Buffer[Offset + (int)offset] = (byte)Operations.JSRuntime.ToInt32(value);
    public void SetUint8(double offset, double value) => Buffer[Offset + (int)offset] = (byte)Operations.JSRuntime.ToInt32(value);

    public void SetInt16(JSValue[] args) => WriteAs(args, BitConverter.GetBytes((short)Operations.JSRuntime.ToInt32(GetVal(args))), 2);
    public void SetUint16(JSValue[] args) => WriteAs(args, BitConverter.GetBytes((ushort)Operations.JSRuntime.ToInt32(GetVal(args))), 2);
    public void SetInt32(JSValue[] args) => WriteAs(args, BitConverter.GetBytes(Operations.JSRuntime.ToInt32(GetVal(args))), 4);
    public void SetUint32(JSValue[] args) => WriteAs(args, BitConverter.GetBytes((uint)Operations.JSRuntime.ToInt32(GetVal(args))), 4);
    public void SetFloat32(JSValue[] args) => WriteAs(args, BitConverter.GetBytes((float)GetVal(args)), 4);
    public void SetFloat64(JSValue[] args) => WriteAs(args, BitConverter.GetBytes(GetVal(args)), 8);
    public void SetBigInt64(JSValue[] args) => WriteAs(args, BitConverter.GetBytes(GetBigVal(args)), 8);
    public void SetBigUint64(JSValue[] args) => WriteAs(args, BitConverter.GetBytes(GetBigVal(args)), 8);

    // Helpers
    [JSIgnore]
    private double ReadAs<T>(JSValue[] args, int size, Func<byte[], int, T> reader) where T : IConvertible
    {
        var off = Offset + (args.Length > 0 ? (int)args[0].ToNumber() : 0);
        var le = args.Length > 1 && args[1].ToBoolean();
        var actual = BitConverter.IsLittleEndian ? le : !le;
        if (!actual) { var tmp = new byte[size]; Array.Copy(Buffer, off, tmp, 0, size); Array.Reverse(tmp); return Convert.ToDouble(reader(tmp, 0)); }
        return Convert.ToDouble(reader(Buffer, off));
    }

    [JSIgnore]
    private ulong ReadAsU64(JSValue[] args)
    {
        var off = Offset + (args.Length > 0 ? (int)args[0].ToNumber() : 0);
        var le = args.Length > 1 && args[1].ToBoolean();
        if (BitConverter.IsLittleEndian != le) { var tmp = new byte[8]; Array.Copy(Buffer, off, tmp, 0, 8); Array.Reverse(tmp); return BitConverter.ToUInt64(tmp, 0); }
        return BitConverter.ToUInt64(Buffer, off);
    }

    [JSIgnore]
    private void WriteAs(JSValue[] args, byte[] bytes, int count)
    {
        var off = Offset + (args.Length > 0 ? (int)args[0].ToNumber() : 0);
        var le = args.Length > 2 && args[2].ToBoolean();
        if (BitConverter.IsLittleEndian != le) Array.Reverse(bytes, 0, count);
        Array.Copy(bytes, 0, Buffer, off, count);
    }

    [JSIgnore]
    private static ulong GetBigVal(JSValue[] args)
        => args.Length > 1 && args[1].Type == JSType.BigInt ? args[1].AsBigInt().Low64Bits()
            : throw new JSTypeError("Expected a BigInt");

    [JSIgnore]
    private static double GetVal(JSValue[] args) => args.Length > 1 ? args[1].ToNumber() : 0;
}