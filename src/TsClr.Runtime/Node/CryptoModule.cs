using System.Security.Cryptography;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Globals;

namespace TsClr.Runtime.Node;

/// <summary>
///   crypto.randomUUID()
///   crypto.randomBytes(16)
///   crypto.createHash("sha256").update("data").digest("hex")
/// </summary>
[JSExport(Module = "crypto")]
public static class NodeCryptoBindings
{
    public static string RandomUUID() => Guid.NewGuid().ToString();

    public static JSValue RandomBytes(double size)
    {
        var bytes = RandomNumberGenerator.GetBytes((int)size);
        return BufferBinding.FromBytes(bytes);
    }

    public static NodeHash CreateHash(string algorithm = "sha256") => new(algorithm);
}

/// <summary>
///   const hash = crypto.createHash("sha256");
///   hash.update("hello");
///   hash.digest("hex")  // "2cf24d..."
/// </summary>
[JSExport]
public class NodeHash
{
    private readonly string _algorithm;
    private readonly List<byte> _data = new();

    internal NodeHash(string algorithm) => _algorithm = algorithm;

    public NodeHash Update(string input)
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
            _ => BufferBinding.FromBytes(hashBytes),
        };
    }
}
