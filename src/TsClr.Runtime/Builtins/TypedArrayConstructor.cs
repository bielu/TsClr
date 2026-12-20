using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// JavaScript TypedArray implementations backed by .NET arrays.
/// </summary>
public partial class TypedArrayConstructor : ICreatePrototype
{
    private const string SlotName = "[[TypedArrayData]]";

    internal class TypedArrayData(byte[] buffer, int byteOffset, int length, int bytesPerElement, string typeName)
    {
        public byte[] Buffer = buffer;
        public int ByteOffset = byteOffset;
        public int Length = length;
        public int BytesPerElement = bytesPerElement;
        public string TypeName = typeName;
        /// <summary>Elements of the 64-bit integer arrays are BigInts; a double cannot hold them</summary>
        public bool IsBig => TypeName is "BigInt64Array" or "BigUint64Array";
    }

    public static void Register(Environment.Realm realm)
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
        var proto = new JSObject
        {
            Prototype = realm.ObjectPrototype
        };

        InstallPrototypeMethods(proto, name, bytesPerElement);

        var ctor = new JSFunction(
            (_, args) => CreateTypedArray(realm, proto, name, bytesPerElement, args),
            (args, _) => CreateTypedArray(realm, proto, name, bytesPerElement, args),
            name, 1
        );

        ctor.TsClrSet("BYTES_PER_ELEMENT", bytesPerElement);
        ctor.TsClrSet("prototype", proto);

        // TypedArray.of and TypedArray.from, as Array has them
        ctor.DefineMethod("of", (_, args) =>
        {
            var items = realm.CreateArray();
            foreach (var arg in args) items.Push(arg);
            return JSValue.FromObject(CreateTypedArray(realm, proto, name, bytesPerElement, [JSValue.FromObject(items)]));
        }, 0);

        ctor.DefineMethod("from", (thisArg, args) =>
            JSValue.FromObject(CreateTypedArray(realm, proto, name, bytesPerElement, [ArrayPrototype.From(thisArg, args)])), 1);

        // Uint8Array-specific: fromBase64, fromHex, toBase64, toHex
        if (name == "Uint8Array")
        {
            ctor.DefineMethod("fromBase64", (_, args) =>
                FromBase64Impl(realm, proto, args), 1);

            ctor.DefineMethod("fromHex", (_, args) =>
                FromHexImpl(realm, proto, args), 1);

            proto.DefineMethod("toBase64", ToBase64Impl, 0);
            proto.DefineMethod("toHex", ToHexImpl, 0);
        }

        realm.GlobalObject.TsClrSet(name, ctor);
    }

    private static JSObject CreateTypedArray(Environment.Realm realm, JSObject proto, string name, int bytesPerElement, JSValue[] args)
    {
        byte[] buffer;
        var byteOffset = 0;
        int length;

        if (args.Length == 0 || args is [{ Type: JSType.Number } _])
        {
            length = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            buffer = new byte[length * bytesPerElement];
        }
        else if (args is [{ Type: JSType.Object } _, ..] && args[0].AsObject() is JSObject arrBufObj && ArrayBuffer.HasBuffer(arrBufObj))
        {
            // From ArrayBuffer
            var abBuffer = ArrayBuffer.GetBuffer(arrBufObj);
            byteOffset = args.Length > 1 ? (int)args[1].ToNumber() : 0;
            if (args.Length > 2 && !args[2].IsNullOrUndefined)
                length = (int)args[2].ToNumber();
            else
                length = (abBuffer.Length - byteOffset) / bytesPerElement;
            buffer = abBuffer;
        }
        else if (args.Length >= 1 && args[0].AsArray() is { } srcArr)
        {
            // From regular array
            length = srcArr.ArrayLength;
            buffer = new byte[length * bytesPerElement];
            var data = new TypedArrayData(buffer, 0, length, bytesPerElement, name);
            for (var i = 0; i < length; i++)
                SetValue(data, i, srcArr.GetIndex(i));
            return BuildObject(realm, proto, name, bytesPerElement, data);
        }
        else if (args is [{ Type: JSType.Object } _, ..] && args[0].AsObject() is JSObject srcTyped && srcTyped.HasInternalSlot(SlotName))
        {
            // From another TypedArray
            var srcData = srcTyped.GetInternalSlot<TypedArrayData>(SlotName)!;
            length = srcData.Length;
            buffer = new byte[length * bytesPerElement];
            var data = new TypedArrayData(buffer, 0, length, bytesPerElement, name);
            for (var i = 0; i < length; i++)
                SetValue(data, i, GetValue(srcData, i));
            return BuildObject(realm, proto, name, bytesPerElement, data);
        }
        else
        {
            length = 0;
            buffer = [];
        }

        var tad = new TypedArrayData(buffer, byteOffset, length, bytesPerElement, name);
        return BuildObject(realm, proto, name, bytesPerElement, tad);
    }

    private static JSObject BuildObject(Environment.Realm realm, JSObject proto, string name, int bytesPerElement, TypedArrayData data)
    {
        var obj = new TypedArrayObject(data) { Prototype = proto };
        obj.SetInternalSlot(SlotName, data);

        // length, byteLength, byteOffset as getters
        obj.DefineOwnProperty("length", PropertyDescriptor.Data(JSNumber.Create(data.Length), writable: false, enumerable: false));
        obj.DefineOwnProperty("byteLength", PropertyDescriptor.Data(JSNumber.Create(data.Length * bytesPerElement), writable: false, enumerable: false));
        obj.DefineOwnProperty("byteOffset", PropertyDescriptor.Data(JSNumber.Create(data.ByteOffset), writable: false, enumerable: false));
        obj.DefineOwnProperty("BYTES_PER_ELEMENT", PropertyDescriptor.Data(JSNumber.Create(bytesPerElement), writable: false, enumerable: false));

        // Most arrays are never asked for their buffer
        obj.DefineOwnProperty("buffer", PropertyDescriptor.Lazy(data, static d => ArrayBuffer.WrapBuffer(Environment.Realm.Current, ((TypedArrayData)d).Buffer),
            writable: false, enumerable: false, configurable: true));

        return obj;
    }

    /// <summary>Makes an object a view of bytes, as the arrays of `new Uint8Array` are: what reads those reads it too</summary>
    public static void MakeView(JSObject obj, byte[] buffer, int byteOffset, int length) =>
        obj.SetInternalSlot(SlotName, new TypedArrayData(buffer, byteOffset, length, 1, "Uint8Array"));

    /// <summary>The bytes a typed array, a Buffer or an ArrayBuffer has, not a copy of them</summary>
    public static bool TryGetBytes(JSValue value, out ArraySegment<byte> bytes)
    {
        bytes = default;
        if (GetData(value) is { } data) bytes = new(data.Buffer, data.ByteOffset, data.Length * data.BytesPerElement);
        else if (value.IsObject && ArrayBuffer.HasBuffer(value.AsObject())) bytes = new(ArrayBuffer.GetBuffer(value.AsObject()));
        else return false;
        return true;
    }

    internal static bool IsTypedArray(JSValue val)
    {
        return val.Type == JSType.Object && val.AsObject() is JSObject obj && obj.HasInternalSlot(SlotName);
    }

    internal static TypedArrayData? GetData(JSValue val)
    {
        if (val.Type == JSType.Object && val.AsObject() is JSObject obj)
            return obj.GetInternalSlot<TypedArrayData>(SlotName);
        return null;
    }

    private static void InstallPrototypeMethods(JSObject proto, string name, int bytesPerElement)
    {
        proto.DefineOwnProperty(JSSymbol.ToStringTag.PropertyKey, PropertyDescriptor.Data(JSValue.FromString(name), writable: false, enumerable: false, configurable: true));
        proto.DefineMethod("set", SetImpl);

        proto.DefineMethod("subarray", (thisArg, args) =>
            SubarrayImpl(thisArg, args, proto, name, bytesPerElement));

        proto.DefineMethod("slice", (thisArg, args) =>
            SliceImpl(thisArg, args, proto, name, bytesPerElement));

        proto.DefineMethod("fill", FillImpl);
        proto.DefineMethod("find", FindImpl);
        proto.DefineMethod("findIndex", FindIndexImpl);
        proto.DefineMethod("indexOf", IndexOfImpl);
        proto.DefineMethod("includes", IncludesImpl);

        proto.DefineMethod("map", (thisArg, args) =>
            MapImpl(thisArg, args, proto, name, bytesPerElement));

        proto.DefineMethod("filter", (thisArg, args) =>
            FilterImpl(thisArg, args, proto, name, bytesPerElement));

        proto.DefineMethod("reduce", ReduceImpl);
        proto.DefineMethod("forEach", ForEachImpl);
        proto.DefineMethod("some", SomeImpl);
        proto.DefineMethod("every", EveryImpl);
        proto.DefineMethod("join", JoinImpl);
        proto.DefineMethod("reverse", ReverseImpl);
        InstallCopiesAndSearches(proto, name, bytesPerElement);
        proto.DefineMethod("sort", SortImpl);
        proto.DefineMethod("at", (thisArg, args) =>
        {
            var data = GetDataOrThrow(thisArg);
            var index = args.Length > 0 && args[0].ToNumber() is var n && !double.IsNaN(n) ? (int)n : 0;
            if (index < 0) index += data.Length;
            return index >= 0 && index < data.Length ? GetValue(data, index) : JSValue.Undefined;
        }, 1);
        var values = new JSNativeFunction((thisArg, _) => Iterate(thisArg, GetValue), "values");
        proto.DefineOwnProperty("values", PropertyDescriptor.Data(JSValue.FromObject(values), writable: true, enumerable: false, configurable: true));
        proto.DefineOwnProperty(JSSymbol.Iterator.PropertyKey, PropertyDescriptor.Data(JSValue.FromObject(values), writable: true, enumerable: false, configurable: true));
        proto.DefineMethod("keys", (thisArg, _) => Iterate(thisArg, (_, i) => JSNumber.Create(i)));
        proto.DefineMethod("entries", (thisArg, _) => Iterate(thisArg, (data, i) =>
            JSValue.FromObject(Environment.Realm.Current.CreateArray([JSNumber.Create(i), GetValue(data, i)]))));
    }

    // --- Standalone static methods (no closure over proto/name/bytesPerElement) ---

    private static JSValue Iterate(JSValue thisArg, Func<TypedArrayData, int, JSValue> item)
    {
        var data = GetDataOrThrow(thisArg);
        return IteratorHelpers.CreateIterator(Environment.Realm.Current, Enumerable.Range(0, data.Length).ToList(), i => item(data, i));
    }

    private static JSValue SetImpl(JSValue thisArg, JSValue[] args)
    {
        var data = GetDataOrThrow(thisArg);
        if (args.Length == 0) return JSValue.Undefined;
        var src = args[0];
        var offset = args.Length > 1 ? (int)args[1].ToNumber() : 0;

        if (src.AsArray() is { } srcArr)
        {
            for (var i = 0; i < srcArr.ArrayLength; i++)
                SetValue(data, offset + i, srcArr.GetIndex(i));
        }
        else if (src.Type == JSType.Object && src.AsObject() is JSObject srcObj && srcObj.HasInternalSlot(SlotName))
        {
            var srcData = srcObj.GetInternalSlot<TypedArrayData>(SlotName)!;
            if (offset < 0 || offset + srcData.Length > data.Length) throw new JSRangeError("offset is out of bounds");
            if (srcData.TypeName == data.TypeName)
            {
                // At once, and right also where both are views of the same bytes
                Buffer.BlockCopy(srcData.Buffer, srcData.ByteOffset, data.Buffer, data.ByteOffset + offset * data.BytesPerElement, srcData.Length * data.BytesPerElement);
                return JSValue.Undefined;
            }
            for (var i = 0; i < srcData.Length; i++)
                SetValue(data, offset + i, GetValue(srcData, i));
        }
        return JSValue.Undefined;
    }

    private static JSValue FillImpl(JSValue thisArg, JSValue[] args)
    {
        var data = GetDataOrThrow(thisArg);
        var value = args.Length > 0 ? args[0] : JSValue.Undefined;
        var start = args.Length > 1 ? (int)args[1].ToNumber() : 0;
        var end = args.Length > 2 ? (int)args[2].ToNumber() : data.Length;
        if (start < 0) start = Math.Max(data.Length + start, 0);
        if (end < 0) end = Math.Max(data.Length + end, 0);
        for (var i = start; i < end && i < data.Length; i++)
            SetValue(data, i, value);
        return thisArg;
    }

    private static JSValue FindImpl(JSValue thisArg, JSValue[] args)
    {
        var data = GetDataOrThrow(thisArg);
        var cb = args.Length > 0 ? args[0] : JSValue.Undefined;
        for (var i = 0; i < data.Length; i++)
        {
            var val = GetValue(data, i);
            if (cb.Call(JSValue.Undefined, val, JSNumber.Create(i), thisArg).ToBoolean())
                return val;
        }
        return JSValue.Undefined;
    }

    private static JSValue FindIndexImpl(JSValue thisArg, JSValue[] args)
    {
        var data = GetDataOrThrow(thisArg);
        var cb = args.Length > 0 ? args[0] : JSValue.Undefined;
        for (var i = 0; i < data.Length; i++)
        {
            var val = GetValue(data, i);
            if (cb.Call(JSValue.Undefined, val, JSNumber.Create(i), thisArg).ToBoolean())
                return JSNumber.Create(i);
        }
        return JSNumber.Create(-1);
    }

    private static JSValue IndexOfImpl(JSValue thisArg, JSValue[] args)
    {
        var data = GetDataOrThrow(thisArg);
        var search = args.Length > 0 ? args[0] : JSValue.Undefined;
        var from = args.Length > 1 ? (int)args[1].ToNumber() : 0;
        for (var i = from; i < data.Length; i++)
            if (Operations.JSRuntime.StrictEquals(GetValue(data, i), search)) return JSNumber.Create(i);
        return JSNumber.Create(-1);
    }

    private static JSValue IncludesImpl(JSValue thisArg, JSValue[] args)
    {
        var data = GetDataOrThrow(thisArg);
        var search = args.Length > 0 ? args[0] : JSValue.Undefined;
        for (var i = 0; i < data.Length; i++)
            if (JSValueEqualityComparer.Instance.Equals(GetValue(data, i), search)) return JSValue.True;
        return JSValue.False;
    }

    private static JSValue ReduceImpl(JSValue thisArg, JSValue[] args)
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
            acc = GetValue(data, 0);
            start = 1;
        }
        for (var i = start; i < data.Length; i++)
            acc = cb.Call(JSValue.Undefined, [acc, GetValue(data, i), JSNumber.Create(i), thisArg]);
        return acc;
    }

    private static JSValue ForEachImpl(JSValue thisArg, JSValue[] args)
    {
        var data = GetDataOrThrow(thisArg);
        var cb = args.Length > 0 ? args[0] : JSValue.Undefined;
        for (var i = 0; i < data.Length; i++)
            cb.Call(JSValue.Undefined, GetValue(data, i), JSNumber.Create(i), thisArg);
        return JSValue.Undefined;
    }

    private static JSValue SomeImpl(JSValue thisArg, JSValue[] args)
    {
        var data = GetDataOrThrow(thisArg);
        var cb = args.Length > 0 ? args[0] : JSValue.Undefined;
        for (var i = 0; i < data.Length; i++)
            if (cb.Call(JSValue.Undefined, GetValue(data, i), JSNumber.Create(i), thisArg).ToBoolean())
                return JSValue.True;
        return JSValue.False;
    }

    private static JSValue EveryImpl(JSValue thisArg, JSValue[] args)
    {
        var data = GetDataOrThrow(thisArg);
        var cb = args.Length > 0 ? args[0] : JSValue.Undefined;
        for (var i = 0; i < data.Length; i++)
            if (!cb.Call(JSValue.Undefined, GetValue(data, i), JSNumber.Create(i), thisArg).ToBoolean())
                return JSValue.False;
        return JSValue.True;
    }

    private static JSValue JoinImpl(JSValue thisArg, JSValue[] args)
    {
        var data = GetDataOrThrow(thisArg);
        var sep = args.Length > 0 && !args[0].IsNullOrUndefined ? args[0].ToStringJS() : ",";
        if (data.IsBig) return new JSString(string.Join(sep, Enumerable.Range(0, data.Length).Select(i => GetValue(data, i).ToStringJS())));
        var parts = new string[data.Length];
        for (var i = 0; i < data.Length; i++)
            parts[i] = GetElement(data, i).ToString(System.Globalization.CultureInfo.InvariantCulture);
        // Format like JS: no trailing zeros for integers
        for (var i = 0; i < parts.Length; i++)
        {
            var v = GetElement(data, i);
            if (v == Math.Floor(v) && !double.IsInfinity(v))
                parts[i] = ((long)v).ToString();
        }
        return new JSString(string.Join(sep, parts));
    }

    private static JSValue ReverseImpl(JSValue thisArg, JSValue[] args)
    {
        var data = GetDataOrThrow(thisArg);
        for (int i = 0, j = data.Length - 1; i < j; i++, j--)
        {
            var tmp = GetValue(data, i);
            SetValue(data, i, GetValue(data, j));
            SetValue(data, j, tmp);
        }
        return thisArg;
    }

    private static JSValue SortImpl(JSValue thisArg, JSValue[] args)
    {
        var data = GetDataOrThrow(thisArg);
        var compareFn = args.Length > 0 && args[0].IsCallable ? (JSValue?)args[0] : null;
        if (data.IsBig)
        {
            var values = Enumerable.Range(0, data.Length).Select(i => GetValue(data, i)).ToArray();
            Array.Sort(values, (a, b) => compareFn != null
                ? Math.Sign(compareFn.Value.Call(JSValue.Undefined, a, b).ToNumber())
                : JSBigInt.LessThan(a.AsBigInt(), b.AsBigInt()) ? -1 : JSBigInt.LessThan(b.AsBigInt(), a.AsBigInt()) ? 1 : 0);
            for (var i = 0; i < data.Length; i++) SetValue(data, i, values[i]);
            return thisArg;
        }
        var arr = new double[data.Length];
        for (var i = 0; i < data.Length; i++)
            arr[i] = GetElement(data, i);

        if (compareFn != null)
        {
            Array.Sort(arr, (a, b) =>
            {
                var result = compareFn.Value.Call(JSValue.Undefined, JSValue.FromDouble(a), JSValue.FromDouble(b)).ToNumber();
                return result < 0 ? -1 : result > 0 ? 1 : 0;
            });
        }
        else
        {
            Array.Sort(arr);
        }

        for (var i = 0; i < data.Length; i++)
            SetElement(data, i, arr[i]);
        return thisArg;
    }

    // --- Methods needing proto/name/bytesPerElement (called via thin adapter lambdas) ---

    private static JSValue SubarrayImpl(JSValue thisArg, JSValue[] args, JSObject proto, string name, int bytesPerElement)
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
        return BuildObject(realm, proto, name, bytesPerElement, subData);
    }

    private static JSValue SliceImpl(JSValue thisArg, JSValue[] args, JSObject proto, string name, int bytesPerElement)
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
        for (var i = 0; i < newLen; i++)
            SetValue(newData, i, GetValue(data, begin + i));
        var realm = Environment.Realm.Current;
        return BuildObject(realm, proto, name, bytesPerElement, newData);
    }

    private static JSValue MapImpl(JSValue thisArg, JSValue[] args, JSObject proto, string name, int bytesPerElement)
    {
        var data = GetDataOrThrow(thisArg);
        var cb = args.Length > 0 ? args[0] : JSValue.Undefined;
        var newBuffer = new byte[data.Length * bytesPerElement];
        var newData = new TypedArrayData(newBuffer, 0, data.Length, bytesPerElement, name);
        for (var i = 0; i < data.Length; i++)
        {
            var val = GetValue(data, i);
            var result = cb.Call(JSValue.Undefined, val, JSNumber.Create(i), thisArg);
            SetValue(newData, i, result);
        }
        var realm = Environment.Realm.Current;
        return BuildObject(realm, proto, name, bytesPerElement, newData);
    }

    private static JSValue FilterImpl(JSValue thisArg, JSValue[] args, JSObject proto, string name, int bytesPerElement)
    {
        var data = GetDataOrThrow(thisArg);
        var cb = args.Length > 0 ? args[0] : JSValue.Undefined;
        var results = new List<JSValue>();
        for (var i = 0; i < data.Length; i++)
        {
            var val = GetValue(data, i);
            if (cb.Call(JSValue.Undefined, val, JSNumber.Create(i), thisArg).ToBoolean())
                results.Add(val);
        }
        var newBuffer = new byte[results.Count * bytesPerElement];
        var newData = new TypedArrayData(newBuffer, 0, results.Count, bytesPerElement, name);
        for (var i = 0; i < results.Count; i++)
            SetValue(newData, i, results[i]);
        var realm = Environment.Realm.Current;
        return BuildObject(realm, proto, name, bytesPerElement, newData);
    }

    // --- Uint8Array-specific static methods ---

    private static JSValue FromBase64Impl(Environment.Realm realm, JSObject proto, JSValue[] args)
    {
        var str = args.Length > 0 ? args[0].ToStringJS() : "";
        byte[] bytes;
        try { bytes = Convert.FromBase64String(str); }
        catch { bytes = []; }
        var data = new TypedArrayData(bytes, 0, bytes.Length, 1, "Uint8Array");
        return BuildObject(realm, proto, "Uint8Array", 1, data);
    }

    private static JSValue FromHexImpl(Environment.Realm realm, JSObject proto, JSValue[] args)
    {
        var str = args.Length > 0 ? args[0].ToStringJS() : "";
        var bytes = new byte[str.Length / 2];
        for (var i = 0; i < bytes.Length; i++)
            bytes[i] = Convert.ToByte(str.Substring(i * 2, 2), 16);
        var data = new TypedArrayData(bytes, 0, bytes.Length, 1, "Uint8Array");
        return BuildObject(realm, proto, "Uint8Array", 1, data);
    }

    private static JSValue ToBase64Impl(JSValue thisArg, JSValue[] _)
    {
        var data = GetDataOrThrow(thisArg);
        var segment = new byte[data.Length];
        Array.Copy(data.Buffer, data.ByteOffset, segment, 0, data.Length);
        return new JSString(Convert.ToBase64String(segment));
    }

    private static JSValue ToHexImpl(JSValue thisArg, JSValue[] _)
    {
        var data = GetDataOrThrow(thisArg);
        var sb = new System.Text.StringBuilder(data.Length * 2);
        for (var i = 0; i < data.Length; i++)
            sb.Append(data.Buffer[data.ByteOffset + i].ToString("x2"));
        return new JSString(sb.ToString());
    }

    // --- Core helpers ---

    private static TypedArrayData GetDataOrThrow(JSValue val)
    {
        if (val.Type == JSType.Object && val.AsObject() is JSObject obj)
        {
            var data = obj.GetInternalSlot<TypedArrayData>(SlotName);
            if (data != null) return data;
        }
        throw new JSTypeError("Not a typed array");
    }

    /// <summary>An element as scripts see it: a number, or a BigInt</summary>
    internal static JSValue GetValue(TypedArrayData data, int index)
    {
        if (!data.IsBig) return JSNumber.Create(GetElement(data, index));
        var at = data.ByteOffset + index * 8;
        return JSValue.FromBigInt(new JSBigInt(data.TypeName == "BigInt64Array" ? BitConverter.ToInt64(data.Buffer, at) : BitConverter.ToUInt64(data.Buffer, at)));
    }

    internal static void SetValue(TypedArrayData data, int index, JSValue value)
    {
        if (!data.IsBig) { SetElement(data, index, value.ToNumber()); return; }
        if (value.Type != JSType.BigInt) throw new JSTypeError($"Cannot convert {value.ToStringJS()} to a BigInt");
        BitConverter.TryWriteBytes(data.Buffer.AsSpan(data.ByteOffset + index * 8), value.AsBigInt().Low64Bits());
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
                data.Buffer[byteIdx] = (byte)Operations.JSRuntime.ToInt32(value);
                break;
            case "Uint8Array":
                data.Buffer[byteIdx] = (byte)Operations.JSRuntime.ToInt32(value);
                break;
            case "Uint8ClampedArray":
                data.Buffer[byteIdx] = double.IsNaN(value) ? (byte)0 : (byte)Math.Round(Math.Clamp(value, 0, 255), MidpointRounding.ToEven);
                break;
            case "Float16Array":
                bytes = BitConverter.GetBytes((Half)value);
                Array.Copy(bytes, 0, data.Buffer, byteIdx, 2);
                break;
            case "Int16Array":
                bytes = BitConverter.GetBytes((short)Operations.JSRuntime.ToInt32(value));
                Array.Copy(bytes, 0, data.Buffer, byteIdx, 2);
                break;
            case "Uint16Array":
                bytes = BitConverter.GetBytes((ushort)Operations.JSRuntime.ToInt32(value));
                Array.Copy(bytes, 0, data.Buffer, byteIdx, 2);
                break;
            case "Int32Array":
                bytes = BitConverter.GetBytes(Operations.JSRuntime.ToInt32(value));
                Array.Copy(bytes, 0, data.Buffer, byteIdx, 4);
                break;
            case "Uint32Array":
                bytes = BitConverter.GetBytes((uint)Operations.JSRuntime.ToInt32(value));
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
