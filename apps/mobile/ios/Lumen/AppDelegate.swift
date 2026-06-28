import UIKit
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider

@main
class AppDelegate: RCTAppDelegate {
  override func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey : Any]? = nil) -> Bool {
    self.moduleName = "Lumen"
    self.dependencyProvider = RCTAppDependencyProvider()

    // You can add your custom initial props in the dictionary below.
    // They will be passed down to the ViewController used by React Native.
    self.initialProps = [:]

    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  override func sourceURL(for bridge: RCTBridge) -> URL? {
    self.bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    // Metro runs on 8082 for this project: port 8081 is permanently occupied on this machine by another
    // local project's Metro (user `sudeep`'s gotyou-mobile). Pin the dev packager host to :8082 so the
    // app loads from THIS project's Metro (start it with `pnpm --filter @repo/mobile start`, which also
    // defaults to 8082). Debug-only; release uses the embedded jsbundle.
    RCTBundleURLProvider.sharedSettings().jsLocation = "localhost:8082"
    return RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
#else
    return Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }
}
