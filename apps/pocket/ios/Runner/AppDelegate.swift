import Flutter
import UIKit
import UserNotifications

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    FlutterMethodChannel(
      name: "lotus/plan_reminder",
      binaryMessenger: engineBridge.applicationRegistrar.messenger()
    ).setMethodCallHandler { call, result in
      guard call.method == "schedule" else { result(FlutterMethodNotImplemented); return }
      guard let args = call.arguments as? [String: Any],
            let id = args["id"] as? String, let title = args["title"] as? String,
            let body = args["body"] as? String, let at = args["at"] as? NSNumber else {
        result(FlutterError(code: "invalid_reminder", message: nil, details: nil))
        return
      }
      let center = UNUserNotificationCenter.current()
      center.requestAuthorization(options: [.alert, .sound]) { granted, error in
        guard error == nil else {
          DispatchQueue.main.async {
            result(FlutterError(code: "notification_access", message: error?.localizedDescription, details: nil))
          }
          return
        }
        guard granted else { DispatchQueue.main.async { result(false) }; return }
        let delay = Date(timeIntervalSince1970: at.doubleValue / 1000).timeIntervalSinceNow
        guard delay > 0 else {
          DispatchQueue.main.async {
            result(FlutterError(code: "invalid_reminder", message: "A future reset time is required.", details: nil))
          }
          return
        }
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, delay), repeats: false)
        center.add(UNNotificationRequest(identifier: "lotus.plan." + id, content: content, trigger: trigger)) { error in
          DispatchQueue.main.async {
            if let error {
              result(FlutterError(code: "schedule_failed", message: error.localizedDescription, details: nil))
            } else {
              result(true)
            }
          }
        }
      }
    }
  }
}
