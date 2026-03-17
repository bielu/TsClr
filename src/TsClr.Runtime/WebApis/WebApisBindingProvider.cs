using TsClr.Runtime;
using TsClr.Runtime.Environment;
using TsClr.Runtime.Modules;

namespace TsClr.Runtime.WebApis;

/// <summary>
/// Web Platform APIs binding provider.
/// Registers the server-side subset of Web APIs as globals.
///
/// Usage:
///   bootstrapper.Use(new WebApisBindingProvider());
///
/// Provides: fetch, URL, URLSearchParams, AbortController, Headers,
///           Request, Response, crypto, ReadableStream, WritableStream,
///           Blob, EventTarget, Event, performance, navigator, atob, btoa,
///           XMLHttpRequest, FormData, CompressionStream, DecompressionStream.
/// </summary>
public class WebApisBindingProvider : IBootstrapPlugin
{
    private static readonly HttpClient SharedHttpClient = new()
    {
        Timeout = TimeSpan.FromSeconds(30),
    };

    public void OnRealmCreated(Realm realm, Bootstrapper bootstrapper)
    {
        FetchApi.Install(realm, SharedHttpClient);
        UrlApi.Install(realm);
        AbortApi.Install(realm);
        CryptoApi.Install(realm);
        StreamsApi.Install(realm);
        BlobApi.Install(realm);
        EventTargetApi.Install(realm);
        PerformanceApi.Install(realm);
        NavigatorGlobal.Install(realm);
        EncodingGlobals.Install(realm);
        CompressionApi.Install(realm);
        XhrApi.Install(realm, SharedHttpClient);
        FormDataApi.Install(realm);
    }
}
