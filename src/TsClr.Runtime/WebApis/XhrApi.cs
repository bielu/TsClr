using TsClr.Runtime;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

public static class XhrApi
{
    public static void Install(Realm realm, HttpClient httpClient)
    {
        var ctor = new JSFunction(
            (_, __) => CreateXhr(realm, httpClient),
            (args, _) => CreateXhr(realm, httpClient),
            "XMLHttpRequest", 0
        );
        realm.GlobalObject.Set(new JSString("XMLHttpRequest"), ctor);
    }

    private static JSObject CreateXhr(Realm realm, HttpClient httpClient)
    {
        var xhr = realm.CreateObject();
        string method = "GET", url = "";
        bool async_ = true;
        var headers = new Dictionary<string, string>();
        int readyState = 0;

        xhr.Set(new JSString("readyState"), new JSNumber(0));
        xhr.Set(new JSString("status"), new JSNumber(0));
        xhr.Set(new JSString("statusText"), new JSString(""));
        xhr.Set(new JSString("responseText"), new JSString(""));
        xhr.Set(new JSString("response"), new JSString(""));

        xhr.DefineMethod("open", (thisArg, args) =>
        {
            method = args.Length > 0 ? args[0].ToStringJS() : "GET";
            url = args.Length > 1 ? args[1].ToStringJS() : "";
            async_ = args.Length > 2 ? args[2].ToBoolean() : true;
            readyState = 1;
            thisArg.Set(new JSString("readyState"), new JSNumber(1));
            return JSValue.Undefined;
        }, 2);

        xhr.DefineMethod("setRequestHeader", (_, args) =>
        {
            if (args.Length >= 2)
                headers[args[0].ToStringJS()] = args[1].ToStringJS();
            return JSValue.Undefined;
        }, 2);

        xhr.DefineMethod("send", (thisArg, args) =>
        {
            var body = args.Length > 0 && !args[0].IsNullOrUndefined ? args[0].ToStringJS() : null;
            try
            {
                var req = new HttpRequestMessage(new HttpMethod(method), url);
                foreach (var h in headers) req.Headers.TryAddWithoutValidation(h.Key, h.Value);
                if (body != null) req.Content = new StringContent(body);

                var response = httpClient.Send(req);
                var responseText = response.Content.ReadAsStringAsync().GetAwaiter().GetResult();

                thisArg.Set(new JSString("status"), new JSNumber((int)response.StatusCode));
                thisArg.Set(new JSString("statusText"), new JSString(response.ReasonPhrase ?? ""));
                thisArg.Set(new JSString("responseText"), new JSString(responseText));
                thisArg.Set(new JSString("response"), new JSString(responseText));
                thisArg.Set(new JSString("readyState"), new JSNumber(4));

                var onload = thisArg.Get(new JSString("onload"));
                if (onload.IsCallable) onload.Call(thisArg, []);
                var onreadystatechange = thisArg.Get(new JSString("onreadystatechange"));
                if (onreadystatechange.IsCallable) onreadystatechange.Call(thisArg, []);
            }
            catch
            {
                thisArg.Set(new JSString("readyState"), new JSNumber(4));
                thisArg.Set(new JSString("status"), new JSNumber(0));
                var onerror = thisArg.Get(new JSString("onerror"));
                if (onerror.IsCallable) onerror.Call(thisArg, []);
            }
            return JSValue.Undefined;
        }, 0);

        xhr.DefineMethod("getResponseHeader", (thisArg, args) =>
        {
            // Simplified — would need to store response headers
            return JSValue.Null;
        }, 1);

        xhr.DefineMethod("getAllResponseHeaders", (_, __) => new JSString(""));

        return xhr;
    }
}
