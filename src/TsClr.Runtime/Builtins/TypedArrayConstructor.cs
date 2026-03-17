namespace TsClr.Runtime.Builtins;

/// <summary>
/// JavaScript TypedArray implementations backed by .NET arrays.
/// </summary>
public static class TypedArrayConstructor
{
    // Side-channel storage for backing arrays
    private static readonly Dictionary<int, TypedArrayData> _storages = new();

    internal class TypedArrayData
    {
        public byte[] Buffer;
        public int ByteOffset;
        public int Length;
        public int BytesPerElement;
        public string TypeName;

        public TypedArrayData(byte[] buffer, int byteOffset, int length, int bytesPerElement, string typeName)
        {
            Buffer = buffer;
            ByteOffset = byteOffset;
            Length = length;
            BytesPerElement = bytesPerElement;
            TypeName = typeName;
        }
    }

    public static void Install(Environment.Realm realm)
    {
        InstallTypedArray(realm, "Int8Array", 1);
        InstallTypedArray(realm, "Uint8Array", 1);
        InstallTypedArray(realm, "Uint8ClampedArray", 1);
        InstallTypedArray(realm, "Int16Array", 2);
        InstallTypedArray(realm, "Uint16Array", 2);
        InstallTypedArray(realm, "Int32Array", 4);
        InstallTypedArray(realm, "Uint32Array", 4);
        InstallTypedArray(realm, "Float32Array", 4);
        InstallTypedArray(realm, "Float64Array", 8);
        InstallTypedArray(realm, "Float16Array", 2);
        InstallTypedArray(realm, "BigInt64Array", 8);
        InstallTypedArray(realm, "BigUint64Array", 8);
    }

    private static void InstallTypedArray(Environment.Realm realm, string name, int bytesPerElement)
    {
        var proto = new JSObject();
        proto.Prototype = realm.ObjectPrototype;

        InstallPrototypeMethods(proto, name, bytesPerElement);

        var ctor = new JSFunction(
            (_, args) => CreateTypedArray(realm, proto, name, bytesPerElement, args),
            (args, _) => CreateTypedArray(realm, proto, name, bytesPerElement, args),
            name, 1
        );

        ctor.Set(new JSString("BYTES_PER_ELEMENT"), new JSNumber(bytesPerElement));
        ctor.Set(new JSString("prototype"), proto);

        // Uint8Array-specific: fromBase64, fromHex, toBase64, toHex
        if (name == "Uint8Array")
        {
            ctor.DefineMethod("fromBase64", (_, args) =>
            {
                var str = args.Length > 0 ? args[0].ToStringJS() : "";
                byte[] bytes;
                try { bytes = Convert.FromBase64String(str); }
                catch { bytes = Array.Empty<byte>(); }
                var data = new TypedArrayData(bytes, 0, bytes.Length, 1, "Uint8Array");
                return BuildObject(realm, proto, "Uint8Array", 1, data);
            }, 1);

            ctor.DefineMethod("fromHex", (_, args) =>
            {
                var str = args.Length > 0 ? args[0].ToStringJS() : "";
                var bytes = new byte[str.Length / 2];
                for (int i = 0; i < bytes.Length; i++)
                    bytes[i] = Convert.ToByte(str.Substring(i * 2, 2), 16);
                var data = new TypedArrayData(bytes, 0, bytes.Length, 1, "Uint8Array");
                return BuildObject(realm, proto, "Uint8Array", 1, data);
            }, 1);

            proto.DefineMethod("toBase64", (thisArg, _) =>
            {
                var data = GetDataOrThrow(thisArg);
                var segment = new byte[data.Length];
                Array.Copy(data.Buffer, data.ByteOffset, segment, 0, data.Length);
                return new JSString(Convert.ToBase64String(segment));
            }, 0);

            proto.DefineMethod("toHex", (thisArg, _) =>
            {
                var data = GetDataOrThrow(thisArg);
                var sb = new System.Text.StringBuilder(data.Length * 2);
                for (int i = 0; i < data.Length; i++)
                    sb.Append(data.Buffer[data.ByteOffset + i].ToString("x2"));
                return new JSString(sb.ToString());
            }, 0);
        }

        realm.GlobalObject.Set(new JSString(name), ctor);
    }

    private static JSObject CreateTypedArray(Environment.Realm realm, JSObject proto, string name, int bytesPerElement, JSValue[] args)
    {
        byte[] buffer;
        int byteOffset = 0;
        int length;

        if (args.Length == 0 || (args.Length == 1 && args[0].Type == JSType.Number))
        {
            length = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            buffer = new byte[length * bytesPerElement];
        }
        else if (args.Length >= 1 && args[0] is JSObject arrBufObj && ArrayBufferConstructor.HasBuffer(arrBufObj))
        {
            // From ArrayBuffer
            var abBuffer = ArrayBufferConstructor.GetBuffer(arrBufObj);
            byteOffset = args.Length > 1 ? (int)args[1].ToNumber() : 0;
            if (args.Length > 2 && !args[2].IsNullOrUndefined)
                length = (int)args[2].ToNumber();
            else
                length = (abBuffer.Length - byteOffset) / bytesPerElement;
            buffer = abBuffer;
        }
        else if (args.Length >= 1 && args[0] is JSArray srcArr)
        {
            // From regular array
            length = srcArr.ArrayLength;
            buffer = new byte[length * bytesPerElement];
            var data = new TypedArrayData(buffer, 0, length, bytesPerElement, name);
            for (int i = 0; i < length; i++)
                SetElement(data, i, srcArr.GetIndex(i).ToNumber());
            var obj2 = BuildObject(realm, proto, name, bytesPerElement, data);
            return obj2;
        }
        else if (args.Length >= 1 && args[0] is JSObject srcTyped && _storages.ContainsKey(srcTyped.GetHashCode()))
        {
            // From another TypedArray
            var srcData = _storages[srcTyped.GetHashCode()];
            length = srcData.Length;
            buffer = new byte[length * bytesPerElement];
            var data = new TypedArrayData(buffer, 0, length, bytesPerElement, name);
            for (int i = 0; i < length; i++)
                SetElement(data, i, GetElement(srcData, i));
            var obj2 = BuildObject(realm, proto, name, bytesPerElement, data);
            return obj2;
        }
        else
        {
            length = 0;
            buffer = Array.Empty<byte>();
        }

        var tad = new TypedArrayData(buffer, byteOffset, length, bytesPerElement, name);
        return BuildObject(realm, proto, name, bytesPerElement, tad);
    }

    private static JSObject BuildObject(Environment.Realm realm, JSObject proto, string name, int bytesPerElement, TypedArrayData data)
    {
        var obj = realm.CreateObject();
        obj.Prototype = proto;
        _storages[obj.GetHashCode()] = data;

        // length, byteLength, byteOffset as getters
        obj.DefineOwnProperty("length", PropertyDescriptor.Data(new JSNumber(data.Length), writable: false, enumerable: false));
        obj.DefineOwnProperty("byteLength", PropertyDescriptor.Data(new JSNumber(data.Length * bytesPerElement), writable: false, enumerable: false));
        obj.DefineOwnProperty("byteOffset", PropertyDescriptor.Data(new JSNumber(data.ByteOffset), writable: false, enumerable: false));
        obj.DefineOwnProperty("BYTES_PER_ELEMENT", PropertyDescriptor.Data(new JSNumber(bytesPerElement), writable: false, enumerable: false));

        // buffer property — create/wrap an ArrayBuffer
        var abObj = ArrayBufferConstructor.WrapBuffer(realm, data.Buffer);
        obj.DefineOwnProperty("buffer", PropertyDescriptor.Data(abObj, writable: false, enumerable: false));

        // Numeric index access — define accessor properties for each index
        for (int i = 0; i < data.Length; i++)
        {
            var idx = i; // capture
            var capturedData = data;
            obj.DefineOwnProperty(idx.ToString(), new PropertyDescriptor
            {
                Getter = new JSNativeFunction((_, __) => new JSNumber(GetElement(capturedData, idx))),
                Setter = new JSNativeFunction((_, args) =>
                {
                    if (args.Length > 0) SetElement(capturedData, idx, args[0].ToNumber());
                    return JSValue.Undefined;
                }),
                Enumerable = true,
                Configurable = false,
            });
        }

        return obj;
    }

    internal static bool IsTypedArray(JSValue val)
    {
        return val is JSObject obj && _storages.ContainsKey(obj.GetHashCode());
    }

    internal static TypedArrayData? GetData(JSValue val)
    {
        if (val is JSObject obj && _storages.TryGetValue(obj.GetHashCode(), out var data))
            return data;
        return null;
    }

    private static void InstallPrototypeMethods(JSObject proto, string name, int bytesPerElement)
    {
        // Indexed access via set/get on the object — we override Get/Set behavior via prototype methods
        // But since JSObject.Get uses prototype chain, we use forEach pattern

        proto.DefineMethod("set", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            if (args.Length == 0) return JSValue.Undefined;
            var src = args[0];
            var offset = args.Length > 1 ? (int)args[1].ToNumber() : 0;

            if (src is JSArray srcArr)
            {
                for (int i = 0; i < srcArr.ArrayLength; i++)
                    SetElement(data, offset + i, srcArr.GetIndex(i).ToNumber());
            }
            else if (src is JSObject srcObj && _storages.TryGetValue(srcObj.GetHashCode(), out var srcData))
            {
                for (int i = 0; i < srcData.Length; i++)
                    SetElement(data, offset + i, GetElement(srcData, i));
            }
            return JSValue.Undefined;
        });

        proto.DefineMethod("subarray", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            var begin = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            var end = args.Length > 1 ? (int)args[1].ToNumber() : data.Length;
            if (begin < 0) begin = Math.Max(data.Length + begin, 0);
            if (end < 0) end = Math.Max(data.Length + end, 0);
            end = Math.Min(end, data.Length);
            var newLen = Math.Max(end - begin, 0);
            var newOffset = data.ByteOffset + begin * bytesPerElement;
            var realm = Environment.Realm.Current;
            var subData = new TypedArrayData(data.Buffer, newOffset, newLen, bytesPerElement, name);
            var obj = realm.CreateObject();
            obj.Prototype = proto;
            _storages[obj.GetHashCode()] = subData;
            obj.DefineOwnProperty("length", PropertyDescriptor.Data(new JSNumber(newLen), writable: false, enumerable: false));
            obj.DefineOwnProperty("byteLength", PropertyDescriptor.Data(new JSNumber(newLen * bytesPerElement), writable: false, enumerable: false));
            obj.DefineOwnProperty("byteOffset", PropertyDescriptor.Data(new JSNumber(newOffset), writable: false, enumerable: false));
            obj.DefineOwnProperty("BYTES_PER_ELEMENT", PropertyDescriptor.Data(new JSNumber(bytesPerElement), writable: false, enumerable: false));
            var abObj = ArrayBufferConstructor.WrapBuffer(realm, data.Buffer);
            obj.DefineOwnProperty("buffer", PropertyDescriptor.Data(abObj, writable: false, enumerable: false));
            return obj;
        });

        proto.DefineMethod("slice", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            var begin = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            var end = args.Length > 1 ? (int)args[1].ToNumber() : data.Length;
            if (begin < 0) begin = Math.Max(data.Length + begin, 0);
            if (end < 0) end = Math.Max(data.Length + end, 0);
            end = Math.Min(end, data.Length);
            var newLen = Math.Max(end - begin, 0);
            var newBuffer = new byte[newLen * bytesPerElement];
            var newData = new TypedArrayData(newBuffer, 0, newLen, bytesPerElement, name);
            for (int i = 0; i < newLen; i++)
                SetElement(newData, i, GetElement(data, begin + i));
            var realm = Environment.Realm.Current;
            return BuildObject(realm, proto, name, bytesPerElement, newData);
        });

        proto.DefineMethod("fill", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            var value = args.Length > 0 ? args[0].ToNumber() : 0;
            var start = args.Length > 1 ? (int)args[1].ToNumber() : 0;
            var end = args.Length > 2 ? (int)args[2].ToNumber() : data.Length;
            if (start < 0) start = Math.Max(data.Length + start, 0);
            if (end < 0) end = Math.Max(data.Length + end, 0);
            for (int i = start; i < end && i < data.Length; i++)
                SetElement(data, i, value);
            return thisArg;
        });

        proto.DefineMethod("find", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            var cb = args.Length > 0 ? args[0] : JSValue.Undefined;
            for (int i = 0; i < data.Length; i++)
            {
                var val = new JSNumber(GetElement(data, i));
                if (cb.Call(JSValue.Undefined, [val, new JSNumber(i), thisArg]).ToBoolean())
                    return val;
            }
            return JSValue.Undefined;
        });

        proto.DefineMethod("findIndex", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            var cb = args.Length > 0 ? args[0] : JSValue.Undefined;
            for (int i = 0; i < data.Length; i++)
            {
                var val = new JSNumber(GetElement(data, i));
                if (cb.Call(JSValue.Undefined, [val, new JSNumber(i), thisArg]).ToBoolean())
                    return new JSNumber(i);
            }
            return new JSNumber(-1);
        });

        proto.DefineMethod("indexOf", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            var search = args.Length > 0 ? args[0].ToNumber() : 0;
            var from = args.Length > 1 ? (int)args[1].ToNumber() : 0;
            for (int i = from; i < data.Length; i++)
                if (GetElement(data, i) == search) return new JSNumber(i);
            return new JSNumber(-1);
        });

        proto.DefineMethod("includes", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            var search = args.Length > 0 ? args[0].ToNumber() : 0;
            for (int i = 0; i < data.Length; i++)
                if (GetElement(data, i) == search) return JSValue.True;
            return JSValue.False;
        });

        proto.DefineMethod("map", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            var cb = args.Length > 0 ? args[0] : JSValue.Undefined;
            var newBuffer = new byte[data.Length * bytesPerElement];
            var newData = new TypedArrayData(newBuffer, 0, data.Length, bytesPerElement, name);
            for (int i = 0; i < data.Length; i++)
            {
                var val = new JSNumber(GetElement(data, i));
                var result = cb.Call(JSValue.Undefined, [val, new JSNumber(i), thisArg]);
                SetElement(newData, i, result.ToNumber());
            }
            var realm = Environment.Realm.Current;
            return BuildObject(realm, proto, name, bytesPerElement, newData);
        });

        proto.DefineMethod("filter", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            var cb = args.Length > 0 ? args[0] : JSValue.Undefined;
            var results = new List<double>();
            for (int i = 0; i < data.Length; i++)
            {
                var val = GetElement(data, i);
                if (cb.Call(JSValue.Undefined, [new JSNumber(val), new JSNumber(i), thisArg]).ToBoolean())
                    results.Add(val);
            }
            var newBuffer = new byte[results.Count * bytesPerElement];
            var newData = new TypedArrayData(newBuffer, 0, results.Count, bytesPerElement, name);
            for (int i = 0; i < results.Count; i++)
                SetElement(newData, i, results[i]);
            var realm = Environment.Realm.Current;
            return BuildObject(realm, proto, name, bytesPerElement, newData);
        });

        proto.DefineMethod("reduce", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            var cb = args.Length > 0 ? args[0] : JSValue.Undefined;
            JSValue acc;
            int start;
            if (args.Length > 1)
            {
                acc = args[1];
                start = 0;
            }
            else
            {
                if (data.Length == 0) throw new JSTypeError("Reduce of empty typed array with no initial value");
                acc = new JSNumber(GetElement(data, 0));
                start = 1;
            }
            for (int i = start; i < data.Length; i++)
                acc = cb.Call(JSValue.Undefined, [acc, new JSNumber(GetElement(data, i)), new JSNumber(i), thisArg]);
            return acc;
        });

        proto.DefineMethod("forEach", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            var cb = args.Length > 0 ? args[0] : JSValue.Undefined;
            for (int i = 0; i < data.Length; i++)
                cb.Call(JSValue.Undefined, [new JSNumber(GetElement(data, i)), new JSNumber(i), thisArg]);
            return JSValue.Undefined;
        });

        proto.DefineMethod("some", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            var cb = args.Length > 0 ? args[0] : JSValue.Undefined;
            for (int i = 0; i < data.Length; i++)
                if (cb.Call(JSValue.Undefined, [new JSNumber(GetElement(data, i)), new JSNumber(i), thisArg]).ToBoolean())
                    return JSValue.True;
            return JSValue.False;
        });

        proto.DefineMethod("every", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            var cb = args.Length > 0 ? args[0] : JSValue.Undefined;
            for (int i = 0; i < data.Length; i++)
                if (!cb.Call(JSValue.Undefined, [new JSNumber(GetElement(data, i)), new JSNumber(i), thisArg]).ToBoolean())
                    return JSValue.False;
            return JSValue.True;
        });

        proto.DefineMethod("join", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            var sep = args.Length > 0 && !args[0].IsNullOrUndefined ? args[0].ToStringJS() : ",";
            var parts = new string[data.Length];
            for (int i = 0; i < data.Length; i++)
                parts[i] = GetElement(data, i).ToString(System.Globalization.CultureInfo.InvariantCulture);
            // Format like JS: no trailing zeros for integers
            for (int i = 0; i < parts.Length; i++)
            {
                var v = GetElement(data, i);
                if (v == Math.Floor(v) && !double.IsInfinity(v))
                    parts[i] = ((long)v).ToString();
            }
            return new JSString(string.Join(sep, parts));
        });

        proto.DefineMethod("reverse", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            for (int i = 0, j = data.Length - 1; i < j; i++, j--)
            {
                var tmp = GetElement(data, i);
                SetElement(data, i, GetElement(data, j));
                SetElement(data, j, tmp);
            }
            return thisArg;
        });

        proto.DefineMethod("sort", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            var compareFn = args.Length > 0 && args[0].IsCallable ? args[0] : null;
            var arr = new double[data.Length];
            for (int i = 0; i < data.Length; i++)
                arr[i] = GetElement(data, i);

            if (compareFn != null)
            {
                Array.Sort(arr, (a, b) =>
                {
                    var result = compareFn.Call(JSValue.Undefined, [new JSNumber(a), new JSNumber(b)]).ToNumber();
                    return result < 0 ? -1 : result > 0 ? 1 : 0;
                });
            }
            else
            {
                Array.Sort(arr);
            }

            for (int i = 0; i < data.Length; i++)
                SetElement(data, i, arr[i]);
            return thisArg;
        });
    }

    private static TypedArrayData GetDataOrThrow(JSValue val)
    {
        if (val is JSObject obj && _storages.TryGetValue(obj.GetHashCode(), out var data))
            return data;
        throw new JSTypeError("Not a typed array");
    }

    internal static double GetElement(TypedArrayData data, int index)
    {
        var byteIdx = data.ByteOffset + index * data.BytesPerElement;
        return data.TypeName switch
        {
            "Int8Array" => (sbyte)data.Buffer[byteIdx],
            "Uint8Array" or "Uint8ClampedArray" => data.Buffer[byteIdx],
            "Float16Array" => (double)BitConverter.ToHalf(data.Buffer, byteIdx),
            "Int16Array" => BitConverter.ToInt16(data.Buffer, byteIdx),
            "Uint16Array" => BitConverter.ToUInt16(data.Buffer, byteIdx),
            "Int32Array" => BitConverter.ToInt32(data.Buffer, byteIdx),
            "Uint32Array" => BitConverter.ToUInt32(data.Buffer, byteIdx),
            "Float32Array" => BitConverter.ToSingle(data.Buffer, byteIdx),
            "Float64Array" => BitConverter.ToDouble(data.Buffer, byteIdx),
            "BigInt64Array" => BitConverter.ToInt64(data.Buffer, byteIdx),
            "BigUint64Array" => BitConverter.ToUInt64(data.Buffer, byteIdx),
            _ => 0
        };
    }

    internal static void SetElement(TypedArrayData data, int index, double value)
    {
        var byteIdx = data.ByteOffset + index * data.BytesPerElement;
        byte[] bytes;
        switch (data.TypeName)
        {
            case "Int8Array":
                data.Buffer[byteIdx] = (byte)(sbyte)value;
                break;
            case "Uint8Array":
                data.Buffer[byteIdx] = (byte)((int)value & 0xFF);
                break;
            case "Uint8ClampedArray":
                data.Buffer[byteIdx] = (byte)Math.Clamp((int)value, 0, 255);
                break;
            case "Float16Array":
                bytes = BitConverter.GetBytes((Half)value);
                Array.Copy(bytes, 0, data.Buffer, byteIdx, 2);
                break;
            case "Int16Array":
                bytes = BitConverter.GetBytes((short)value);
                Array.Copy(bytes, 0, data.Buffer, byteIdx, 2);
                break;
            case "Uint16Array":
                bytes = BitConverter.GetBytes((ushort)value);
                Array.Copy(bytes, 0, data.Buffer, byteIdx, 2);
                break;
            case "Int32Array":
                bytes = BitConverter.GetBytes((int)value);
                Array.Copy(bytes, 0, data.Buffer, byteIdx, 4);
                break;
            case "Uint32Array":
                bytes = BitConverter.GetBytes((uint)value);
                Array.Copy(bytes, 0, data.Buffer, byteIdx, 4);
                break;
            case "Float32Array":
                bytes = BitConverter.GetBytes((float)value);
                Array.Copy(bytes, 0, data.Buffer, byteIdx, 4);
                break;
            case "Float64Array":
                bytes = BitConverter.GetBytes(value);
                Array.Copy(bytes, 0, data.Buffer, byteIdx, 8);
                break;
            case "BigInt64Array":
                bytes = BitConverter.GetBytes((long)value);
                Array.Copy(bytes, 0, data.Buffer, byteIdx, 8);
                break;
            case "BigUint64Array":
                bytes = BitConverter.GetBytes((ulong)value);
                Array.Copy(bytes, 0, data.Buffer, byteIdx, 8);
                break;
        }
    }
}
