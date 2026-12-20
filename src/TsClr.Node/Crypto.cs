using System.Security.Cryptography;
using TsClr.Runtime.CilBinding;

namespace TsClr.Node;

/// <summary>
///   crypto.randomUUID()
///   crypto.randomBytes(16)
///   crypto.createHash("sha256").update("data").digest("hex")
/// </summary>
[JSExport(Module = "crypto")]
public static class Crypto
{
    public static string RandomUUID() => Guid.NewGuid().ToString();

    public static JSValue RandomBytes(double size)
    {
        var bytes = RandomNumberGenerator.GetBytes((int)size);
        return JSValue.FromObject(new NodeBuffer(bytes));
    }

    public static CryptoHash CreateHash(string algorithm = "sha256") => new(algorithm);

    public static double RandomInt(JSValue[] args)
    {
        var min = 0;
        var max = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        if (args.Length > 1) { min = max; max = (int)args[1].ToNumber(); }
        return RandomNumberGenerator.GetInt32(min, max);
    }

    public static CryptoHmac CreateHmac(JSValue[] args)
    {
        var algorithm = args.Length > 0 ? args[0].ToStringJS() : "sha256";
        var key = args.Length > 1 ? args[1] : JSValue.Undefined;
        byte[] keyBytes;
        if (key.IsString)
            keyBytes = System.Text.Encoding.UTF8.GetBytes(key.AsString());
        else if (key.IsObject && key.AsObject() is JSArray arr)
        {
            keyBytes = new byte[arr.ArrayLength];
            for (var i = 0; i < arr.ArrayLength; i++) keyBytes[i] = (byte)arr.GetIndex(i).ToNumber();
        }
        else
            keyBytes = System.Text.Encoding.UTF8.GetBytes(key.ToStringJS());
        return new CryptoHmac(algorithm, keyBytes);
    }

    public static bool TimingSafeEqual(JSValue[] args)
    {
        // Simple implementation — compare byte by byte with constant time
        var a = args.Length > 0 ? args[0] : JSValue.Undefined;
        var b = args.Length > 1 ? args[1] : JSValue.Undefined;
        var aStr = a.ToStringJS();
        var bStr = b.ToStringJS();
        if (aStr.Length != bStr.Length) return false;
        var result = 0;
        for (var i = 0; i < aStr.Length; i++)
            result |= aStr[i] ^ bStr[i];
        return result == 0;
    }

    [JSExport("hash")]
    public static JSValue Hash(JSValue[] args)
    {
        var algorithm = args.Length > 0 ? args[0].ToStringJS() : "sha256";
        var encoding = args.Length > 2 ? args[2].ToStringJS() : "hex";
        return new CryptoHash(algorithm).Update(args.Length > 1 ? [args[1]] : []).Digest(encoding);
    }

    public static JSValue GetHashes()
    {
        var arr = Runtime.Environment.Realm.Current.CreateArray();
        foreach (var h in new[] { "md5", "sha1", "sha256", "sha384", "sha512" })
            arr.Push(JSValue.FromString(h));
        return JSValue.FromObject(arr);
    }

    public static CryptoCipher CreateCipheriv(JSValue[] args)
    {
        var algorithm = args.Length > 0 ? args[0].ToStringJS() : "";
        var key = GetBytes(args, 1);
        var iv = GetBytes(args, 2);
        return new CryptoCipher(algorithm, key, iv, encrypt: true);
    }

    public static CryptoCipher CreateDecipheriv(JSValue[] args)
    {
        var algorithm = args.Length > 0 ? args[0].ToStringJS() : "";
        var key = GetBytes(args, 1);
        var iv = GetBytes(args, 2);
        return new CryptoCipher(algorithm, key, iv, encrypt: false);
    }

    public static NodeBuffer Pbkdf2Sync(JSValue[] args)
    {
        var password = args.Length > 0 ? args[0].ToStringJS() : "";
        var salt = args.Length > 1 ? args[1].ToStringJS() : "";
        var iterations = args.Length > 2 ? (int)args[2].ToNumber() : 10000;
        var keylen = args.Length > 3 ? (int)args[3].ToNumber() : 32;
        var digest = args.Length > 4 ? args[4].ToStringJS() : "sha256";

        var hashName = digest switch
        {
            "sha1" => HashAlgorithmName.SHA1,
            "sha384" => HashAlgorithmName.SHA384,
            "sha512" => HashAlgorithmName.SHA512,
            _ => HashAlgorithmName.SHA256
        };

        var saltBytes = System.Text.Encoding.UTF8.GetBytes(salt);
        using var pbkdf2 = new Rfc2898DeriveBytes(password, saltBytes, iterations, hashName);
        return new NodeBuffer(pbkdf2.GetBytes(keylen));
    }

    public static NodeBuffer ScryptSync(JSValue[] args)
    {
        var password = GetBytes(args, 0);
        var salt = GetBytes(args, 1);
        var keylen = args.Length > 2 ? (int)args[2].ToNumber() : 32;
        // .NET doesn't have a built-in scrypt — use PBKDF2 as fallback
        // Real scrypt would need a third-party library
        using var pbkdf2 = new Rfc2898DeriveBytes(password, salt, 16384, HashAlgorithmName.SHA256);
        return new NodeBuffer(pbkdf2.GetBytes(keylen));
    }

    public static JSValue GetCiphers()
    {
        var arr = Runtime.Environment.Realm.Current.CreateArray();
        foreach (var c in new[] { "aes-128-cbc", "aes-192-cbc", "aes-256-cbc", "aes-128-gcm", "aes-256-gcm", "aes-128-ctr", "aes-256-ctr" })
            arr.Push(JSValue.FromString(c));
        return arr;
    }

    [JSIgnore]
    private static byte[] GetBytes(JSValue[] args, int index)
    {
        if (args.Length <= index) return [];
        var val = args[index];
        if (val.IsString) return System.Text.Encoding.UTF8.GetBytes(val.AsString());
        var backing = NodeBuffer.Extract(val);
        if (backing != null)
        {
            var result = new byte[backing.Length];
            Array.Copy(backing.Data, backing.Offset, result, 0, backing.Length);
            return result;
        }
        return System.Text.Encoding.UTF8.GetBytes(val.ToStringJS());
    }
}

/// <summary>
///   const hash = crypto.createHash("sha256");
///   hash.update("hello");
///   hash.digest("hex")  // "2cf24d..."
/// </summary>
[JSExport]
public class CryptoHash : JSObject
{
    private readonly string _algorithm;
    private readonly List<byte> _data = new();

    internal CryptoHash(string algorithm) => _algorithm = algorithm;

    /// <summary>Text in an encoding (UTF-8 if none is given), or bytes: a Buffer or any other view of them</summary>
    public CryptoHash Update(JSValue[] args)
    {
        _data.AddRange(CryptoCipher.GetInputBytes(args));
        return this;
    }

    public JSValue Digest(string encoding = "hex")
    {
        // The one-shot functions: an object of the platform's hash for each digest costs more than a short hash
        var data = System.Runtime.InteropServices.CollectionsMarshal.AsSpan(_data);
        var hashBytes = _algorithm.ToLowerInvariant() switch
        {
            "md5" => MD5.HashData(data),
            "sha1" => SHA1.HashData(data),
            "sha384" => SHA384.HashData(data),
            "sha512" => SHA512.HashData(data),
            _ => SHA256.HashData(data)
        };

        return encoding switch
        {
            "hex" => JSValue.FromString(Convert.ToHexString(hashBytes).ToLowerInvariant()),
            "base64" => JSValue.FromString(Convert.ToBase64String(hashBytes)),
            _ => JSValue.FromObject(new NodeBuffer(hashBytes)),
        };
    }
}

[JSExport]
public class CryptoHmac : JSObject
{
    private readonly string _algorithm;
    private readonly byte[] _key;
    private readonly List<byte> _data = new();

    internal CryptoHmac(string algorithm, byte[] key) { _algorithm = algorithm; _key = key; }

    public CryptoHmac Update(JSValue[] args)
    {
        _data.AddRange(CryptoCipher.GetInputBytes(args));
        return this;
    }

    public JSValue Digest(string encoding = "hex")
    {
        using var hmac = _algorithm.ToLowerInvariant() switch
        {
            "md5" => (HMAC)new HMACMD5(_key),
            "sha1" => new HMACSHA1(_key),
            "sha384" => new HMACSHA384(_key),
            "sha512" => new HMACSHA512(_key),
            _ => new HMACSHA256(_key)
        };
        var hashBytes = hmac.ComputeHash(_data.ToArray());
        return encoding switch
        {
            "hex" => JSValue.FromString(Convert.ToHexString(hashBytes).ToLowerInvariant()),
            "base64" => JSValue.FromString(Convert.ToBase64String(hashBytes)),
            _ => JSValue.FromObject(new NodeBuffer(hashBytes)),
        };
    }
}

[JSExport]
public class CryptoCipher : JSObject
{
    private readonly Aes _aes;
    private readonly ICryptoTransform _transform;
    private readonly List<byte> _data = new();
    private readonly bool _isEncrypt;

    internal CryptoCipher(string algorithm, byte[] key, byte[] iv, bool encrypt)
    {
        _isEncrypt = encrypt;
        _aes = Aes.Create();
        _aes.Key = key;
        _aes.IV = iv;
        _aes.Mode = algorithm.Contains("cbc") ? CipherMode.CBC
            : algorithm.Contains("ecb") ? CipherMode.ECB
            : CipherMode.CBC;
        _aes.Padding = PaddingMode.PKCS7;
        _transform = encrypt ? _aes.CreateEncryptor() : _aes.CreateDecryptor();
    }

    public JSValue Update(JSValue[] args)
    {
        var input = GetInputBytes(args);
        _data.AddRange(input);
        // If output encoding is specified (3rd arg for string input, 2nd for buffer input), return encoded string
        var outputEncoding = args is [_, _, { IsString: true } _, ..] ? args[2].ToStringJS() :
                             args is [{ IsString: false } _, { IsString: true } _, ..] ? args[1].ToStringJS() : null;
        if (outputEncoding != null)
        {
            // Process accumulated data through the transform in streaming fashion
            // For update, we don't finalize - just return empty for now and accumulate
            return JSValue.FromString("");
        }
        return JSValue.FromObject(this);
    }

    [JSExport("final")]
    public JSValue Final(JSValue[] args)
    {
        var encoding = args.Length > 0 ? args[0].ToStringJS() : "buffer";
        var result = _transform.TransformFinalBlock(_data.ToArray(), 0, _data.Count);
        _transform.Dispose();
        _aes.Dispose();
        if (encoding == "hex")
            return JSValue.FromString(Convert.ToHexString(result).ToLowerInvariant());
        if (encoding == "base64")
            return JSValue.FromString(Convert.ToBase64String(result));
        if (encoding is "utf8" or "utf-8")
            return JSValue.FromString(System.Text.Encoding.UTF8.GetString(result));
        return JSValue.FromObject(new NodeBuffer(result));
    }

    [JSIgnore]
    internal static byte[] GetInputBytes(JSValue[] args)
    {
        if (args.Length == 0) return [];
        var val = args[0];
        if (val.IsString)
        {
            var encoding = args.Length > 1 ? args[1].ToStringJS() : "utf-8";
            return EncodingHelper.Encode(val.AsString(), encoding);
        }
        var backing = NodeBuffer.Extract(val);
        if (backing != null)
        {
            var result = new byte[backing.Length];
            Array.Copy(backing.Data, backing.Offset, result, 0, backing.Length);
            return result;
        }
        return System.Text.Encoding.UTF8.GetBytes(val.ToStringJS());
    }
}
