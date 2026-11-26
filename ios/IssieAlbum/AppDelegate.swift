import UIKit
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider
import RNFBAppCheck
import FirebaseCore
import Firebase

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
  // Set by SceneDelegate. Some native modules (e.g. react-native-image-crop-picker)
  // still look up the root view controller through UIApplication.delegate.window.
  var window: UIWindow?

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    if !UserDefaults.standard.bool(forKey: "IS_DETOX_TEST") {
      RNFBAppCheckModule.sharedInstance()
      FirebaseApp.configure()
    }
    return true
  }
}

// iOS 27 requires the UIScene lifecycle, so React Native is started per scene
// (see UIApplicationSceneManifest in Info.plist).
class SceneDelegate: RCTDefaultReactNativeFactoryDelegate, UIWindowSceneDelegate {
  var window: UIWindow?
  var reactNativeFactory: RCTReactNativeFactory?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene else {
      return
    }

    dependencyProvider = RCTAppDependencyProvider()
    reactNativeFactory = RCTReactNativeFactory(delegate: self)
    window = UIWindow(windowScene: windowScene)
    (UIApplication.shared.delegate as? AppDelegate)?.window = window

    let launchTime = Date().timeIntervalSince1970 * 1000 // ms

    // Extract and prepare initial URL if exists
    var initialProps: [AnyHashable: Any] = ["nativeStartTime": launchTime]
    if let url = connectionOptions.urlContexts.first?.url,
       let tempURL = securelyCopyToTemp(url: url) {
      initialProps["url"] = tempURL.absoluteString
      print("✅ Passing URL to React Native: \(tempURL.absoluteString)")
    }

    reactNativeFactory?.startReactNative(
      withModuleName: "IssieAlbum",
      in: window,
      initialProperties: initialProps,
      connectionOptions: connectionOptions
    )

    RNSplashScreen.show()
  }

  // Handle URLs opened after app launch (share to app)
  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    guard let url = URLContexts.first?.url else { return }
    print("📥 Received URL: \(url)")
    guard let tempURL = securelyCopyToTemp(url: url) else {
      print("❌ Failed to copy file to temp")
      return
    }

    // Post notification to React Native
    NotificationCenter.default.post(
      name: Notification.Name("RCTOpenURLNotification"),
      object: nil,
      userInfo: ["url": tempURL.absoluteString]
    )

    print("✅ Posted URL notification: \(tempURL.absoluteString)")
  }

  override func bundleURL() -> URL? {
#if DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
#else
    Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }

  // Securely copy shared file to temp directory
  private func securelyCopyToTemp(url: URL) -> URL? {
    let hasAccess = url.startAccessingSecurityScopedResource()
    defer {
      if hasAccess {
        url.stopAccessingSecurityScopedResource()
      }
    }

    do {
      let fileName = url.lastPathComponent.removingPercentEncoding ?? url.lastPathComponent
      let sanitizedFileName = fileName.replacingOccurrences(of: "/", with: "-")
      let tempURL = FileManager.default.temporaryDirectory.appendingPathComponent(sanitizedFileName)

      if FileManager.default.fileExists(atPath: tempURL.path) {
        try FileManager.default.removeItem(at: tempURL)
      }

      try FileManager.default.copyItem(at: url, to: tempURL)
      print("✅ File copied to temp: \(tempURL.path)")
      return tempURL
    } catch {
      print("❌ Error copying file to temp: \(error)")
      return nil
    }
  }
}
