using TsClr.Runtime;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Node;

/// <summary>
/// Node.js global `Buffer` class.
/// Simplified implementation using JSArray of numbers.
/// A proper implementation would use Uint8Array.
/// </summary>
public static class BufferGlobal
{
    public static void Install(Realm realm)
    {
        var ctor = new JSFunction(
            (_, args) => FromArgs(args),
            (args, _) => FromArgs(args),
            "Buffer", 1
        );

        ctor.DefineMethod("from", (_, args) =>
        {
            if (args.Length == 0) return realm.CreateArray();
            var first = args[0];

            // Buffer.from(string, encoding?)
            if (first.Type == JSType.String)
            {
                var str = first.ToStringJS();
                var encoding = args.Length > 1 ? args[1].ToStringJS() : "utf-8";
                var enc = encoding.ToLowerInvariant() switch
                {
                    "base64" => Convert.FromBase64String(str),
                    "hex" => Convert.FromHexString(str),
                    _ => System.Text.Encoding.UTF8.GetBytes(str),
                };
                return FromBytes(enc);
            }

            // Buffer.from(array)
            if (first.Type == JSType.Object && first.AsObject() is JSArray arr)
            {
                var result = realm.CreateArray();
                for (int i = 0; i < arr.ArrayLength; i++)
                    result.Push(JSNumber.Create((byte)arr.GetIndex(i).ToNumber()));
                result.Set("length", (double)arr.ArrayLength);
                return result;
            }

            return realm.CreateArray();
        }, 1);

        ctor.DefineMethod("alloc", (_, args) =>
        {
            var size = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            var result = realm.CreateArray();
            for (int i = 0; i < size; i++)
                result.Push(JSNumber.Zero);
            result.Set("length", (double)size);
            return result;
        }, 1);

        ctor.DefineMethod("concat", (_, args) =>
        {
            var result = realm.CreateArray();
            if (args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSArray buffers)
            {
                for (int i = 0; i < buffers.ArrayLength; i++)
                {
                    var buf = buffers.GetIndex(i);
                    if (buf.Type == JSType.Object && buf.AsObject() is JSArray arr)
                    {
                        for (int j = 0; j < arr.ArrayLength; j++)
                            result.Push(arr.GetIndex(j));
                    }
                }
            }
            result.Set("length", (double)result.ArrayLength);
            return result;
        }, 1);

        ctor.DefineMethod("isBuffer", (_, args) =>
        {
            // Simplified check
            return JSValue.FromBool(args.Length > 0 && (args[0].Type == JSType.Object && args[0].AsObject() is JSArray));
        }, 1);

        realm.GlobalObject.Set("Buffer", ctor);
    }

    private static JSValue FromArgs(JSValue[] args)
    {
        if (args.Length > 0 && args[0].Type == JSType.Number)
        {
            // Buffer(size) — deprecated but common
            var size = (int)args[0].ToNumber();
            var result = Realm.Current.CreateArray();
            for (int i = 0; i < size; i++)
                result.Push(JSNumber.Zero);
            result.Set("length", (double)size);
            return result;
        }
        return Realm.Current.CreateArray();
    }

    internal static JSValue FromBytes(byte[] bytes)
    {
        var realm = Realm.Current;
        var arr = realm.CreateArray();
        foreach (var b in bytes)
            arr.Push(JSNumber.Create(b));
        arr.Set("length", (double)bytes.Length);

        // Add toString method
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
                    "base64" => new JSString(Convert.ToBase64String(byteArr)),
                    "hex" => new JSString(Convert.ToHexString(byteArr).ToLowerInvariant()),
                    _ => new JSString(System.Text.Encoding.UTF8.GetString(byteArr)),
                };
            }
            return new JSString("");
        });

        return arr;
    }
}
