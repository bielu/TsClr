using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;
using TsClr.Runtime.Globals;

namespace TsClr.Runtime.Node;

/// <summary>
///   Buffer.from("hello")
///   Buffer.from([0x48, 0x65])
///   Buffer.alloc(10)
///   Buffer.concat([buf1, buf2])
/// </summary>
[JSExport("Buffer")]
public static class BufferBinding
{
    public static JSValue From(JSValue[] args)
    {
        if (args.Length == 0) return CreateEmpty();

        var first = args[0];

        // Buffer.from(string, encoding?)
        if (first.Type == JSType.String)
        {
            var str = first.ToStringJS();
            var encoding = args.Length > 1 ? args[1].ToStringJS() : "utf-8";
            var bytes = encoding.ToLowerInvariant() switch
            {
                "base64" => Convert.FromBase64String(str),
                "hex" => Convert.FromHexString(str),
                _ => System.Text.Encoding.UTF8.GetBytes(str),
            };
            return FromBytes(bytes);
        }

        // Buffer.from(array)
        if (first.Type == JSType.Object && first.AsObject() is JSArray arr)
        {
            var bytes = new byte[arr.ArrayLength];
            for (int i = 0; i < arr.ArrayLength; i++)
                bytes[i] = (byte)arr.GetIndex(i).ToNumber();
            return FromBytes(bytes);
        }

        return CreateEmpty();
    }

    public static JSValue Alloc(double size)
    {
        return FromBytes(new byte[(int)size]);
    }

    public static JSValue Concat(JSValue[] args)
    {
        var all = new List<byte>();
        if (args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSArray buffers)
        {
            for (int i = 0; i < buffers.ArrayLength; i++)
            {
                var buf = buffers.GetIndex(i);
                if (buf.Type == JSType.Object && buf.AsObject() is JSArray arr)
                    for (int j = 0; j < arr.ArrayLength; j++)
                        all.Add((byte)arr.GetIndex(j).ToNumber());
            }
        }
        return FromBytes(all.ToArray());
    }

    public static bool IsBuffer(JSValue[] args)
    {
        return args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSArray;
    }

    // === Internal ===

    [JSIgnore]
    public static JSValue FromBytes(byte[] bytes)
    {
        var realm = Realm.Current;
        var arr = realm.CreateArray();
        foreach (var b in bytes)
            arr.Push(JSValue.FromDouble(b));
        arr.Set("length", (double)bytes.Length);

        arr.DefineMethod("toString", (thisArg, args) =>
        {
            var encoding = args.Length > 0 ? args[0].ToStringJS() : "utf-8";
            if (thisArg.Type == JSType.Object && thisArg.AsObject() is JSArray a)
            {
                var byteArr = new byte[a.ArrayLength];
                for (int i = 0; i < a.ArrayLength; i++)
                    byteArr[i] = (byte)a.GetIndex(i).ToNumber();

                return encoding.ToLowerInvariant() switch
                {
                    "base64" => JSValue.FromString(Convert.ToBase64String(byteArr)),
                    "hex" => JSValue.FromString(Convert.ToHexString(byteArr).ToLowerInvariant()),
                    _ => JSValue.FromString(System.Text.Encoding.UTF8.GetString(byteArr)),
                };
            }
            return JSValue.FromString("");
        });

        return JSValue.FromObject(arr);
    }

    private static JSValue CreateEmpty() => JSValue.FromObject(Realm.Current.CreateArray());
}
