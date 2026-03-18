using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// JavaScript ArrayBuffer and DataView implementations.
/// </summary>
public static class ArrayBufferConstructor
{
    private const string BufferSlot = "[[ArrayBufferData]]";
    private const string DataViewSlot = "[[DataViewData]]";

    public static void Install(Environment.Realm realm)
    {
        var abProto = new JSObject
        {
            Prototype = realm.ObjectPrototype
        };

        abProto.DefineMethod("slice", (thisArg, args) =>
        {
            var buf = GetBufferOrThrow(thisArg);
            var begin = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            var end = args.Length > 1 ? (int)args[1].ToNumber() : buf.Length;
            if (begin < 0) begin = Math.Max(buf.Length + begin, 0);
            if (end < 0) end = Math.Max(buf.Length + end, 0);
            end = Math.Min(end, buf.Length);
            var len = Math.Max(end - begin, 0);
            var newBuf = new byte[len];
            Array.Copy(buf, begin, newBuf, 0, len);
            return WrapBuffer(Environment.Realm.Current, newBuf);
        });

        var abCtor = new JSFunction(
            (_, args) => CreateArrayBuffer(realm, abProto, args),
            (args, _) => CreateArrayBuffer(realm, abProto, args),
            "ArrayBuffer", 1
        );

        abCtor.DefineMethod("isView", (_, args) =>
        {
            if (args.Length == 0) return JSValue.False;
            return JSValue.FromBool(TypedArrayConstructor.IsTypedArray(args[0]) || IsDataView(args[0]));
        }, 1);

        abCtor.Set("prototype", abProto);
        realm.GlobalObject.Set("ArrayBuffer", abCtor);

        // DataView
        InstallDataView(realm);
    }

    private static JSObject CreateArrayBuffer(Environment.Realm realm, JSObject proto, JSValue[] args)
    {
        var byteLength = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        var buf = new byte[byteLength];
        var obj = realm.CreateObject();
        obj.Prototype = proto;
        obj.SetInternalSlot(BufferSlot, buf);
        obj.DefineOwnProperty("byteLength", PropertyDescriptor.Data(JSNumber.Create(byteLength), writable: false, enumerable: false));
        obj.DefineOwnProperty("$isArrayBuffer", PropertyDescriptor.Data(JSValue.True, writable: false, enumerable: false));
        return obj;
    }

    internal static JSObject WrapBuffer(Environment.Realm realm, byte[] buf)
    {
        var obj = realm.CreateObject();
        obj.SetInternalSlot(BufferSlot, buf);
        obj.DefineOwnProperty("byteLength", PropertyDescriptor.Data(JSNumber.Create(buf.Length), writable: false, enumerable: false));
        obj.DefineOwnProperty("$isArrayBuffer", PropertyDescriptor.Data(JSValue.True, writable: false, enumerable: false));
        return obj;
    }

    internal static bool HasBuffer(JSObject obj) => obj.HasInternalSlot(BufferSlot);
    internal static byte[] GetBuffer(JSObject obj) => obj.GetInternalSlot<byte[]>(BufferSlot)!;

    private static byte[] GetBufferOrThrow(JSValue val)
    {
        if (val.Type == JSType.Object && val.AsObject() is JSObject obj)
        {
            var buf = obj.GetInternalSlot<byte[]>(BufferSlot);
            if (buf != null) return buf;
        }
        throw new JSTypeError("Not an ArrayBuffer");
    }

    // DataView
    internal class DataViewData
    {
        public byte[] Buffer;
        public int ByteOffset;
        public int ByteLength;
        public DataViewData(byte[] buffer, int byteOffset, int byteLength)
        {
            Buffer = buffer;
            ByteOffset = byteOffset;
            ByteLength = byteLength;
        }
    }

    private static bool IsDataView(JSValue val) =>
        val.Type == JSType.Object && val.AsObject() is JSObject obj && obj.HasInternalSlot(DataViewSlot);

    private static void InstallDataView(Environment.Realm realm)
    {
        var dvProto = new JSObject
        {
            Prototype = realm.ObjectPrototype
        };

        // get methods
        InstallDVGet(dvProto, "getInt8", 1, (buf, off, _) => (sbyte)buf[off]);
        InstallDVGet(dvProto, "getUint8", 1, (buf, off, _) => buf[off]);
        InstallDVGet(dvProto, "getInt16", 2, (buf, off, le) =>
            le ? BitConverter.ToInt16(buf, off) : BitConverter.ToInt16(Reverse(buf, off, 2), 0));
        InstallDVGet(dvProto, "getUint16", 2, (buf, off, le) =>
            le ? BitConverter.ToUInt16(buf, off) : BitConverter.ToUInt16(Reverse(buf, off, 2), 0));
        InstallDVGet(dvProto, "getInt32", 4, (buf, off, le) =>
            le ? BitConverter.ToInt32(buf, off) : BitConverter.ToInt32(Reverse(buf, off, 4), 0));
        InstallDVGet(dvProto, "getUint32", 4, (buf, off, le) =>
            le ? BitConverter.ToUInt32(buf, off) : BitConverter.ToUInt32(Reverse(buf, off, 4), 0));
        InstallDVGet(dvProto, "getFloat32", 4, (buf, off, le) =>
            le ? BitConverter.ToSingle(buf, off) : BitConverter.ToSingle(Reverse(buf, off, 4), 0));
        InstallDVGet(dvProto, "getFloat64", 8, (buf, off, le) =>
            le ? BitConverter.ToDouble(buf, off) : BitConverter.ToDouble(Reverse(buf, off, 8), 0));
        InstallDVGet(dvProto, "getBigInt64", 8, (buf, off, le) =>
            le ? BitConverter.ToInt64(buf, off) : BitConverter.ToInt64(Reverse(buf, off, 8), 0));
        InstallDVGet(dvProto, "getBigUint64", 8, (buf, off, le) =>
            (double)(le ? BitConverter.ToUInt64(buf, off) : BitConverter.ToUInt64(Reverse(buf, off, 8), 0)));

        // set methods
        InstallDVSet(dvProto, "setInt8", (buf, off, val, _) => buf[off] = (byte)(sbyte)val);
        InstallDVSet(dvProto, "setUint8", (buf, off, val, _) => buf[off] = (byte)val);
        InstallDVSet(dvProto, "setInt16", (buf, off, val, le) => WriteBytes(buf, off, BitConverter.GetBytes((short)val), 2, le));
        InstallDVSet(dvProto, "setUint16", (buf, off, val, le) => WriteBytes(buf, off, BitConverter.GetBytes((ushort)val), 2, le));
        InstallDVSet(dvProto, "setInt32", (buf, off, val, le) => WriteBytes(buf, off, BitConverter.GetBytes((int)val), 4, le));
        InstallDVSet(dvProto, "setUint32", (buf, off, val, le) => WriteBytes(buf, off, BitConverter.GetBytes((uint)val), 4, le));
        InstallDVSet(dvProto, "setFloat32", (buf, off, val, le) => WriteBytes(buf, off, BitConverter.GetBytes((float)val), 4, le));
        InstallDVSet(dvProto, "setFloat64", (buf, off, val, le) => WriteBytes(buf, off, BitConverter.GetBytes(val), 8, le));
        InstallDVSet(dvProto, "setBigInt64", (buf, off, val, le) => WriteBytes(buf, off, BitConverter.GetBytes((long)val), 8, le));
        InstallDVSet(dvProto, "setBigUint64", (buf, off, val, le) => WriteBytes(buf, off, BitConverter.GetBytes((ulong)val), 8, le));

        var dvCtor = new JSFunction(
            (_, args) => CreateDataView(realm, dvProto, args),
            (args, _) => CreateDataView(realm, dvProto, args),
            "DataView", 1
        );
        dvCtor.Set("prototype", dvProto);
        realm.GlobalObject.Set("DataView", dvCtor);
    }

    private static JSObject CreateDataView(Environment.Realm realm, JSObject proto, JSValue[] args)
    {
        if (args.Length == 0) throw new JSTypeError("DataView requires an ArrayBuffer argument");
        var abObj = (args[0].Type == JSType.Object ? args[0].AsObject() : null) ?? throw new JSTypeError("First argument must be an ArrayBuffer");
        var buf = GetBufferOrThrow(abObj);
        var byteOffset = args.Length > 1 ? (int)args[1].ToNumber() : 0;
        var byteLength = args.Length > 2 ? (int)args[2].ToNumber() : buf.Length - byteOffset;

        var obj = realm.CreateObject();
        obj.Prototype = proto;
        obj.SetInternalSlot(DataViewSlot, new DataViewData(buf, byteOffset, byteLength));
        obj.DefineOwnProperty("byteLength", PropertyDescriptor.Data(JSNumber.Create(byteLength), writable: false, enumerable: false));
        obj.DefineOwnProperty("byteOffset", PropertyDescriptor.Data(JSNumber.Create(byteOffset), writable: false, enumerable: false));
        obj.DefineOwnProperty("buffer", PropertyDescriptor.Data(abObj, writable: false, enumerable: false));
        return obj;
    }

    private static void InstallDVGet(JSObject proto, string name, int size, Func<byte[], int, bool, double> reader)
    {
        proto.DefineMethod(name, (thisArg, args) =>
        {
            var dv = GetDVOrThrow(thisArg);
            var offset = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            var littleEndian = args.Length > 1 && args[1].ToBoolean();
            var actualOffset = dv.ByteOffset + offset;
            if (BitConverter.IsLittleEndian)
                return JSNumber.Create(reader(dv.Buffer, actualOffset, littleEndian));
            else
                return JSNumber.Create(reader(dv.Buffer, actualOffset, !littleEndian));
        });
    }

    private static void InstallDVSet(JSObject proto, string name, Action<byte[], int, double, bool> writer)
    {
        proto.DefineMethod(name, (thisArg, args) =>
        {
            var dv = GetDVOrThrow(thisArg);
            var offset = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            var value = args.Length > 1 ? args[1].ToNumber() : 0;
            var littleEndian = args.Length > 2 && args[2].ToBoolean();
            var actualOffset = dv.ByteOffset + offset;
            if (BitConverter.IsLittleEndian)
                writer(dv.Buffer, actualOffset, value, littleEndian);
            else
                writer(dv.Buffer, actualOffset, value, !littleEndian);
            return JSValue.Undefined;
        });
    }

    private static DataViewData GetDVOrThrow(JSValue val)
    {
        if (val.Type == JSType.Object && val.AsObject() is JSObject obj)
        {
            var dv = obj.GetInternalSlot<DataViewData>(DataViewSlot);
            if (dv != null) return dv;
        }
        throw new JSTypeError("Not a DataView");
    }

    private static byte[] Reverse(byte[] buf, int offset, int count)
    {
        var tmp = new byte[count];
        Array.Copy(buf, offset, tmp, 0, count);
        Array.Reverse(tmp);
        return tmp;
    }

    private static void WriteBytes(byte[] buf, int offset, byte[] bytes, int count, bool littleEndian)
    {
        if (BitConverter.IsLittleEndian != littleEndian)
            Array.Reverse(bytes, 0, count);
        Array.Copy(bytes, 0, buf, offset, count);
    }
}
