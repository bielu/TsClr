using TsClr.Runtime;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

public static class EncodingGlobals
{
    public static void Install(Realm realm)
    {
        realm.GlobalObject.DefineMethod("atob", (_, args) =>
        {
            var encoded = args.Length > 0 ? args[0].ToStringJS() : "";
            try
            {
                var bytes = Convert.FromBase64String(encoded);
                // atob returns a "binary string" — each byte as a char
                return new JSString(new string(bytes.Select(b => (char)b).ToArray()));
            }
            catch
            {
                throw new JSException(new JSString("Failed to execute 'atob': The string is not correctly encoded."));
            }
        }, 1);

        realm.GlobalObject.DefineMethod("btoa", (_, args) =>
        {
            var data = args.Length > 0 ? args[0].ToStringJS() : "";
            try
            {
                // btoa takes a "binary string" — each char must be 0-255
                var bytes = data.Select(c =>
                {
                    if (c > 255) throw new InvalidOperationException();
                    return (byte)c;
                }).ToArray();
                return new JSString(Convert.ToBase64String(bytes));
            }
            catch
            {
                throw new JSException(new JSString("Failed to execute 'btoa': The string contains characters outside of the Latin1 range."));
            }
        }, 1);
    }
}
