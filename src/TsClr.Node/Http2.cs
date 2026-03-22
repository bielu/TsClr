using TsClr.Runtime.CilBinding;

namespace TsClr.Node;

/// <summary>
/// Node.js http2 module.
/// Reference: https://nodejs.org/api/http2.html
///
/// Provides Http2ServerRequest and Http2ServerResponse for instanceof checks
/// (used by frameworks like @hono/node-server to detect HTTP/2 requests),
/// plus constants used in HTTP/2 header frames.
/// </summary>
[JSExport(Module = "http2")]
public static class Http2Module
{
    [JSExport("constants")]
    public static JSValue Constants
    {
        get
        {
            var obj = new JSObject();
            // Pseudo-header fields
            obj.TsClrSet("HTTP2_HEADER_STATUS", ":status");
            obj.TsClrSet("HTTP2_HEADER_METHOD", ":method");
            obj.TsClrSet("HTTP2_HEADER_AUTHORITY", ":authority");
            obj.TsClrSet("HTTP2_HEADER_SCHEME", ":scheme");
            obj.TsClrSet("HTTP2_HEADER_PATH", ":path");
            // Standard headers
            obj.TsClrSet("HTTP2_HEADER_CONTENT_TYPE", "content-type");
            obj.TsClrSet("HTTP2_HEADER_CONTENT_LENGTH", "content-length");
            obj.TsClrSet("HTTP2_HEADER_ACCEPT_ENCODING", "accept-encoding");
            // Settings
            obj.TsClrSet("NGHTTP2_NO_ERROR", 0.0);
            return JSValue.FromObject(obj);
        }
    }
}

/// <summary>
/// Http2ServerRequest — represents an HTTP/2 request.
/// Extends IncomingMessage for compatibility.
/// Frameworks check `incoming instanceof Http2ServerRequest` to detect HTTP/2.
/// </summary>
[JSExport("Http2ServerRequest", Module = "http2")]
public class Http2ServerRequest : IncomingMessage
{
    public string Authority { get; internal set; } = "";
    public string Scheme { get; internal set; } = "https";

    // Internal constructor — only created by an HTTP/2 server (not yet implemented)
    internal Http2ServerRequest(System.Net.HttpListenerRequest request) : base(request)
    {
        Authority = request.UserHostName ?? "";
        Scheme = request.IsSecureConnection ? "https" : "http";
    }
}

/// <summary>
/// Http2ServerResponse — represents an HTTP/2 response.
/// Extends ServerResponse for compatibility.
/// </summary>
[JSExport("Http2ServerResponse", Module = "http2")]
public class Http2ServerResponse : ServerResponse
{
    internal Http2ServerResponse(System.Net.HttpListenerResponse response) : base(response) { }
}
