using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Globals;

namespace TsClr.Runtime.WebApis;

/// <summary>
///   const xhr = new XMLHttpRequest();
///   xhr.open("GET", "https://example.com");
///   xhr.onload = () => console.log(xhr.responseText);
///   xhr.send();
/// </summary>
[JSExport("XMLHttpRequest")]
public class XmlHttpRequest
{
    private static HttpClient? _httpClient;

    [JSIgnore]
    public static void Configure(HttpClient client) => _httpClient = client;

    private string _method = "GET";
    private string _url = "";
    private readonly Dictionary<string, string> _headers = new();

    public double ReadyState { get; private set; }
    public double Status { get; private set; }
    public string StatusText { get; private set; } = "";
    public string ResponseText { get; private set; } = "";
    public string Response { get; private set; } = "";

    // Event handlers — settable from JS
    public JSValue Onload { get; set; } = JSValue.Undefined;
    public JSValue Onerror { get; set; } = JSValue.Undefined;
    public JSValue Onreadystatechange { get; set; } = JSValue.Undefined;

    public void Open(string method, string url)
    {
        _method = method;
        _url = url;
        ReadyState = 1;
    }

    public void SetRequestHeader(string name, string value) => _headers[name] = value;

    public void Send(JSValue[] args)
    {
        var client = _httpClient ?? new HttpClient();
        var body = args.Length > 0 && !args[0].IsNullOrUndefined ? args[0].ToStringJS() : null;

        try
        {
            var req = new HttpRequestMessage(new HttpMethod(_method), _url);
            foreach (var h in _headers) req.Headers.TryAddWithoutValidation(h.Key, h.Value);
            if (body != null) req.Content = new StringContent(body);

            var response = client.Send(req);
            var responseText = response.Content.ReadAsStringAsync().GetAwaiter().GetResult();

            Status = (int)response.StatusCode;
            StatusText = response.ReasonPhrase ?? "";
            ResponseText = responseText;
            Response = responseText;
            ReadyState = 4;

            if (Onload.IsCallable) Onload.Call(JSValue.Undefined);
            if (Onreadystatechange.IsCallable) Onreadystatechange.Call(JSValue.Undefined);
        }
        catch
        {
            ReadyState = 4;
            Status = 0;
            if (Onerror.IsCallable) Onerror.Call(JSValue.Undefined);
        }
    }

    public JSValue GetResponseHeader(string name) => JSValue.Null;
    public string GetAllResponseHeaders() => "";
}
