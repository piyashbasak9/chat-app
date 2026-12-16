import AudioToolbox
import ExpoModulesCore
import UIKit

public class CgramNativeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CgramNative")

    Function("getRingerMode") { () -> String in
      return "normal"
    }

    Function("startRingtone") { () -> Bool in
      return false
    }

    Function("stopRingtone") { () in
      // Handled by JS fallback on iOS
    }

    Function("playNotification") { () -> Bool in
      // Native iOS alert sound (obeys hardware silent switch and vibrates automatically)
      AudioServicesPlayAlertSound(1007)
      return true
    }

    Function("getSystemPalette") { () -> [String: [String: String]]? in
      return [
        "light": [
          "primary": "#007AFF",
          "onPrimary": "#FFFFFF",
          "bubbleMine": "#007AFF",
          "onBubbleMine": "#FFFFFF"
        ],
        "dark": [
          "primary": "#0A84FF",
          "onPrimary": "#FFFFFF",
          "bubbleMine": "#0A84FF",
          "onBubbleMine": "#FFFFFF"
        ]
      ]
    }

    Function("copyToClipboard") { (text: String) -> Bool in
      UIPasteboard.general.string = text
      return true
    }

    Function("haptic") { (style: String) -> Bool in
      DispatchQueue.main.async {
        let s: UIImpactFeedbackGenerator.FeedbackStyle = style == "heavy" ? .heavy : (style == "medium" ? .medium : .light)
        let gen = UIImpactFeedbackGenerator(style: s)
        gen.impactOccurred()
      }
      return true
    }

    Function("isIgnoringBatteryOptimizations") { () -> Bool in
      return true
    }

    Function("openBatterySettings") { () -> Bool in
      return false
    }

    Function("setProximitySensorEnabled") { (enabled: Bool) -> Bool in
      DispatchQueue.main.async {
        UIDevice.current.isProximityMonitoringEnabled = enabled
      }
      return true
    }

    Events("onNotificationTap")

    Function("setNotificationAuth") { (_: String, _: String, _: String) -> Bool in
      return false
    }

    Function("setNotificationHidePreview") { (_: Bool) -> Bool in
      return false
    }

    Function("setOpenConversation") { (_: Int) -> Bool in
      return false
    }

    Function("clearChatNotification") { (_: Int) -> Bool in
      return false
    }

    Function("consumePendingNotificationTap") { () -> [String: Any]? in
      return nil
    }
  }
}
