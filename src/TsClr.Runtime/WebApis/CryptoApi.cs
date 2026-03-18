using System.Security.Cryptography;
using TsClr.Runtime.Async;
using TsClr.Runtime.Builtins;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;
using TsClr.Runtime.Globals;

namespace TsClr.Runtime.WebApis;

/// <summary>
///   crypto.randomUUID()
///   crypto.getRandomValues(typedArray)
///   crypto.subtle.digest("SHA-256", data)
/// </summary>
[JSExport("crypto")]
public static class CryptoBindings
{    
    public static CryptoSubtle Subtle => new();
    public static string RandomUUID() => Guid.NewGuid().ToString();

    public static JSValue GetRandomValues(JSValue[] args)
    {
        if (args.Length == 0) return JSValue.Undefined;
        var arg = args[0];
        if (arg.Type != JSType.Object) return arg;

        var obj = arg.AsObject();

        // TypedArray path
        var data = TypedArrayConstructor.GetData(obj);
        if (data != null)
        {
            var randomBytes = RandomNumberGenerator.GetBytes(data.Length * data.BytesPerElement);
            Array.Copy(randomBytes, 0, data.Buffer, data.ByteOffset, randomBytes.Length);
            return arg;
        }

        // JSArray fallback
        if (obj is JSArray arr)
        {
            var bytes = RandomNumberGenerator.GetBytes(arr.ArrayLength);
            for (int i = 0; i < arr.ArrayLength && i < bytes.Length; i++)
                arr.SetIndex(i, JSValue.FromDouble(bytes[i]));
            return arg;
        }

        return arg;
    }

    /// <summary>
    ///   crypto.subtle.digest("SHA-256", data)
    ///   crypto.subtle.sign(algorithm, key, data)
    ///   crypto.subtle.verify(algorithm, key, signature, data)
    /// </summary>
    [JSExport]
    public class CryptoSubtle
    {
        public JSValue Digest(JSValue[] args)
        {
            var algorithm = args.Length > 0 ? args[0].ToStringJS() : "SHA-256";
            var data = ExtractBytes(args.Length > 1 ? args[1] : JSValue.Undefined);

            var promise = new JSPromise { Prototype = Realm.Current.ObjectPrototype };

            using var hasher = algorithm.ToUpperInvariant().Replace("-", "") switch
            {
                "SHA1" => (HashAlgorithm)SHA1.Create(),
                "SHA384" => SHA384.Create(),
                "SHA512" => SHA512.Create(),
                _ => SHA256.Create()
            };
            var hash = hasher.ComputeHash(data);

            var result = Realm.Current.CreateArray();
            foreach (var b in hash) result.Push(JSValue.FromDouble(b));
            promise.Resolve(JSValue.FromObject(result));
            return JSValue.FromObject(promise);
        }

        public JSValue Sign(JSValue[] args)
        {
            var promise = new JSPromise { Prototype = Realm.Current.ObjectPrototype };
            try
            {
                var key = ExtractBytes(args.Length > 1 ? args[1] : JSValue.Undefined);
                var data = ExtractBytes(args.Length > 2 ? args[2] : JSValue.Undefined);

                using var hmac = new HMACSHA256(key);
                var sig = hmac.ComputeHash(data);

                var result = Realm.Current.CreateArray();
                foreach (var b in sig) result.Push(JSValue.FromDouble(b));
                promise.Resolve(JSValue.FromObject(result));
            }
            catch (Exception ex)
            {
                promise.Reject(JSValue.FromString(ex.Message));
            }
            return JSValue.FromObject(promise);
        }

        public JSValue Verify(JSValue[] args)
        {
            var promise = new JSPromise { Prototype = Realm.Current.ObjectPrototype };
            try
            {
                var key = ExtractBytes(args.Length > 1 ? args[1] : JSValue.Undefined);
                var signature = ExtractBytes(args.Length > 2 ? args[2] : JSValue.Undefined);
                var data = ExtractBytes(args.Length > 3 ? args[3] : JSValue.Undefined);

                using var hmac = new HMACSHA256(key);
                var expected = hmac.ComputeHash(data);
                var valid = signature.Length == expected.Length;
                if (valid)
                    for (int i = 0; i < expected.Length; i++)
                        if (signature[i] != expected[i]) { valid = false; break; }

                promise.Resolve(JSValue.FromBool(valid));
            }
            catch (Exception ex)
            {
                promise.Reject(JSValue.FromString(ex.Message));
            }
            return JSValue.FromObject(promise);
        }

        [JSIgnore]
        internal static byte[] ExtractBytes(JSValue value)
        {
            if (value.Type == JSType.Object && value.AsObject() is JSArray arr)
            {
                var bytes = new byte[arr.ArrayLength];
                for (int i = 0; i < arr.ArrayLength; i++)
                    bytes[i] = (byte)arr.GetIndex(i).ToNumber();
                return bytes;
            }
            if (value.Type == JSType.String)
                return System.Text.Encoding.UTF8.GetBytes(value.AsString());
            return [];
        }
    }
}