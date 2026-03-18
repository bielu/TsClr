using System.Text;
using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// JavaScript TextEncoder and TextDecoder implementations.
/// </summary>
public static class TextEncodingConstructor
{
    public static void Install(Environment.Realm realm)
    {
        // TextEncoder
        var teProto = new JSObject
        {
            Prototype = realm.ObjectPrototype
        };

        teProto.DefineMethod("encode", (thisArg, args) =>
        {
            var str = args.Length > 0 ? args[0].ToStringJS() : "";
            var bytes = Encoding.UTF8.GetBytes(str);
            // Return a Uint8Array
            var arr = new JSValue[] { JSNumber.Create(bytes.Length) };
            var uint8Ctor = realm.GlobalObject.Get("Uint8Array");
            var result = uint8Ctor.Construct(arr);
            // Set the bytes
            if (result.Type == JSType.Object && result.AsObject() is JSObject obj)
            {
                var data = TypedArrayConstructor.GetData(obj);
                if (data != null)
                    Array.Copy(bytes, 0, data.Buffer, data.ByteOffset, bytes.Length);
            }
            return result;
        });

        teProto.DefineMethod("encodeInto", (thisArg, args) =>
        {
            var str = args.Length > 0 ? args[0].ToStringJS() : "";
            var dest = args.Length > 1 ? args[1] : JSValue.Undefined;
            var bytes = Encoding.UTF8.GetBytes(str);
            var data = dest.Type == JSType.Object && dest.AsObject() is JSObject destObj ? TypedArrayConstructor.GetData(destObj) : null;
            int written = 0;
            if (data != null)
            {
                written = Math.Min(bytes.Length, data.Length);
                Array.Copy(bytes, 0, data.Buffer, data.ByteOffset, written);
            }
            var result = realm.CreateObject();
            result.Set("read", str.Length);
            result.Set("written", written);
            return result;
        });

        teProto.DefineOwnProperty("encoding", PropertyDescriptor.Data(new JSString("utf-8"), writable: false, enumerable: true));

        var teCtor = new JSFunction(
            (_, __) =>
            {
                var obj = realm.CreateObject();
                obj.Prototype = teProto;
                return obj;
            },
            (args, _) =>
            {
                var obj = realm.CreateObject();
                obj.Prototype = teProto;
                return obj;
            },
            "TextEncoder", 0
        );
        teCtor.Set("prototype", teProto);
        realm.GlobalObject.Set("TextEncoder", teCtor);

        // TextDecoder
        var tdProto = new JSObject
        {
            Prototype = realm.ObjectPrototype
        };

        tdProto.DefineMethod("decode", (thisArg, args) =>
        {
            if (args.Length == 0) return new JSString("");
            var src = args[0];
            var data = src.Type == JSType.Object && src.AsObject() is JSObject srcObj ? TypedArrayConstructor.GetData(srcObj) : null;
            if (data != null)
            {
                var str = Encoding.UTF8.GetString(data.Buffer, data.ByteOffset, data.Length);
                return new JSString(str);
            }
            // Try ArrayBuffer
            if (src.Type == JSType.Object && src.AsObject() is JSObject abObj && ArrayBufferConstructor.HasBuffer(abObj))
            {
                var buf = ArrayBufferConstructor.GetBuffer(abObj);
                return new JSString(Encoding.UTF8.GetString(buf));
            }
            return new JSString("");
        });

        tdProto.DefineOwnProperty("encoding", PropertyDescriptor.Data(new JSString("utf-8"), writable: false, enumerable: true));

        var tdCtor = new JSFunction(
            (_, args) =>
            {
                var obj = realm.CreateObject();
                obj.Prototype = tdProto;
                return obj;
            },
            (args, _) =>
            {
                var obj = realm.CreateObject();
                obj.Prototype = tdProto;
                return obj;
            },
            "TextDecoder", 0
        );
        tdCtor.Set("prototype", tdProto);
        realm.GlobalObject.Set("TextDecoder", tdCtor);
    }
}
