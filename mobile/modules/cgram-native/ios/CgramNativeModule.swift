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
  }
}
