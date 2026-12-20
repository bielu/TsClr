using System.Text;
using TsClr.Runtime.Builtins;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
/// Node.js Buffer backed by a real byte[]. It is a Uint8Array too: see MakeView, and NodeInstaller for its prototype.
/// Static methods go on the global "Buffer" constructor.
/// Instance methods go on the prototype via ICreatePrototype.
/// </summary>
[JSExport("Buffer")]
public class NodeBuffer : JSObject
{
    internal readonly byte[] Data;

    /// <summary>
    /// Extract a NodeBuffer from a JSValue — handles both JSObject subclass (new) and [[Backing]] (legacy) patterns.
    /// </summary>
    internal static NodeBuffer? Extract(JSValue val)
    {
        if (!val.IsObject) return null;
        var obj = val.AsObject();
        if (obj is NodeBuffer nb) return nb;
        if (obj.GetInternalSlot<object>("[[Backing]]") is NodeBuffer backing) return backing;
        // Node takes any view of bytes where it takes a Buffer
        return TypedArrayConstructor.TryGetBytes(val, out var bytes) ? new NodeBuffer(bytes.Array!, bytes.Offset, bytes.Count) : null;
    }
    internal readonly int Offset;
    internal readonly int Length;

    internal NodeBuffer(byte[] data) : this(data, 0, data.Length) { }
    internal NodeBuffer(byte[] data, int offset, int length)
    {
        Data = data;
        Offset = offset;
        Length = length;
        TypedArrayConstructor.MakeView(this, data, offset, length);
    }

    // === Indexed access for buf[n] ===

    public override JSValue TsClrGet(JSValue propertyKey)
    {
        if (propertyKey.IsNumber)
        {
            var index = (int)propertyKey.AsNumber();
            if (index >= 0 && index < Length)
                return JSValue.FromDouble(Data[Offset + index]);
        }
        return base.TsClrGet(propertyKey);
    }

    public override JSValue TsClrGet(string key)
    {
        if (int.TryParse(key, out var index) && index >= 0 && index < Length)
            return JSValue.FromDouble(Data[Offset + index]);
        return base.TsClrGet(key);
    }

    public override bool TsClrSet(JSValue propertyKey, JSValue value)
    {
        if (propertyKey.IsNumber)
        {
            var index = (int)propertyKey.AsNumber();
            if (index >= 0 && index < Length)
            {
                Data[Offset + index] = (byte)value.ToNumber();
                return true;
            }
        }
        return base.TsClrSet(propertyKey, value);
    }

    public override bool TsClrSet(string key, JSValue value)
    {
        if (int.TryParse(key, out var index) && index >= 0 && index < Length)
        {
            Data[Offset + index] = (byte)value.ToNumber();
            return true;
        }
        return base.TsClrSet(key, value);
    }

    // === Instance methods (exposed via [JSExport] prototype) ===

    [JSExport("length")]
    public int BufferLength => Length;

    [JSExport("byteLength")]
    public int ViewLength => Length;

    [JSExport("byteOffset")]
    public int ViewOffset => Offset;

    [JSExport("buffer")]
    public JSObject ArrayBuffer => _arrayBuffer ??= Runtime.Builtins.ArrayBuffer.WrapBuffer(Realm.Current, Data);
    private JSObject? _arrayBuffer;

    [JSExport("toString")]
    public JSValue ToString(JSValue[] args)
    {
        var encoding = args.Length > 0 && !args[0].IsNullOrUndefined ? args[0].ToStringJS() : "utf-8";
        var start = args.Length > 1 ? (int)args[1].ToNumber() : 0;
        var end = args.Length > 2 ? (int)args[2].ToNumber() : Length;
        var slice = new byte[end - start];
        Array.Copy(Data, Offset + start, slice, 0, slice.Length);
        return JSValue.FromString(EncodingHelper.Decode(slice, encoding));
    }

    public NodeBuffer Slice(JSValue[] args)
    {
        var start = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        var end = args.Length > 1 ? (int)args[1].ToNumber() : Length;
        if (start < 0) start = Math.Max(Length + start, 0);
        if (end < 0) end = Math.Max(Length + end, 0);
        end = Math.Min(end, Length);
        return new NodeBuffer(Data, Offset + start, Math.Max(end - start, 0));
    }

    public NodeBuffer Subarray(JSValue[] args) => Slice(args); // alias

    public double Copy(JSValue[] args)
    {
        // copy(target[, targetStart[, sourceStart[, sourceEnd]]])
        if (args.Length == 0) return 0;
        var targetBacking = Extract(args[0]);
        if (targetBacking == null) return 0;
        var targetStart = args.Length > 1 ? (int)args[1].ToNumber() : 0;
        var sourceStart = args.Length > 2 ? (int)args[2].ToNumber() : 0;
        var sourceEnd = args.Length > 3 ? (int)args[3].ToNumber() : Length;
        var count = Math.Min(sourceEnd - sourceStart, targetBacking.Length - targetStart);
        Array.Copy(Data, Offset + sourceStart, targetBacking.Data, targetBacking.Offset + targetStart, count);
        return count;
    }

    public NodeBuffer Fill(JSValue[] args)
    {
        var value = args.Length > 0 ? (byte)args[0].ToNumber() : (byte)0;
        var offset = args.Length > 1 ? (int)args[1].ToNumber() : 0;
        var end = args.Length > 2 ? (int)args[2].ToNumber() : Length;
        Array.Fill(Data, value, Offset + offset, end - offset);
        return this;
    }

    public bool Includes(JSValue[] args)
    {
        return IndexOf(args) >= 0;
    }

    [JSExport("indexOf")]
    public double IndexOf(JSValue[] args)
    {
        if (args.Length == 0) return -1;
        var fromIdx = args.Length > 1 ? (int)args[1].ToNumber() : 0;
        if (args[0].IsString)
        {
            var searchBytes = Encoding.UTF8.GetBytes(args[0].AsString());
            for (var i = fromIdx; i <= Length - searchBytes.Length; i++)
            {
                var match = true;
                for (var j = 0; j < searchBytes.Length; j++)
                    if (Data[Offset + i + j] != searchBytes[j]) { match = false; break; }
                if (match) return i;
            }
            return -1;
        }
        var search = (byte)args[0].ToNumber();
        for (var i = fromIdx; i < Length; i++)
            if (Data[Offset + i] == search) return i;
        return -1;
    }

    public bool Equals(JSValue[] args)
    {
        if (args.Length == 0) return false;
        var other = Extract(args[0]);
        if (other == null || other.Length != Length) return false;
        for (var i = 0; i < Length; i++)
            if (Data[Offset + i] != other.Data[other.Offset + i]) return false;
        return true;
    }

    public double Compare(JSValue[] args)
    {
        if (args.Length == 0) return 0;
        var other = Extract(args[0]);
        if (other == null) return 0;
        var minLen = Math.Min(Length, other.Length);
        for (var i = 0; i < minLen; i++)
        {
            var diff = Data[Offset + i] - other.Data[other.Offset + i];
            if (diff != 0) return diff < 0 ? -1 : 1;
        }
        return Length.CompareTo(other.Length);
    }

    public JSValue ToJSON()
    {
        var obj = Realm.Current.CreateObject();
        obj.TsClrSet("type", "Buffer");
        var arr = Realm.Current.CreateArray();
        for (var i = 0; i < Length; i++)
            arr.Push(JSValue.FromDouble(Data[Offset + i]));
        obj.TsClrSet("data", arr);
        return obj;
    }

    public JSValue Write(JSValue[] args)
    {
        var str = args.Length > 0 ? args[0].ToStringJS() : "";
        var offset = args.Length > 1 ? (int)args[1].ToNumber() : 0;
        var encoding = args.Length > 2 && args[2].IsString ? args[2].ToStringJS() : "utf-8";
        var bytes = EncodingHelper.Encode(str, encoding);
        var count = Math.Min(bytes.Length, Length - offset);
        Array.Copy(bytes, 0, Data, Offset + offset, count);
        return JSValue.FromDouble(count);
    }

    // Typed reads
    public double ReadUInt8(JSValue[] args) { var off = args.Length > 0 ? (int)args[0].ToNumber() : 0; return Data[Offset + off]; }
    public double ReadUInt16BE(JSValue[] args) { var off = args.Length > 0 ? (int)args[0].ToNumber() : 0; return (Data[Offset + off] << 8) | Data[Offset + off + 1]; }
    public double ReadUInt16LE(JSValue[] args) { var off = args.Length > 0 ? (int)args[0].ToNumber() : 0; return Data[Offset + off] | (Data[Offset + off + 1] << 8); }
    public double ReadUInt32BE(JSValue[] args) { var off = args.Length > 0 ? (int)args[0].ToNumber() : 0; return ((uint)Data[Offset + off] << 24) | ((uint)Data[Offset + off + 1] << 16) | ((uint)Data[Offset + off + 2] << 8) | Data[Offset + off + 3]; }
    public double ReadUInt32LE(JSValue[] args) { var off = args.Length > 0 ? (int)args[0].ToNumber() : 0; return BitConverter.ToUInt32(Data, Offset + off); }
    public double ReadInt8(JSValue[] args) { var off = args.Length > 0 ? (int)args[0].ToNumber() : 0; return (sbyte)Data[Offset + off]; }
    public double ReadFloatBE(JSValue[] args) { var off = args.Length > 0 ? (int)args[0].ToNumber() : 0; var b = new byte[4]; Array.Copy(Data, Offset + off, b, 0, 4); if (BitConverter.IsLittleEndian) Array.Reverse(b); return BitConverter.ToSingle(b); }
    public double ReadFloatLE(JSValue[] args) { var off = args.Length > 0 ? (int)args[0].ToNumber() : 0; return BitConverter.ToSingle(Data, Offset + off); }
    public double ReadDoubleBE(JSValue[] args) { var off = args.Length > 0 ? (int)args[0].ToNumber() : 0; var b = new byte[8]; Array.Copy(Data, Offset + off, b, 0, 8); if (BitConverter.IsLittleEndian) Array.Reverse(b); return BitConverter.ToDouble(b); }
    public double ReadDoubleLE(JSValue[] args) { var off = args.Length > 0 ? (int)args[0].ToNumber() : 0; return BitConverter.ToDouble(Data, Offset + off); }

    // Typed writes — complete set
    public double WriteUInt8(JSValue[] args) { var val = (byte)args[0].ToNumber(); var off = args.Length > 1 ? (int)args[1].ToNumber() : 0; Data[Offset + off] = val; return off + 1; }

    public double WriteUInt16BE(JSValue[] args) { var val = (ushort)args[0].ToNumber(); var off = args.Length > 1 ? (int)args[1].ToNumber() : 0; Data[Offset + off] = (byte)(val >> 8); Data[Offset + off + 1] = (byte)val; return off + 2; }
    public double WriteUInt16LE(JSValue[] args) { var val = (ushort)args[0].ToNumber(); var off = args.Length > 1 ? (int)args[1].ToNumber() : 0; Data[Offset + off] = (byte)val; Data[Offset + off + 1] = (byte)(val >> 8); return off + 2; }

    public double WriteUInt32BE(JSValue[] args) { var val = (uint)args[0].ToNumber(); var off = args.Length > 1 ? (int)args[1].ToNumber() : 0; var b = BitConverter.GetBytes(val); if (BitConverter.IsLittleEndian) Array.Reverse(b); Array.Copy(b, 0, Data, Offset + off, 4); return off + 4; }
    public double WriteUInt32LE(JSValue[] args) { var val = (uint)args[0].ToNumber(); var off = args.Length > 1 ? (int)args[1].ToNumber() : 0; BitConverter.TryWriteBytes(Data.AsSpan(Offset + off), val); return off + 4; }

    public double WriteInt8(JSValue[] args) { var val = (sbyte)args[0].ToNumber(); var off = args.Length > 1 ? (int)args[1].ToNumber() : 0; Data[Offset + off] = (byte)val; return off + 1; }
    public double WriteInt16BE(JSValue[] args) { var val = (short)args[0].ToNumber(); var off = args.Length > 1 ? (int)args[1].ToNumber() : 0; var b = BitConverter.GetBytes(val); if (BitConverter.IsLittleEndian) Array.Reverse(b); Array.Copy(b, 0, Data, Offset + off, 2); return off + 2; }
    public double WriteInt16LE(JSValue[] args) { var val = (short)args[0].ToNumber(); var off = args.Length > 1 ? (int)args[1].ToNumber() : 0; BitConverter.TryWriteBytes(Data.AsSpan(Offset + off), val); return off + 2; }
    public double WriteInt32BE(JSValue[] args) { var val = (int)args[0].ToNumber(); var off = args.Length > 1 ? (int)args[1].ToNumber() : 0; var b = BitConverter.GetBytes(val); if (BitConverter.IsLittleEndian) Array.Reverse(b); Array.Copy(b, 0, Data, Offset + off, 4); return off + 4; }
    public double WriteInt32LE(JSValue[] args) { var val = (int)args[0].ToNumber(); var off = args.Length > 1 ? (int)args[1].ToNumber() : 0; BitConverter.TryWriteBytes(Data.AsSpan(Offset + off), val); return off + 4; }

    public double WriteFloatBE(JSValue[] args) { var val = (float)args[0].ToNumber(); var off = args.Length > 1 ? (int)args[1].ToNumber() : 0; var b = BitConverter.GetBytes(val); if (BitConverter.IsLittleEndian) Array.Reverse(b); Array.Copy(b, 0, Data, Offset + off, 4); return off + 4; }
    public double WriteFloatLE(JSValue[] args) { var val = (float)args[0].ToNumber(); var off = args.Length > 1 ? (int)args[1].ToNumber() : 0; BitConverter.TryWriteBytes(Data.AsSpan(Offset + off), val); return off + 4; }
    public double WriteDoubleBE(JSValue[] args) { var val = args[0].ToNumber(); var off = args.Length > 1 ? (int)args[1].ToNumber() : 0; var b = BitConverter.GetBytes(val); if (BitConverter.IsLittleEndian) Array.Reverse(b); Array.Copy(b, 0, Data, Offset + off, 8); return off + 8; }
    public double WriteDoubleLE(JSValue[] args) { var val = args[0].ToNumber(); var off = args.Length > 1 ? (int)args[1].ToNumber() : 0; BitConverter.TryWriteBytes(Data.AsSpan(Offset + off), val); return off + 8; }

    public double LastIndexOf(JSValue[] args)
    {
        if (args.Length == 0) return -1;
        if (args[0].IsString)
        {
            var searchBytes = Encoding.UTF8.GetBytes(args[0].AsString());
            var fromIdx = args.Length > 1 ? (int)args[1].ToNumber() : Length - searchBytes.Length;
            fromIdx = Math.Min(fromIdx, Length - searchBytes.Length);
            for (var i = fromIdx; i >= 0; i--)
            {
                var match = true;
                for (var j = 0; j < searchBytes.Length; j++)
                    if (Data[Offset + i + j] != searchBytes[j]) { match = false; break; }
                if (match) return i;
            }
            return -1;
        }
        var search = (byte)args[0].ToNumber();
        var from = args.Length > 1 ? (int)args[1].ToNumber() : Length - 1;
        for (var i = from; i >= 0; i--)
            if (Data[Offset + i] == search) return i;
        return -1;
    }

    public NodeBuffer Swap16()
    {
        for (var i = 0; i < Length; i += 2)
            (Data[Offset + i], Data[Offset + i + 1]) = (Data[Offset + i + 1], Data[Offset + i]);
        return this;
    }

    public NodeBuffer Swap32()
    {
        for (var i = 0; i < Length; i += 4)
            Array.Reverse(Data, Offset + i, 4);
        return this;
    }

    public NodeBuffer Swap64()
    {
        for (var i = 0; i < Length; i += 8)
            Array.Reverse(Data, Offset + i, 8);
        return this;
    }

    // === Static methods ===

    public static NodeBuffer From(JSValue[] args)
    {
        if (args.Length == 0) return new NodeBuffer([]);
        var first = args[0];
        if (first.IsString)
        {
            var encoding = args.Length > 1 ? args[1].ToStringJS() : "utf-8";
            return new NodeBuffer(EncodingHelper.Encode(first.AsString(), encoding));
        }
        if (first.AsArray() is { } arr)
        {
            var bytes = new byte[arr.ArrayLength];
            for (var i = 0; i < arr.ArrayLength; i++)
                bytes[i] = (byte)arr.GetIndex(i).ToNumber();
            return new NodeBuffer(bytes);
        }
        // Buffer.from(arrayBuffer, offset, length) shares the memory
        if (first.IsObject && Runtime.Builtins.ArrayBuffer.HasBuffer(first.AsObject()))
        {
            var memory = Runtime.Builtins.ArrayBuffer.GetBuffer(first.AsObject());
            var offset = args.Length > 1 && !args[1].IsUndefined ? (int)args[1].ToNumber() : 0;
            var length = args.Length > 2 && !args[2].IsUndefined ? (int)args[2].ToNumber() : memory.Length - offset;
            if (offset < 0 || length < 0 || offset + length > memory.Length) throw new JSRangeError("\"offset\" is outside of buffer bounds");
            return new NodeBuffer(memory, offset, length);
        }
        // Buffer.from(buffer or typed array): a copy
        if (first.IsObject)
        {
            var backing = Extract(first);
            if (backing != null)
            {
                var copy = new byte[backing.Length];
                Array.Copy(backing.Data, backing.Offset, copy, 0, backing.Length);
                return new NodeBuffer(copy);
            }
        }
        return new NodeBuffer([]);
    }

    public static NodeBuffer Alloc(JSValue[] args)
    {
        var size = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        var buf = new NodeBuffer(new byte[size]);
        if (args.Length > 1)
        {
            var fill = (byte)args[1].ToNumber();
            Array.Fill(buf.Data, fill);
        }
        return buf;
    }

    public static NodeBuffer AllocUnsafe(JSValue[] args) => Alloc(args);

    public static NodeBuffer AllocUnsafeSlow(JSValue[] args) => Alloc(args);

    public static NodeBuffer Concat(JSValue[] args)
    {
        var all = new List<byte>();
        if (args.Length > 0 && args[0].AsArray() is { } buffers)
        {
            for (var i = 0; i < buffers.ArrayLength; i++)
            {
                var item = buffers.GetIndex(i);
                if (item.IsObject)
                {
                    var backing = Extract(item);
                    if (backing != null)
                    {
                        for (var j = 0; j < backing.Length; j++)
                            all.Add(backing.Data[backing.Offset + j]);
                        continue;
                    }
                }
                // Fallback: treat as array of numbers
                if (item.AsArray() is { } arr)
                    for (var j = 0; j < arr.ArrayLength; j++)
                        all.Add((byte)arr.GetIndex(j).ToNumber());
            }
        }
        return new NodeBuffer(all.ToArray());
    }

    public static bool IsBuffer(JSValue[] args)
    {
        if (args.Length == 0) return false;
        if (args[0].IsObject)
            return args[0].AsObject() is NodeBuffer
                || args[0].AsObject().GetInternalSlot<object>("[[Backing]]") is NodeBuffer;
        return false;
    }

    public static bool IsEncoding(string encoding) =>
        encoding.ToLowerInvariant() is "utf-8" or "utf8" or "ascii" or "latin1" or "binary" or "hex" or "base64" or "utf-16le" or "ucs2" or "ucs-2";

    public static double ByteLength(JSValue[] args)
    {
        var str = args.Length > 0 ? args[0].ToStringJS() : "";
        var encoding = args.Length > 1 ? args[1].ToStringJS() : "utf-8";
        return EncodingHelper.Encode(str, encoding).Length;
    }

    [JSExport("compare")]
    public static double CompareStatic(JSValue[] args)
    {
        if (args.Length < 2) return 0;
        var a = Extract(args[0]);
        var b = Extract(args[1]);
        if (a == null || b == null) return 0;
        return a.Compare([args[1]]);
    }
}
