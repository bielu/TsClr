using TsClr.Runtime;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
/// Installs Node.js built-in modules and globals into the runtime.
/// Auto-discovered by the Bootstrapper via IModuleProvider.
/// </summary>
public class NodeInstaller : IModuleProvider
{
    public static void Install(Realm realm, ModuleResolver resolver)
    {
        // Install globals (process, Buffer, etc.) — types with [JSExport] but no Module
        JSBindingRegistry.Install(realm, typeof(NodeInstaller).Assembly);
        // Install non-static global classes
        JSBindingRegistry.Install(realm, typeof(NodeBuffer));
        // A Buffer is a Uint8Array
        realm.GlobalObject.TsClrGet("Buffer").TsClrGet("prototype").AsObject()
            .SetPrototype(realm.GlobalObject.TsClrGet("Uint8Array").TsClrGet("prototype"));
        // Its functions are enumerable, unlike those of a class: safer-buffer copies them with for…in
        var buffer = realm.GlobalObject.TsClrGet("Buffer").AsObject();
        foreach (var name in buffer.OwnPropertyKeys().ToArray())
            if (buffer.TsClrGet(name) is { IsCallable: true } function && name != "prototype")
                buffer.DefineOwnProperty(name, PropertyDescriptor.Data(function, writable: true, enumerable: true, configurable: true));
        JSBindingRegistry.Install(realm, typeof(IncomingMessage));
        JSBindingRegistry.Install(realm, typeof(ServerResponse));
        // Auto-discover [JSExport(Module = "...")] classes and register as modules
        JSBindingRegistry.InstallModules(realm, resolver, typeof(NodeInstaller).Assembly);
        // import process from "node:process" is the global one; what is set on that is seen by import { env } from "node:process"
        var process = realm.GlobalObject.TsClrGet("process");
        var processModule = new JSObject();
        processModule.SetPrototype(process);
        processModule.TsClrSet("default", process);
        resolver.RegisterNativeModule("node:process", JSValue.FromObject(processModule));
    }
}
