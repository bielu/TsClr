using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
/// The 'buffer' module — re-exports the Buffer constructor.
///   const { Buffer } = require('buffer');
///   Buffer.from("hello")
/// </summary>
[JSExport(Module = "buffer")]
public static class BufferModule
{
    // The Buffer constructor is already available as a global.
    // This module just provides it as a named export for require('buffer').
    [JSExport("Buffer")]
    public static JSValue GetBuffer()
    {
        return Realm.Current.GlobalObject.Get("Buffer");
    }
}
