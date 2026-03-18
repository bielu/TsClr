using System.IO.Compression;
using TsClr.Runtime;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

public static class CompressionApi
{
    public static void Install(Realm realm)
    {
        // CompressionStream
        var compCtor = new JSFunction(
            (_, args) => CreateCompressionStream(realm, args),
            (args, _) => CreateCompressionStream(realm, args),
            "CompressionStream", 1
        );
        realm.GlobalObject.Set("CompressionStream", compCtor);

        // DecompressionStream
        var decompCtor = new JSFunction(
            (_, args) => CreateDecompressionStream(realm, args),
            (args, _) => CreateDecompressionStream(realm, args),
            "DecompressionStream", 1
        );
        realm.GlobalObject.Set("DecompressionStream", decompCtor);
    }

    private static JSObject CreateCompressionStream(Realm realm, JSValue[] args)
    {
        var format = args.Length > 0 ? args[0].ToStringJS() : "gzip";
        var obj = realm.CreateObject();
        var inputChunks = new List<byte>();

        // Simplified: collect all input, compress on close
        var writable = realm.CreateObject();
        var writer = realm.CreateObject();
        writer.DefineMethod("write", (_, wArgs) =>
        {
            if (wArgs.Length <= 0 || !(wArgs[0].Type == JSType.Object && wArgs[0].AsObject() is JSArray arr))
            {
                return JSValue.Undefined;
            }

            for (int i = 0; i < arr.ArrayLength; i++)
            {
                inputChunks.Add((byte)arr.GetIndex(i).ToNumber());
            }
            
            return JSValue.Undefined;
        });
        writer.DefineMethod("close", (_, __) => JSValue.Undefined);
        writable.DefineMethod("getWriter", (_, __) => writer);
        obj.Set("writable", writable);

        var readable = realm.CreateObject();
        var reader = realm.CreateObject();
        var readDone = false;
        reader.DefineMethod("read", (_, __) =>
        {
            var result = realm.CreateObject();
            if (!readDone)
            {
                var compressed = Compress(inputChunks.ToArray(), format);
                var arr = realm.CreateArray();
                foreach (var b in compressed) arr.Push(JSNumber.Create(b));
                result.Set("value", arr);
                result.Set("done", JSValue.False);
                readDone = true;
            }
            else
            {
                result.Set("value", JSValue.Undefined);
                result.Set("done", JSValue.True);
            }
            return result;
        });
        readable.DefineMethod("getReader", (_, __) => reader);
        obj.Set("readable", readable);

        return obj;
    }

    private static JSObject CreateDecompressionStream(Realm realm, JSValue[] args)
    {
        var format = args.Length > 0 ? args[0].ToStringJS() : "gzip";
        var obj = realm.CreateObject();
        var inputChunks = new List<byte>();

        var writable = realm.CreateObject();
        var writer = realm.CreateObject();
        writer.DefineMethod("write", (_, wArgs) =>
        {
            if (wArgs.Length > 0 && wArgs[0].Type == JSType.Object && wArgs[0].AsObject() is JSArray arr)
                for (int i = 0; i < arr.ArrayLength; i++)
                    inputChunks.Add((byte)arr.GetIndex(i).ToNumber());
            return JSValue.Undefined;
        });
        writer.DefineMethod("close", (_, __) => JSValue.Undefined);
        writable.DefineMethod("getWriter", (_, __) => writer);
        obj.Set("writable", writable);

        var readable = realm.CreateObject();
        var reader = realm.CreateObject();
        var readDone = false;
        reader.DefineMethod("read", (_, __) =>
        {
            var result = realm.CreateObject();
            if (!readDone)
            {
                var decompressed = Decompress(inputChunks.ToArray(), format);
                var arr = realm.CreateArray();
                foreach (var b in decompressed) arr.Push(JSNumber.Create(b));
                result.Set("value", arr);
                result.Set("done", JSValue.False);
                readDone = true;
            }
            else
            {
                result.Set("value", JSValue.Undefined);
                result.Set("done", JSValue.True);
            }
            return result;
        });
        readable.DefineMethod("getReader", (_, __) => reader);
        obj.Set("readable", readable);

        return obj;
    }

    private static byte[] Compress(byte[] data, string format)
    {
        using var output = new MemoryStream();
        using (var compressor = format switch
        {
            "deflate" => (Stream)new DeflateStream(output, CompressionLevel.Optimal),
            "deflate-raw" => new DeflateStream(output, CompressionLevel.Optimal),
            _ => new GZipStream(output, CompressionLevel.Optimal),
        })
        {
            compressor.Write(data);
        }
        return output.ToArray();
    }

    private static byte[] Decompress(byte[] data, string format)
    {
        using var input = new MemoryStream(data);
        using var decompressor = format switch
        {
            "deflate" or "deflate-raw" => (Stream)new DeflateStream(input, CompressionMode.Decompress),
            _ => new GZipStream(input, CompressionMode.Decompress),
        };
        using var output = new MemoryStream();
        decompressor.CopyTo(output);
        return output.ToArray();
    }
}
