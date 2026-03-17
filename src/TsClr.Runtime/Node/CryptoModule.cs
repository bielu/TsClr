using System.Security.Cryptography;
using TsClr.Runtime;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Node;

public static class CryptoModule
{
    public static JSObject Create()
    {
        var crypto = Realm.Current.CreateObject();

        crypto.DefineMethod("randomUUID", (_, __) =>
            new JSString(Guid.NewGuid().ToString()));

        crypto.DefineMethod("randomBytes", (_, args) =>
        {
            var size = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            var bytes = RandomNumberGenerator.GetBytes(size);
            return FsModule.BufferFromBytes(bytes);
        }, 1);

        crypto.DefineMethod("createHash", (_, args) =>
        {
            var algorithm = args.Length > 0 ? args[0].ToStringJS() : "sha256";
            return CreateHashObject(algorithm);
        }, 1);

        return crypto;
    }

    private static JSValue CreateHashObject(string algorithm)
    {
        var realm = Realm.Current;
        var hash = realm.CreateObject();
        var data = new List<byte>();

        hash.DefineMethod("update", (thisArg, args) =>
        {
            if (args.Length > 0)
            {
                var input = args[0].ToStringJS();
                data.AddRange(System.Text.Encoding.UTF8.GetBytes(input));
            }
            return thisArg;
        }, 1);

        hash.DefineMethod("digest", (_, args) =>
        {
            var encoding = args.Length > 0 ? args[0].ToStringJS() : "hex";
            byte[] hashBytes;
            using (var hasher = algorithm.ToLowerInvariant() switch
            {
                "md5" => (HashAlgorithm)MD5.Create(),
                "sha1" => SHA1.Create(),
                "sha256" => SHA256.Create(),
                "sha384" => SHA384.Create(),
                "sha512" => SHA512.Create(),
                _ => SHA256.Create()
            })
            {
                hashBytes = hasher.ComputeHash(data.ToArray());
            }

            return encoding switch
            {
                "hex" => new JSString(Convert.ToHexString(hashBytes).ToLowerInvariant()),
                "base64" => new JSString(Convert.ToBase64String(hashBytes)),
                _ => FsModule.BufferFromBytes(hashBytes),
            };
        }, 0);

        return hash;
    }
}
