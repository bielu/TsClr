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
    private const string BlobSlot = "[[BlobData]]";

    private class BlobData
    {
        public byte[] Bytes { get; set; } = [];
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
        blobCtor.Set("prototype", blobProto);
        realm.GlobalObject.Set("Blob", blobCtor);

        // File constructor
        var fileCtor = new JSFunction(
            (_, args) => CreateFile(realm, fileProto, args),
            (args, _) => CreateFile(realm, fileProto, args),
            "File", 2
        );
        fileCtor.Set("prototype", fileProto);
        realm.GlobalObject.Set("File", fileCtor);
    }

    private static JSObject CreateBlob(Realm realm, JSObject proto, JSValue[] args)
    {
        var blob = realm.CreateObject();
        blob.Prototype = proto;

        var data = new BlobData();

        // Blob(parts?, options?)
        if (args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSArray parts)
        {
            var ms = new List<byte>();
            for (int i = 0; i < parts.ArrayLength; i++)
            {
                var part = parts.GetIndex(i);
                if (part.Type == JSType.Object && part.AsObject() is JSObject partObj)
                {
                    var partData = partObj.GetInternalSlot<BlobData>(BlobSlot);
                    if (partData != null)
                    {
                        ms.AddRange(partData.Bytes);
                    }
                    else
                    {
                        ms.AddRange(Encoding.UTF8.GetBytes(part.ToStringJS()));
                    }
                }
                else
                {
                    ms.AddRange(Encoding.UTF8.GetBytes(part.ToStringJS()));
                }
            }
            data.Bytes = ms.ToArray();
        }

        if (args.Length > 1 && args[1].Type == JSType.Object && args[1].AsObject() is JSObject opts)
        {
            var type = opts.Get("type");
            if (!type.IsNullOrUndefined) data.Type = type.ToStringJS();
        }

        blob.SetInternalSlot(BlobSlot, data);
        blob.DefineOwnProperty("size", PropertyDescriptor.Data(JSNumber.Create(data.Bytes.Length), writable: false, enumerable: true));
        blob.DefineOwnProperty("type", PropertyDescriptor.Data(new JSString(data.Type), writable: false, enumerable: true));

        return blob;
    }

    private static JSObject CreateFile(Realm realm, JSObject proto, JSValue[] args)
    {
        // File(parts, name, options?)
        var file = realm.CreateObject();
        file.Prototype = proto;

        var data = new BlobData();

        if (args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSArray parts)
        {
            var ms = new List<byte>();
            for (int i = 0; i < parts.ArrayLength; i++)
            {
                var part = parts.GetIndex(i);
                if (part.Type == JSType.Object && part.AsObject() is JSObject partObj)
                {
                    var partData = partObj.GetInternalSlot<BlobData>(BlobSlot);
                    if (partData != null)
                        ms.AddRange(partData.Bytes);
                    else
                        ms.AddRange(Encoding.UTF8.GetBytes(part.ToStringJS()));
                }
                else
                {
                    ms.AddRange(Encoding.UTF8.GetBytes(part.ToStringJS()));
                }
            }
            data.Bytes = ms.ToArray();
        }

        var name = args.Length > 1 ? args[1].ToStringJS() : "";
        data.Name = name;
        data.LastModified = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

        if (args.Length > 2 && args[2].Type == JSType.Object && args[2].AsObject() is JSObject opts)
        {
            var type = opts.Get("type");
            if (!type.IsNullOrUndefined) data.Type = type.ToStringJS();
            var lm = opts.Get("lastModified");
            if (!lm.IsNullOrUndefined) data.LastModified = (long)lm.ToNumber();
        }

        file.SetInternalSlot(BlobSlot, data);
        file.DefineOwnProperty("size", PropertyDescriptor.Data(JSNumber.Create(data.Bytes.Length), writable: false, enumerable: true));
        file.DefineOwnProperty("type", PropertyDescriptor.Data(new JSString(data.Type), writable: false, enumerable: true));
        file.DefineOwnProperty("name", PropertyDescriptor.Data(new JSString(name), writable: false, enumerable: true));
        file.DefineOwnProperty("lastModified", PropertyDescriptor.Data(JSNumber.Create(data.LastModified), writable: false, enumerable: true));

        return file;
    }

    private static JSObject CreateBlobPrototype(Realm realm)
    {
        var proto = new JSObject
        {
            Prototype = realm.ObjectPrototype
        };

        proto.DefineMethod("text", (thisArg, _) =>
        {
            if (thisArg.Type == JSType.Object && thisArg.AsObject() is JSObject obj)
            {
                var data = obj.GetInternalSlot<BlobData>(BlobSlot);
                if (data != null)
                    return JSPromise.Resolved(new JSString(Encoding.UTF8.GetString(data.Bytes)));
            }
            return JSPromise.Resolved(new JSString(""));
        });

        proto.DefineMethod("arrayBuffer", (thisArg, _) =>
        {
            if (thisArg.Type == JSType.Object && thisArg.AsObject() is JSObject obj)
            {
                var data = obj.GetInternalSlot<BlobData>(BlobSlot);
                if (data != null)
                {
                    var ab = realm.CreateArray();
                    foreach (var b in data.Bytes) ab.Push(JSNumber.Create(b));
                    return JSPromise.Resolved(ab);
                }
            }
            return JSPromise.Resolved(JSValue.Undefined);
        });

        proto.DefineMethod("slice", (thisArg, args) =>
        {
            if (thisArg.Type == JSType.Object && thisArg.AsObject() is JSObject obj)
            {
                var data = obj.GetInternalSlot<BlobData>(BlobSlot);
                if (data != null)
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
                    sliceBlob.SetInternalSlot(BlobSlot, new BlobData { Bytes = sliced, Type = contentType });
                    sliceBlob.DefineOwnProperty("size", PropertyDescriptor.Data(JSNumber.Create(sliced.Length), writable: false, enumerable: true));
                    sliceBlob.DefineOwnProperty("type", PropertyDescriptor.Data(new JSString(contentType), writable: false, enumerable: true));
                    return sliceBlob;
                }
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
        var proto = new JSObject
        {
            Prototype = blobProto
        };
        return proto;
    }
}
