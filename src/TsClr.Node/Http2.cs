using TsClr.Runtime.CilBinding;

namespace TsClr.Node;

/// <summary>
/// Minimal http2 module stub.
/// Reference: https://nodejs.org/api/http2.html
/// Provides enough for frameworks to detect http2 support.
/// </summary>
[JSExport(Module = "http2")]
public static class Http2
{
    [JSExport("constants")]
    public static JSValue Constants
    {
        get
        {
            var obj = new JSObject();
            obj.TsClrSet("HTTP2_HEADER_STATUS", ":status");
            obj.TsClrSet("HTTP2_HEADER_METHOD", ":method");
            obj.TsClrSet("HTTP2_HEADER_PATH", ":path");
            obj.TsClrSet("HTTP2_HEADER_AUTHORITY", ":authority");
            obj.TsClrSet("HTTP2_HEADER_SCHEME", ":scheme");
            obj.TsClrSet("HTTP2_HEADER_CONTENT_TYPE", "content-type");
            return JSValue.FromObject(obj);
        }
    }
}
