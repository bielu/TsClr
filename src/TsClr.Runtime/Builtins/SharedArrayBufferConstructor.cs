namespace TsClr.Runtime.Builtins;

/// <summary>
/// SharedArrayBuffer — same as ArrayBuffer for MVP.
/// </summary>
public static class SharedArrayBufferConstructor
{
    private static readonly Dictionary<int, byte[]> _buffers = new();

    public static void Install(Environment.Realm realm)
    {
        var proto = new JSObject();
        proto.Prototype = realm.ObjectPrototype;

        proto.DefineMethod("slice", (thisArg, args) =>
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
            return WrapBuffer(realm, proto, newBuf);
        });

        var ctor = new JSFunction(
            (_, args) => CreateSAB(realm, proto, args),
            (args, _) => CreateSAB(realm, proto, args),
            "SharedArrayBuffer", 1
        );

        ctor.Set(new JSString("prototype"), proto);
        realm.GlobalObject.Set(new JSString("SharedArrayBuffer"), ctor);
    }

    private static JSObject CreateSAB(Environment.Realm realm, JSObject proto, JSValue[] args)
    {
        var byteLength = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        var buf = new byte[byteLength];
        return WrapBuffer(realm, proto, buf, byteLength);
    }

    private static JSObject WrapBuffer(Environment.Realm realm, JSObject proto, byte[] buf, int? byteLength = null)
    {
        var obj = realm.CreateObject();
        obj.Prototype = proto;
        _buffers[obj.GetHashCode()] = buf;
        obj.DefineOwnProperty("byteLength", PropertyDescriptor.Data(
            new JSNumber(byteLength ?? buf.Length), writable: false, enumerable: false));
        return obj;
    }

    internal static bool HasBuffer(JSObject obj) => _buffers.ContainsKey(obj.GetHashCode());
    internal static byte[] GetBuffer(JSObject obj) => _buffers[obj.GetHashCode()];

    private static byte[] GetBufferOrThrow(JSValue val)
    {
        if (val is JSObject obj && _buffers.TryGetValue(obj.GetHashCode(), out var buf))
            return buf;
        throw new JSTypeError("Not a SharedArrayBuffer");
    }
}
