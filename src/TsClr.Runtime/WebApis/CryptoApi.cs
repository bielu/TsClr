using System.Security.Cryptography;
using TsClr.Runtime;
using TsClr.Runtime.Async;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

public static class CryptoApi
{
    public static void Install(Realm realm)
    {
        var crypto = realm.CreateObject();

        // crypto.getRandomValues(typedArray)
        crypto.DefineMethod("getRandomValues", (_, args) =>
        {
            if (args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSObject obj)
            {
                // Try TypedArray first
                var data = Builtins.TypedArrayConstructor.GetData(obj);
                if (data != null)
                {
                    var randomBytes = RandomNumberGenerator.GetBytes(data.Length * data.BytesPerElement);
                    Array.Copy(randomBytes, 0, data.Buffer, data.ByteOffset, randomBytes.Length);
                    return obj;
                }
                // Fallback to JSArray
                if (args[0].Type == JSType.Object && args[0].AsObject() is JSArray arr)
                {
                    var bytes = RandomNumberGenerator.GetBytes(arr.ArrayLength);
                    for (int i = 0; i < arr.ArrayLength && i < bytes.Length; i++)
                        arr.SetIndex(i, JSNumber.Create(bytes[i]));
                    return arr;
                }
            }
            return args.Length > 0 ? args[0] : JSValue.Undefined;
        }, 1);

        // crypto.randomUUID()
        crypto.DefineMethod("randomUUID", (_, __) =>
            new JSString(Guid.NewGuid().ToString()));

        // crypto.subtle
        var subtle = realm.CreateObject();

        // subtle.digest(algorithm, data)
        subtle.DefineMethod("digest", (_, args) =>
        {
            var algorithm = args.Length > 0 ? args[0].ToStringJS() : "SHA-256";
            var data = ExtractBytes(args.Length > 1 ? args[1] : JSValue.Undefined);

            var promise = new JSPromise
            {
                Prototype = realm.ObjectPrototype
            };

            byte[] hash;
            using (var hasher = algorithm.ToUpperInvariant().Replace("-", "") switch
            {
                "SHA1" => (HashAlgorithm)SHA1.Create(),
                "SHA256" => SHA256.Create(),
                "SHA384" => SHA384.Create(),
                "SHA512" => SHA512.Create(),
                _ => SHA256.Create()
            })
            {
                hash = hasher.ComputeHash(data);
            }

            var result = realm.CreateArray();
            foreach (var b in hash) result.Push(JSNumber.Create(b));
            promise.Resolve(result);
            return promise;
        }, 2);

        // subtle.sign (HMAC)
        subtle.DefineMethod("sign", (_, args) =>
        {
            var promise = new JSPromise
            {
                Prototype = realm.ObjectPrototype
            };

            try
            {
                var algorithm = args.Length > 0 ? args[0] : JSValue.Undefined;
                var key = ExtractBytes(args.Length > 1 ? args[1] : JSValue.Undefined);
                var data = ExtractBytes(args.Length > 2 ? args[2] : JSValue.Undefined);

                using var hmac = new HMACSHA256(key);
                var sig = hmac.ComputeHash(data);

                var result = realm.CreateArray();
                foreach (var b in sig) result.Push(JSNumber.Create(b));
                promise.Resolve(result);
            }
            catch (Exception ex)
            {
                promise.Reject(new JSString(ex.Message));
            }
            return promise;
        }, 3);

        // subtle.verify
        subtle.DefineMethod("verify", (_, args) =>
        {
            var promise = new JSPromise
            {
                Prototype = realm.ObjectPrototype
            };

            try
            {
                var key = ExtractBytes(args.Length > 1 ? args[1] : JSValue.Undefined);
                var signature = ExtractBytes(args.Length > 2 ? args[2] : JSValue.Undefined);
                var data = ExtractBytes(args.Length > 3 ? args[3] : JSValue.Undefined);

                using var hmac = new HMACSHA256(key);
                var expected = hmac.ComputeHash(data);
                var valid = signature.Length == expected.Length;
                if (valid) for (int i = 0; i < expected.Length; i++) if (signature[i] != expected[i]) { valid = false; break; }

                promise.Resolve(JSValue.FromBool(valid));
            }
            catch (Exception ex)
            {
                promise.Reject(new JSString(ex.Message));
            }
            return promise;
        }, 4);

        crypto.Set("subtle", subtle);
        realm.GlobalObject.Set("crypto", crypto);
    }

    private static byte[] ExtractBytes(JSValue value)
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
