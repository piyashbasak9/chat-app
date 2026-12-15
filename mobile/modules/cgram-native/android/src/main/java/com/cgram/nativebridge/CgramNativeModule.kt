package com.cgram.nativebridge

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class CgramNativeModule : Module() {
  private val mainHandler = Handler(Looper.getMainLooper())
  private var activeRingtone: Ringtone? = null
  private var ringRunnable: Runnable? = null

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

    OnDestroy {
      stopRingtoneInternal()
    }
  }
}
