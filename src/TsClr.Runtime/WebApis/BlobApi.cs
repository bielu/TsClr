using System.Text;
using TsClr.Runtime;
using TsClr.Runtime.Async;
using TsClr.Runtime.Builtins;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

/// <summary>
/// Blob and File Web APIs.
/// Backed by byte[].
/// </summary>
public static class BlobApi
{
    private static readonly Dictionary<int, BlobData> _blobs = new();

    private class BlobData
    {
        public byte[] Bytes { get; set; } = Array.Empty<byte>();
        public string Type { get; set; } = "";
        public string? Name { get; set; }
        public long LastModified { get; set; }
    }

    public static void Install(Realm realm)
    {
        var blobProto = CreateBlobPrototype(realm);
        var fileProto = CreateFilePrototype(realm, blobProto);

        // Blob constructor
        var blobCtor = new JSFunction(
            (_, args) => CreateBlob(realm, blobProto, args),
            (args, _) => CreateBlob(realm, blobProto, args),
            "Blob", 0
        );
        blobCtor.Set(new JSString("prototype"), blobProto);
        realm.GlobalObject.Set(new JSString("Blob"), blobCtor);

        // File constructor
        var fileCtor = new JSFunction(
            (_, args) => CreateFile(realm, fileProto, args),
            (args, _) => CreateFile(realm, fileProto, args),
            "File", 2
        );
        fileCtor.Set(new JSString("prototype"), fileProto);
        realm.GlobalObject.Set(new JSString("File"), fileCtor);
    }

    private static JSObject CreateBlob(Realm realm, JSObject proto, JSValue[] args)
    {
        var blob = realm.CreateObject();
        blob.Prototype = proto;

        var data = new BlobData();

        // Blob(parts?, options?)
        if (args.Length > 0 && args[0] is JSArray parts)
        {
            var ms = new List<byte>();
            for (int i = 0; i < parts.ArrayLength; i++)
            {
                var part = parts.GetIndex(i);
                if (part is JSObject partObj && _blobs.TryGetValue(partObj.GetHashCode(), out var partData))
                {
                    ms.AddRange(partData.Bytes);
                }
                else
                {
                    ms.AddRange(Encoding.UTF8.GetBytes(part.ToStringJS()));
                }
            }
            data.Bytes = ms.ToArray();
        }

        if (args.Length > 1 && args[1] is JSObject opts)
        {
            var type = opts.Get(new JSString("type"));
            if (!type.IsNullOrUndefined) data.Type = type.ToStringJS();
        }

        _blobs[blob.GetHashCode()] = data;
        blob.DefineOwnProperty("size", PropertyDescriptor.Data(new JSNumber(data.Bytes.Length), writable: false, enumerable: true));
        blob.DefineOwnProperty("type", PropertyDescriptor.Data(new JSString(data.Type), writable: false, enumerable: true));

        return blob;
    }

    private static JSObject CreateFile(Realm realm, JSObject proto, JSValue[] args)
    {
        // File(parts, name, options?)
        var file = realm.CreateObject();
        file.Prototype = proto;

        var data = new BlobData();

        if (args.Length > 0 && args[0] is JSArray parts)
        {
            var ms = new List<byte>();
            for (int i = 0; i < parts.ArrayLength; i++)
            {
                var part = parts.GetIndex(i);
                if (part is JSObject partObj && _blobs.TryGetValue(partObj.GetHashCode(), out var partData))
                    ms.AddRange(partData.Bytes);
                else
                    ms.AddRange(Encoding.UTF8.GetBytes(part.ToStringJS()));
            }
            data.Bytes = ms.ToArray();
        }

        var name = args.Length > 1 ? args[1].ToStringJS() : "";
        data.Name = name;
        data.LastModified = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

        if (args.Length > 2 && args[2] is JSObject opts)
        {
            var type = opts.Get(new JSString("type"));
            if (!type.IsNullOrUndefined) data.Type = type.ToStringJS();
            var lm = opts.Get(new JSString("lastModified"));
            if (!lm.IsNullOrUndefined) data.LastModified = (long)lm.ToNumber();
        }

        _blobs[file.GetHashCode()] = data;
        file.DefineOwnProperty("size", PropertyDescriptor.Data(new JSNumber(data.Bytes.Length), writable: false, enumerable: true));
        file.DefineOwnProperty("type", PropertyDescriptor.Data(new JSString(data.Type), writable: false, enumerable: true));
        file.DefineOwnProperty("name", PropertyDescriptor.Data(new JSString(name), writable: false, enumerable: true));
        file.DefineOwnProperty("lastModified", PropertyDescriptor.Data(new JSNumber(data.LastModified), writable: false, enumerable: true));

        return file;
    }

    private static JSObject CreateBlobPrototype(Realm realm)
    {
        var proto = new JSObject();
        proto.Prototype = realm.ObjectPrototype;

        proto.DefineMethod("text", (thisArg, _) =>
        {
            if (thisArg is JSObject obj && _blobs.TryGetValue(obj.GetHashCode(), out var data))
                return JSPromise.Resolved(new JSString(Encoding.UTF8.GetString(data.Bytes)));
            return JSPromise.Resolved(new JSString(""));
        });

        proto.DefineMethod("arrayBuffer", (thisArg, _) =>
        {
            if (thisArg is JSObject obj && _blobs.TryGetValue(obj.GetHashCode(), out var data))
            {
                var ab = realm.CreateArray();
                foreach (var b in data.Bytes) ab.Push(new JSNumber(b));
                return JSPromise.Resolved(ab);
            }
            return JSPromise.Resolved(JSValue.Undefined);
        });

        proto.DefineMethod("slice", (thisArg, args) =>
        {
            if (thisArg is JSObject obj && _blobs.TryGetValue(obj.GetHashCode(), out var data))
            {
                var start = args.Length > 0 ? (int)args[0].ToNumber() : 0;
                var end = args.Length > 1 ? (int)args[1].ToNumber() : data.Bytes.Length;
                var contentType = args.Length > 2 ? args[2].ToStringJS() : data.Type;

                if (start < 0) start = Math.Max(data.Bytes.Length + start, 0);
                if (end < 0) end = Math.Max(data.Bytes.Length + end, 0);
                end = Math.Min(end, data.Bytes.Length);
                var len = Math.Max(end - start, 0);

                var sliced = new byte[len];
                Array.Copy(data.Bytes, start, sliced, 0, len);

                var sliceBlob = realm.CreateObject();
                sliceBlob.Prototype = proto;
                _blobs[sliceBlob.GetHashCode()] = new BlobData { Bytes = sliced, Type = contentType };
                sliceBlob.DefineOwnProperty("size", PropertyDescriptor.Data(new JSNumber(sliced.Length), writable: false, enumerable: true));
                sliceBlob.DefineOwnProperty("type", PropertyDescriptor.Data(new JSString(contentType), writable: false, enumerable: true));
                return sliceBlob;
            }
            return JSValue.Undefined;
        }, 2);

        proto.DefineMethod("stream", (thisArg, _) =>
        {
            // Return a simple ReadableStream-like object (stub)
            return realm.CreateObject();
        });

        return proto;
    }

    private static JSObject CreateFilePrototype(Realm realm, JSObject blobProto)
    {
        var proto = new JSObject();
        proto.Prototype = blobProto;
        return proto;
    }
}
