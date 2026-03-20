using System.IO.Compression;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

/// <summary>
///   const cs = new CompressionStream("gzip");
/// </summary>
[JSExport("CompressionStream")]
public class CompressionStream : JSObject
{
    private readonly string _format;
    private readonly List<byte> _inputChunks = new();
    private bool _readDone;

    public CompressionStream(string format = "gzip") => _format = format;
    public StreamWritable Writable => new(_inputChunks);
    public StreamReadable Readable => new(() =>
    {
        if (_readDone) return null;
        _readDone = true;
        return Compress(_inputChunks.ToArray(), _format);
    });

    private static byte[] Compress(byte[] data, string format)
    {
        using var output = new MemoryStream();
        using (var c = format switch
        {
            "deflate" or "deflate-raw" => (Stream)new DeflateStream(output, CompressionLevel.Optimal),
            _ => new GZipStream(output, CompressionLevel.Optimal),
        }) { c.Write(data); }
        return output.ToArray();
    }
}

/// <summary>
///   const ds = new DecompressionStream("gzip");
/// </summary>
[JSExport("DecompressionStream")]
public class DecompressionStream : JSObject
{
    private readonly string _format;
    private readonly List<byte> _inputChunks = new();
    private bool _readDone;

    public DecompressionStream(string format = "gzip") => _format = format;
    public StreamWritable Writable => new(_inputChunks);
    public StreamReadable Readable => new(() =>
    {
        if (_readDone) return null;
        _readDone = true;
        return Decompress(_inputChunks.ToArray(), _format);
    });

    private static byte[] Decompress(byte[] data, string format)
    {
        using var input = new MemoryStream(data);
        using var d = format switch
        {
            "deflate" or "deflate-raw" => (Stream)new DeflateStream(input, CompressionMode.Decompress),
            _ => new GZipStream(input, CompressionMode.Decompress),
        };
        using var output = new MemoryStream();
        d.CopyTo(output);
        return output.ToArray();
    }
}

[JSExport] public class StreamWritable : JSObject
{
    private readonly List<byte> _chunks;
    internal StreamWritable(List<byte> chunks) => _chunks = chunks;
    public StreamWriter GetWriter() => new(_chunks);
}

[JSExport] public class StreamWriter : JSObject
{
    private readonly List<byte> _chunks;
    internal StreamWriter(List<byte> chunks) => _chunks = chunks;
    public void Write(JSValue[] args)
    {
        if (args.Length > 0 && args[0].AsArray() is { } arr)
            for (int i = 0; i < arr.ArrayLength; i++)
                _chunks.Add((byte)arr.GetIndex(i).ToNumber());
    }
    public void Close() { }
}

[JSExport] public class StreamReadable : JSObject
{
    private readonly Func<byte[]?> _produce;
    internal StreamReadable(Func<byte[]?> produce) => _produce = produce;
    public StreamReader GetReader() => new(_produce);
}

[JSExport] public class StreamReader : JSObject
{
    private readonly Func<byte[]?> _produce;
    internal StreamReader(Func<byte[]?> produce) => _produce = produce;
    public JSValue Read()
    {
        var r = Realm.Current; var result = r.CreateObject(); var chunk = _produce();
        if (chunk != null)
        {
            var arr = r.CreateArray();
            foreach (var b in chunk) arr.Push(JSValue.FromDouble(b));
            result.TsClrSet("value", JSValue.FromObject(arr)); result.TsClrSet("done", JSValue.False);
        }
        else { result.TsClrSet("value", JSValue.Undefined); result.TsClrSet("done", JSValue.True); }
        return JSValue.FromObject(result);
    }
}
