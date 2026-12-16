package com.cgram.nativebridge

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class CgramNativeModule : Module() {
  private val mainHandler = Handler(Looper.getMainLooper())
  private var activeRingtone: Ringtone? = null
  private var ringRunnable: Runnable? = null
  private var proximityLock: PowerManager.WakeLock? = null
  private var pendingTap: Map<String, Any?>? = null

  private val ctx: Context?
    get() = appContext.reactContext

  private fun audioManager(): AudioManager? =
    ctx?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager

  private fun vibrator(): Vibrator? {
    val c = ctx ?: return null
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      (c.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
    } else {
      @Suppress("DEPRECATION")
      c.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
    }
  }

  private fun ringerMode(): String {
    return when (audioManager()?.ringerMode) {
      AudioManager.RINGER_MODE_SILENT -> "silent"
      AudioManager.RINGER_MODE_VIBRATE -> "vibrate"
      else -> "normal"
    }
  }

  private fun vibrateOnce(durationMs: Long, isCall: Boolean) {
    val v = vibrator() ?: return
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        val effect = VibrationEffect.createOneShot(durationMs, VibrationEffect.DEFAULT_AMPLITUDE)
        val usage = if (isCall) VibrationAttributes.USAGE_RINGTONE else VibrationAttributes.USAGE_NOTIFICATION
        v.vibrate(effect, VibrationAttributes.createForUsage(usage))
      } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val effect = VibrationEffect.createOneShot(durationMs, VibrationEffect.DEFAULT_AMPLITUDE)
        val attrs = AudioAttributes.Builder()
          .setUsage(if (isCall) AudioAttributes.USAGE_NOTIFICATION_RINGTONE else AudioAttributes.USAGE_NOTIFICATION)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
          .build()
        @Suppress("DEPRECATION")
        v.vibrate(effect, attrs)
      } else {
        @Suppress("DEPRECATION")
        v.vibrate(durationMs)
      }
    } catch (_: Exception) {}
  }

  private fun setProximityEnabledInternal(enabled: Boolean): Boolean {
    mainHandler.post {
      try {
        if (enabled) {
          val c = ctx ?: return@post
          val pm = c.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return@post
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP &&
            !pm.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)
          ) {
            return@post
          }
          if (proximityLock == null) {
            proximityLock = pm.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "cgram:call_proximity").apply {
              setReferenceCounted(false)
            }
          }
          if (proximityLock?.isHeld == false) {
            proximityLock?.acquire(4L * 60L * 60L * 1000L) // 4h safety cap
          }
        } else {
          proximityLock?.let { lock ->
            if (lock.isHeld) lock.release()
          }
          proximityLock = null
        }
      } catch (_: Exception) {}
    }
    return true
  }

  private fun stopRingtoneInternal() {
    mainHandler.post {
      ringRunnable?.let { mainHandler.removeCallbacks(it) }
      ringRunnable = null
      try {
        activeRingtone?.stop()
      } catch (_: Exception) {}
      activeRingtone = null
      try {
        vibrator()?.cancel()
      } catch (_: Exception) {}
    }
  }

  private fun startRingtoneInternal(): Boolean {
    val c = ctx ?: return false
    val mode = ringerMode()
    mainHandler.post {
      ringRunnable?.let { mainHandler.removeCallbacks(it) }
      ringRunnable = null
      try {
        activeRingtone?.stop()
      } catch (_: Exception) {}
      activeRingtone = null
      try {
        vibrator()?.cancel()
      } catch (_: Exception) {}

      if (mode == "silent") return@post

      if (mode == "normal") {
        try {
          val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
            ?: RingtoneManager.getActualDefaultRingtoneUri(c, RingtoneManager.TYPE_RINGTONE)
          val ringtone = uri?.let { RingtoneManager.getRingtone(c, it) }
          if (ringtone != null) {
            ringtone.audioAttributes = AudioAttributes.Builder()
              .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
              .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
              .build()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
              ringtone.isLooping = true
            }
            ringtone.play()
            activeRingtone = ringtone
          }
        } catch (_: Exception) {}
      }

      // Vibrate cleanly in call cadence (normal & vibrate modes), and keep ringtone looping on older Android.
      val pulse = object : Runnable {
        override fun run() {
          vibrateOnce(600L, isCall = true)
          if (mode == "normal") {
            try {
              activeRingtone?.let { if (!it.isPlaying) it.play() }
            } catch (_: Exception) {}
          }
          mainHandler.postDelayed(this, 1600L)
        }
      }
      ringRunnable = pulse
      pulse.run()
    }
    return true
  }

  private fun playNotificationInternal(): Boolean {
    val c = ctx ?: return false
    val mode = ringerMode()
    if (mode == "silent") return true

    mainHandler.post {
      vibrateOnce(140L, isCall = false)
      if (mode == "normal") {
        try {
          val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            ?: RingtoneManager.getActualDefaultRingtoneUri(c, RingtoneManager.TYPE_NOTIFICATION)
          val ringtone = uri?.let { RingtoneManager.getRingtone(c, it) }
          if (ringtone != null) {
            ringtone.audioAttributes = AudioAttributes.Builder()
              .setUsage(AudioAttributes.USAGE_NOTIFICATION)
              .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
              .build()
            ringtone.play()
          }
        } catch (_: Exception) {}
      }
    }
    return true
  }

  private fun systemPalette(): Map<String, Map<String, String>>? {
    val c = ctx ?: return null
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return null
    fun hex(resId: Int): String = String.format("#%06X", 0xFFFFFF and c.getColor(resId))
    return try {
      mapOf(
        "light" to mapOf(
          "bg" to hex(android.R.color.system_neutral1_50),
          "card" to hex(android.R.color.system_neutral1_0),
          "input" to hex(android.R.color.system_neutral2_100),
          "border" to hex(android.R.color.system_neutral2_200),
          "primary" to hex(android.R.color.system_accent1_600),
          "onPrimary" to "#FFFFFF",
          "bubbleMine" to hex(android.R.color.system_accent1_600),
          "onBubbleMine" to "#FFFFFF",
          "bubbleTheirs" to hex(android.R.color.system_neutral1_0)
        ),
        "dark" to mapOf(
          "bg" to hex(android.R.color.system_neutral1_900),
          "card" to hex(android.R.color.system_neutral1_800),
          "input" to hex(android.R.color.system_neutral2_800),
          "border" to hex(android.R.color.system_neutral2_700),
          "primary" to hex(android.R.color.system_accent1_200),
          "onPrimary" to hex(android.R.color.system_accent1_900),
          "bubbleMine" to hex(android.R.color.system_accent1_700),
          "onBubbleMine" to "#FFFFFF",
          "bubbleTheirs" to hex(android.R.color.system_neutral1_800)
        )
      )
    } catch (_: Exception) {
      null
    }
  }

  override fun definition() = ModuleDefinition {
    Name("CgramNative")
    Events("onNotificationTap")

    Function("getRingerMode") {
      ringerMode()
    }

    Function("startRingtone") {
      startRingtoneInternal()
    }

    Function("stopRingtone") {
      stopRingtoneInternal()
    }

    Function("playNotification") {
      playNotificationInternal()
    }

    Function("getSystemPalette") {
      systemPalette()
    }

    Function("copyToClipboard") { text: String ->
      val c = ctx ?: return@Function false
      mainHandler.post {
        try {
          val cm = c.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
          cm?.setPrimaryClip(ClipData.newPlainText("Cgram", text))
        } catch (_: Exception) {}
      }
      true
    }

    Function("haptic") { style: String ->
      val v = vibrator() ?: return@Function false
      try {
        val ms = when (style) {
          "heavy" -> 35L
          "medium" -> 20L
          else -> 10L
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          val effect = when (style) {
            "heavy" -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_HEAVY_CLICK)
            "medium" -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK)
            else -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK)
          }
          v.vibrate(effect)
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE))
        } else {
          @Suppress("DEPRECATION")
          v.vibrate(ms)
        }
        true
      } catch (_: Exception) {
        false
      }
    }

    Function("isIgnoringBatteryOptimizations") {
      val c = ctx ?: return@Function true
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return@Function true
      val pm = c.getSystemService(Context.POWER_SERVICE) as? PowerManager
      pm?.isIgnoringBatteryOptimizations(c.packageName) ?: true
    }

    Function("openBatterySettings") {
      val c = ctx ?: return@Function false
      try {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${c.packageName}"))
        } else {
          Intent(Settings.ACTION_SETTINGS)
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        c.startActivity(intent)
        true
      } catch (_: Exception) {
        try {
          val fallback = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
          fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          c.startActivity(fallback)
          true
        } catch (_: Exception) {
          false
        }
      }
    }

    Function("setProximitySensorEnabled") { enabled: Boolean ->
      setProximityEnabledInternal(enabled)
    }

    Function("setNotificationAuth") { apiUrl: String, token: String, myName: String ->
      ctx?.let { CgramNotificationHelper.saveAuth(it, apiUrl, token, myName) }
      true
    }

    Function("setNotificationHidePreview") { hide: Boolean ->
      ctx?.let { CgramNotificationHelper.setHidePreview(it, hide) }
      true
    }

    Function("setOpenConversation") { convId: Int ->
      CgramNotificationHelper.openConversationId = convId
      true
    }

    Function("clearChatNotification") { convId: Int ->
      ctx?.let { CgramNotificationHelper.clearConversation(it, convId) }
      true
    }

    Function("consumePendingNotificationTap") {
      val data = pendingTap ?: CgramNotificationHelper.extractTapData(appContext.currentActivity?.intent)
      pendingTap = null
      data
    }

    OnActivityEntersForeground {
      CgramNotificationHelper.appInForeground = true
      CgramNotificationHelper.extractTapData(appContext.currentActivity?.intent)?.let { data ->
        pendingTap = data
        sendEvent("onNotificationTap", data)
      }
    }

    OnActivityEntersBackground {
      CgramNotificationHelper.appInForeground = false
    }

    OnNewIntent { intent ->
      CgramNotificationHelper.extractTapData(intent)?.let { data ->
        pendingTap = data
        sendEvent("onNotificationTap", data)
      }
    }

    OnDestroy {
      CgramNotificationHelper.appInForeground = false
      stopRingtoneInternal()
      setProximityEnabledInternal(false)
    }
  }
}
