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
        return JSBindingRegistry.Wrap(TsClr.Runtime.Environment.Realm.Current, new NodeBuffer(bytes));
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
            for (int i = 0; i < arr.ArrayLength; i++) keyBytes[i] = (byte)arr.GetIndex(i).ToNumber();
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
        for (int i = 0; i < aStr.Length; i++)
            result |= aStr[i] ^ bStr[i];
        return result == 0;
    }

    [JSExport("hash")]
    public static JSValue Hash(JSValue[] args)
    {
        var algorithm = args.Length > 0 ? args[0].ToStringJS() : "sha256";
        var data = args.Length > 1 ? args[1].ToStringJS() : "";
        var encoding = args.Length > 2 ? args[2].ToStringJS() : "hex";
        return new CryptoHash(algorithm).Update(data).Digest(encoding);
    }

    public static JSValue GetHashes()
    {
        var arr = TsClr.Runtime.Environment.Realm.Current.CreateArray();
        foreach (var h in new[] { "md5", "sha1", "sha256", "sha384", "sha512" })
            arr.Push(JSValue.FromString(h));
        return JSValue.FromObject(arr);
    }
}

/// <summary>
///   const hash = crypto.createHash("sha256");
///   hash.update("hello");
///   hash.digest("hex")  // "2cf24d..."
/// </summary>
[JSExport]
public class CryptoHash
{
    private readonly string _algorithm;
    private readonly List<byte> _data = new();

    internal CryptoHash(string algorithm) => _algorithm = algorithm;

    public CryptoHash Update(string input)
    {
        _data.AddRange(System.Text.Encoding.UTF8.GetBytes(input));
        return this;
    }

    public JSValue Digest(string encoding = "hex")
    {
        using var hasher = _algorithm.ToLowerInvariant() switch
        {
            "md5" => (HashAlgorithm)MD5.Create(),
            "sha1" => SHA1.Create(),
            "sha384" => SHA384.Create(),
            "sha512" => SHA512.Create(),
            _ => SHA256.Create()
        };
        var hashBytes = hasher.ComputeHash(_data.ToArray());

        return encoding switch
        {
            "hex" => JSValue.FromString(Convert.ToHexString(hashBytes).ToLowerInvariant()),
            "base64" => JSValue.FromString(Convert.ToBase64String(hashBytes)),
            _ => JSBindingRegistry.Wrap(TsClr.Runtime.Environment.Realm.Current, new NodeBuffer(hashBytes)),
        };
    }
}

[JSExport]
public class CryptoHmac
{
    private readonly string _algorithm;
    private readonly byte[] _key;
    private readonly List<byte> _data = new();

    internal CryptoHmac(string algorithm, byte[] key) { _algorithm = algorithm; _key = key; }

    public CryptoHmac Update(string input)
    {
        _data.AddRange(System.Text.Encoding.UTF8.GetBytes(input));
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
            _ => JSBindingRegistry.Wrap(TsClr.Runtime.Environment.Realm.Current, new NodeBuffer(hashBytes)),
        };
    }
}
