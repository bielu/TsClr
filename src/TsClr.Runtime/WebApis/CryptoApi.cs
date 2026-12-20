using System.Security.Cryptography;
using TsClr.Runtime.Async;
using TsClr.Runtime.Builtins;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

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

    // Asking the system for 16 bytes, as a uuid does, costs about as much as asking for a few thousand
    private const int RandomPoolSize = 4096;
    [ThreadStatic] private static byte[]? _randomPool;
    [ThreadStatic] private static int _randomLeft;

    private static void FillRandom(Span<byte> target)
    {
        if (target.Length > RandomPoolSize / 8)
        {
            RandomNumberGenerator.Fill(target);
            return;
        }
        var pool = _randomPool ??= new byte[RandomPoolSize];
        if (_randomLeft < target.Length)
        {
            RandomNumberGenerator.Fill(pool);
            _randomLeft = pool.Length;
        }
        _randomLeft -= target.Length;
        var taken = pool.AsSpan(_randomLeft, target.Length);
        taken.CopyTo(target);
        taken.Clear(); // what was given out does not stay in memory here
    }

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
            FillRandom(data.Buffer.AsSpan(data.ByteOffset, data.Length * data.BytesPerElement));
            return arg;
        }

        // JSArray fallback
        if (obj is JSArray arr)
        {
            var bytes = RandomNumberGenerator.GetBytes(arr.ArrayLength);
            for (var i = 0; i < arr.ArrayLength && i < bytes.Length; i++)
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

            var promise = new JSPromise();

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
            var promise = new JSPromise();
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
            var promise = new JSPromise();
            try
            {
                var key = ExtractBytes(args.Length > 1 ? args[1] : JSValue.Undefined);
                var signature = ExtractBytes(args.Length > 2 ? args[2] : JSValue.Undefined);
                var data = ExtractBytes(args.Length > 3 ? args[3] : JSValue.Undefined);

                using var hmac = new HMACSHA256(key);
                var expected = hmac.ComputeHash(data);
                var valid = signature.Length == expected.Length;
                if (valid)
                    for (var i = 0; i < expected.Length; i++)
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
            if (value.AsArray() is { } arr)
            {
                var bytes = new byte[arr.ArrayLength];
                for (var i = 0; i < arr.ArrayLength; i++)
                    bytes[i] = (byte)arr.GetIndex(i).ToNumber();
                return bytes;
            }
            if (value.Type == JSType.String)
                return System.Text.Encoding.UTF8.GetBytes(value.AsString());
            return [];
        }
    }
}