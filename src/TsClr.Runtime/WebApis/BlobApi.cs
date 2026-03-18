using System.Text;
using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;
using TsClr.Runtime.Globals;
using Math = System.Math;

namespace TsClr.Runtime.WebApis;

/// <summary>
///   const blob = new Blob(["hello"], { type: "text/plain" });
///   blob.size  // 5
///   blob.text().then(t => console.log(t))  // "hello"
/// </summary>
[JSExport("Blob")]
public class Blob
{
    [JSIgnore] internal byte[] Data { get; }
    [JSIgnore] internal string ContentType { get; }

    public double Size => Data.Length;
    public string Type => ContentType;

    public Blob(JSValue[] args)
    {
        var bytes = new List<byte>();

        if (args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSArray parts)
        {
            for (int i = 0; i < parts.ArrayLength; i++)
            {
                var part = parts.GetIndex(i);
                // Check if part is a wrapped Blob
                if (part.Type == JSType.Object)
                {
                    var backing = part.AsObject().GetInternalSlot<object>("[[Backing]]");
                    if (backing is Blob blob)
                    {
                        bytes.AddRange(blob.Data);
                        continue;
                    }
                }
                bytes.AddRange(Encoding.UTF8.GetBytes(part.ToStringJS()));
            }
        }

        Data = bytes.ToArray();

        var type = "";
        if (args.Length > 1 && args[1].Type == JSType.Object)
        {
            var typeVal = args[1].AsObject().Get("type");
            if (!typeVal.IsNullOrUndefined) type = typeVal.ToStringJS();
        }
        ContentType = type;
    }

    internal Blob(byte[] data, string type)
    {
        Data = data;
        ContentType = type;
    }

    public JSValue Text()
    {
        return JSValue.FromObject(JSPromise.Resolved(JSValue.FromString(Encoding.UTF8.GetString(Data))));
    }

    public JSValue ArrayBuffer()
    {
        var arr = Realm.Current.CreateArray();
        foreach (var b in Data) arr.Push(JSValue.FromDouble(b));
        return JSValue.FromObject(JSPromise.Resolved(JSValue.FromObject(arr)));
    }

    public Blob Slice(JSValue[] args)
    {
        var start = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        var end = args.Length > 1 ? (int)args[1].ToNumber() : Data.Length;
        var contentType = args.Length > 2 ? args[2].ToStringJS() : ContentType;

        if (start < 0) start = Math.Max(Data.Length + start, 0);
        if (end < 0) end = Math.Max(Data.Length + end, 0);
        end = Math.Min(end, Data.Length);
        var len = Math.Max(end - start, 0);

        var sliced = new byte[len];
        Array.Copy(Data, start, sliced, 0, len);
        return new Blob(sliced, contentType);
    }

    public JSValue Stream() => JSValue.FromObject(Realm.Current.CreateObject());
}

/// <summary>
///   const file = new File(["content"], "test.txt", { type: "text/plain" });
///   file.name  // "test.txt"
/// </summary>
[JSExport("File")]
public class FileBlob : Blob
{
    public string Name { get; }
    public double LastModified { get; }

    public FileBlob(JSValue[] args) : base(args.Length > 0 ? [args[0]] : args)
    {
        Name = args.Length > 1 ? args[1].ToStringJS() : "";
        LastModified = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

        if (args.Length > 2 && args[2].Type == JSType.Object)
        {
            var opts = args[2].AsObject();
            var lm = opts.Get("lastModified");
            if (!lm.IsNullOrUndefined) LastModified = lm.ToNumber();
        }
    }
}
