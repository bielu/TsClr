using System.Globalization;
using System.Runtime.InteropServices;
using TsClr.Runtime;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

public static class NavigatorGlobal
{
    public static void Install(Realm realm)
    {
        var nav = realm.CreateObject();

        nav.Set(new JSString("userAgent"), new JSString("TsClr/1.0"));
        nav.Set(new JSString("language"), new JSString(CultureInfo.CurrentCulture.Name));

        var langs = realm.CreateArray();
        langs.Push(new JSString(CultureInfo.CurrentCulture.Name));
        langs.Push(new JSString("en"));
        nav.Set(new JSString("languages"), langs);

        nav.Set(new JSString("platform"), new JSString(
            OperatingSystem.IsWindows() ? "Win32" :
            OperatingSystem.IsMacOS() ? "MacIntel" : "Linux x86_64"));

        nav.Set(new JSString("hardwareConcurrency"), new JSNumber(System.Environment.ProcessorCount));
        nav.Set(new JSString("onLine"), JSValue.True);

        realm.GlobalObject.Set(new JSString("navigator"), nav);
    }
}
