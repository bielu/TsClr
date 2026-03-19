using System.IO.Compression;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
///   import zlib from 'zlib';
///   const compressed = zlib.gzipSync(Buffer.from("hello"));
///   const decompressed = zlib.gunzipSync(compressed);
///   const deflated = zlib.deflateSync(Buffer.from("hello"));
///   const inflated = zlib.inflateSync(deflated);
/// </summary>
[JSExport(Module = "zlib")]
public static class Zlib
{
    public static NodeBuffer GzipSync(JSValue[] args)
    {
        var data = GetBytes(args);
        using var output = new MemoryStream();
        using (var gz = new GZipStream(output, CompressionLevel.Optimal))
            gz.Write(data);
        return new NodeBuffer(output.ToArray());
    }

    public static NodeBuffer GunzipSync(JSValue[] args)
    {
        var data = GetBytes(args);
        using var input = new MemoryStream(data);
        using var gz = new GZipStream(input, CompressionMode.Decompress);
        using var output = new MemoryStream();
        gz.CopyTo(output);
        return new NodeBuffer(output.ToArray());
    }

    public static NodeBuffer DeflateSync(JSValue[] args)
    {
        var data = GetBytes(args);
        using var output = new MemoryStream();
        using (var deflate = new DeflateStream(output, CompressionLevel.Optimal))
            deflate.Write(data);
        return new NodeBuffer(output.ToArray());
    }

    public static NodeBuffer InflateSync(JSValue[] args)
    {
        var data = GetBytes(args);
        using var input = new MemoryStream(data);
        using var deflate = new DeflateStream(input, CompressionMode.Decompress);
        using var output = new MemoryStream();
        deflate.CopyTo(output);
        return new NodeBuffer(output.ToArray());
    }

    public static NodeBuffer BrotliCompressSync(JSValue[] args)
    {
        var data = GetBytes(args);
        using var output = new MemoryStream();
        using (var br = new BrotliStream(output, CompressionLevel.Optimal))
            br.Write(data);
        return new NodeBuffer(output.ToArray());
    }

    public static NodeBuffer BrotliDecompressSync(JSValue[] args)
    {
        var data = GetBytes(args);
        using var input = new MemoryStream(data);
        using var br = new BrotliStream(input, CompressionMode.Decompress);
        using var output = new MemoryStream();
        br.CopyTo(output);
        return new NodeBuffer(output.ToArray());
    }

    [JSIgnore]
    private static byte[] GetBytes(JSValue[] args)
    {
        if (args.Length == 0) return [];
        var val = args[0];
        // NodeBuffer backing
        if (val.IsObject)
        {
            var backing = val.AsObject().GetInternalSlot<object>("[[Backing]]") as NodeBuffer;
            if (backing != null)
            {
                var result = new byte[backing.Length];
                Array.Copy(backing.Data, backing.Offset, result, 0, backing.Length);
                return result;
            }
        }
        // String input
        if (val.IsString)
            return System.Text.Encoding.UTF8.GetBytes(val.AsString());
        return [];
    }
}
