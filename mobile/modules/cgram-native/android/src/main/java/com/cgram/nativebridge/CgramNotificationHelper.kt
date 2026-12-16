package com.cgram.nativebridge

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Shader
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.graphics.drawable.IconCompat
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

object CgramNotificationHelper {
  const val CHANNEL_MESSAGES = "messages"
  const val GROUP_KEY = "cgram_messages"
  const val SUMMARY_ID = 99999
  const val CHAT_TAG_PREFIX = "cgram_chat_"

  const val ACTION_REPLY = "com.cgram.nativebridge.ACTION_REPLY"
  const val ACTION_MARK_READ = "com.cgram.nativebridge.ACTION_MARK_READ"
  const val ACTION_MUTE = "com.cgram.nativebridge.ACTION_MUTE"
  const val ACTION_DISMISSED = "com.cgram.nativebridge.ACTION_DISMISSED"

  const val EXTRA_REPLY_KEY = "cgram_reply_text"
  const val EXTRA_CONV_ID = "cgram_open_chat_id"
  const val EXTRA_SENDER_ID = "cgram_open_sender_id"
  const val EXTRA_SENDER_NAME = "cgram_open_sender_name"
  const val EXTRA_SENDER_AVATAR = "cgram_open_sender_avatar"
  const val EXTRA_MESSAGE_ID = "cgram_open_message_id"

  private const val PREFS_NAME = "cgram_native_notif_state"
  private const val KEY_API_URL = "api_url"
  private const val KEY_AUTH_TOKEN = "auth_token"
  private const val KEY_MY_NAME = "my_name"
  private const val KEY_HIDE_PREVIEW = "hide_preview"

  @Volatile var appInForeground: Boolean = false
  @Volatile var openConversationId: Int = 0

  private val avatarCache = LinkedHashMap<String, Bitmap>(16, 0.75f, true)

  private fun prefs(context: Context) =
    context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  fun saveAuth(context: Context, apiUrl: String, token: String, myName: String) {
    prefs(context).edit()
      .putString(KEY_API_URL, apiUrl.trimEnd('/'))
      .putString(KEY_AUTH_TOKEN, token)
      .putString(KEY_MY_NAME, myName.ifBlank { "You" })
      .apply()
  }

  fun setHidePreview(context: Context, hide: Boolean) {
    prefs(context).edit().putBoolean(KEY_HIDE_PREVIEW, hide).apply()
  }

  fun getApiUrl(context: Context): String = prefs(context).getString(KEY_API_URL, "") ?: ""
  fun getAuthToken(context: Context): String = prefs(context).getString(KEY_AUTH_TOKEN, "") ?: ""
  fun getMyName(context: Context): String = prefs(context).getString(KEY_MY_NAME, "You") ?: "You"
  fun isHidePreview(context: Context): Boolean = prefs(context).getBoolean(KEY_HIDE_PREVIEW, false)

  fun chatTag(convId: Int): String = "$CHAT_TAG_PREFIX$convId"
  fun chatNotifId(convId: Int): Int = 100000 + convId

  private fun convStateKey(convId: Int): String = "conv_state_$convId"

  data class ChatLine(val fromMe: Boolean, val text: String, val ts: Long)
  data class ConvMeta(
    val convId: Int,
    val senderId: Int,
    val senderName: String,
    val senderAvatar: String?,
    val lastMessageId: Int,
    val lines: MutableList<ChatLine>
  )

  fun loadConvMeta(context: Context, convId: Int): ConvMeta? {
    val raw = prefs(context).getString(convStateKey(convId), null) ?: return null
    return try {
      val obj = JSONObject(raw)
      val arr = obj.optJSONArray("lines") ?: JSONArray()
      val lines = mutableListOf<ChatLine>()
      for (i in 0 until arr.length()) {
        val item = arr.optJSONObject(i) ?: continue
        lines.add(ChatLine(item.optBoolean("fromMe", false), item.optString("text", ""), item.optLong("ts", System.currentTimeMillis())))
      }
      ConvMeta(
        convId = convId,
        senderId = obj.optInt("senderId", 0),
        senderName = obj.optString("senderName", "New message"),
        senderAvatar = obj.optString("senderAvatar", "").ifBlank { null },
        lastMessageId = obj.optInt("lastMessageId", 0),
        lines = lines
      )
    } catch (_: Exception) {
      null
    }
  }

  fun saveConvMeta(context: Context, meta: ConvMeta) {
    try {
      val trimmed = if (meta.lines.size > 10) meta.lines.takeLast(10) else meta.lines
      val arr = JSONArray()
      for (line in trimmed) {
        arr.put(JSONObject().apply {
          put("fromMe", line.fromMe)
          put("text", line.text)
          put("ts", line.ts)
        })
      }
      val obj = JSONObject().apply {
        put("senderId", meta.senderId)
        put("senderName", meta.senderName)
        put("senderAvatar", meta.senderAvatar ?: "")
        put("lastMessageId", meta.lastMessageId)
        put("lines", arr)
      }
      prefs(context).edit().putString(convStateKey(meta.convId), obj.toString()).apply()
    } catch (_: Exception) {}
  }

  fun clearConvState(context: Context, convId: Int) {
    prefs(context).edit().remove(convStateKey(convId)).apply()
  }

  fun ensureMessageChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    if (nm.getNotificationChannel(CHANNEL_MESSAGES) != null) return
    val channel = NotificationChannel(CHANNEL_MESSAGES, "Messages", NotificationManager.IMPORTANCE_HIGH).apply {
      enableVibration(true)
      vibrationPattern = longArrayOf(0, 250, 200, 250)
      val soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
      if (soundUri != null) {
        setSound(
          soundUri,
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        )
      }
    }
    nm.createNotificationChannel(channel)
  }

  private fun resolveSmallIcon(context: Context): Int {
    val custom = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    if (custom != 0) return custom
    val launcher = context.applicationInfo.icon
    return if (launcher != 0) launcher else android.R.drawable.stat_notify_chat
  }

  private fun loadCircleAvatar(urlStr: String?): Bitmap? {
    if (urlStr.isNullOrBlank()) return null
    synchronized(avatarCache) {
      avatarCache[urlStr]?.let { return it }
    }
    return try {
      val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
        connectTimeout = 2000
        readTimeout = 2000
        setRequestProperty("ngrok-skip-browser-warning", "1")
      }
      try {
        if (conn.responseCode !in 200..299) return null
        val raw = BitmapFactory.decodeStream(conn.inputStream) ?: return null
        val size = 128
        val scaled = Bitmap.createScaledBitmap(raw, size, size, true)
        if (scaled != raw) raw.recycle()
        val circle = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(circle)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
          shader = BitmapShader(scaled, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
        }
        val r = size / 2f
        canvas.drawCircle(r, r, r, paint)
        scaled.recycle()
        synchronized(avatarCache) {
          if (avatarCache.size >= 20) {
            val firstKey = avatarCache.keys.firstOrNull()
            if (firstKey != null) avatarCache.remove(firstKey)
          }
          avatarCache[urlStr] = circle
        }
        circle
      } finally {
        conn.disconnect()
      }
    } catch (_: Exception) {
      null
    }
  }

  fun showMessageNotification(
    context: Context,
    convId: Int,
    senderId: Int,
    senderName: String,
    senderAvatar: String?,
    messageId: Int,
    fallbackBody: String,
    incomingMessages: JSONArray?,
    silentUpdate: Boolean = false
  ) {
    ensureMessageChannel(context)
    val now = System.currentTimeMillis()
    val lines = mutableListOf<ChatLine>()

    if (incomingMessages != null && incomingMessages.length() > 0) {
      for (i in 0 until incomingMessages.length()) {
        val m = incomingMessages.optJSONObject(i) ?: continue
        val text = m.optString("text", "").ifBlank { "New message" }
        val ts = m.optLong("ts", now)
        lines.add(ChatLine(fromMe = false, text = text, ts = ts))
      }
    } else {
      val prev = loadConvMeta(context, convId)
      if (prev != null) lines.addAll(prev.lines)
      lines.add(ChatLine(fromMe = false, text = fallbackBody.ifBlank { "New message" }, ts = now))
    }

    val meta = ConvMeta(
      convId = convId,
      senderId = senderId,
      senderName = senderName.ifBlank { "New message" },
      senderAvatar = senderAvatar,
      lastMessageId = messageId,
      lines = lines
    )
    saveConvMeta(context, meta)
    renderNotification(context, meta, silentUpdate = silentUpdate, statusHint = null)
  }

  fun renderNotification(context: Context, meta: ConvMeta, silentUpdate: Boolean, statusHint: String?) {
    ensureMessageChannel(context)
    val hidePreview = isHidePreview(context)
    val smallIcon = resolveSmallIcon(context)
    val avatarBmp = loadCircleAvatar(meta.senderAvatar)
    val avatarIcon = avatarBmp?.let { IconCompat.createWithBitmap(it) }

    val mePerson = Person.Builder()
      .setName(getMyName(context))
      .setKey("me")
      .build()

    val senderPerson = Person.Builder()
      .setName(meta.senderName)
      .setKey("user_${meta.senderId}")
      .apply { if (avatarIcon != null) setIcon(avatarIcon) }
      .build()

    val style = NotificationCompat.MessagingStyle(mePerson)
    if (hidePreview) {
      val count = meta.lines.count { !it.fromMe }.coerceAtLeast(1)
      val label = if (count == 1) "New message" else "$count new messages"
      style.addMessage(label, meta.lines.lastOrNull()?.ts ?: System.currentTimeMillis(), senderPerson)
    } else {
      for (line in meta.lines.takeLast(8)) {
        style.addMessage(line.text, line.ts, if (line.fromMe) mePerson else senderPerson)
      }
    }
    if (!statusHint.isNullOrBlank()) {
      style.addMessage(statusHint, System.currentTimeMillis(), mePerson)
    }

    val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)?.apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NEW_TASK
      putExtra(EXTRA_CONV_ID, meta.convId)
      putExtra(EXTRA_SENDER_ID, meta.senderId)
      putExtra(EXTRA_SENDER_NAME, meta.senderName)
      putExtra(EXTRA_SENDER_AVATAR, meta.senderAvatar ?: "")
      putExtra(EXTRA_MESSAGE_ID, meta.lastMessageId)
    }
    val immutableFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    val mutableFlags = PendingIntent.FLAG_UPDATE_CURRENT or
      (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0)

    val contentPending = launchIntent?.let {
      PendingIntent.getActivity(context, 100000 + meta.convId, it, immutableFlags)
    }

    fun actionIntent(action: String): Intent =
      Intent(context, CgramNotificationActionReceiver::class.java).apply {
        this.action = action
        putExtra(EXTRA_CONV_ID, meta.convId)
        putExtra(EXTRA_SENDER_ID, meta.senderId)
        putExtra(EXTRA_SENDER_NAME, meta.senderName)
        putExtra(EXTRA_SENDER_AVATAR, meta.senderAvatar ?: "")
        putExtra(EXTRA_MESSAGE_ID, meta.lastMessageId)
      }

    // 1) Inline Reply action (works even when app is killed!)
    val replyInput = RemoteInput.Builder(EXTRA_REPLY_KEY)
      .setLabel("Reply to ${meta.senderName}…")
      .build()
    val replyPending = PendingIntent.getBroadcast(
      context,
      200000 + meta.convId,
      actionIntent(ACTION_REPLY),
      mutableFlags
    )
    val replyAction = NotificationCompat.Action.Builder(smallIcon, "Reply", replyPending)
      .addRemoteInput(replyInput)
      .setAllowGeneratedReplies(true)
      .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
      .setShowsUserInterface(false)
      .build()

    // 2) Mark as read action
    val markReadPending = PendingIntent.getBroadcast(
      context,
      300000 + meta.convId,
      actionIntent(ACTION_MARK_READ),
      immutableFlags
    )
    val markReadAction = NotificationCompat.Action.Builder(smallIcon, "Mark as read", markReadPending)
      .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ)
      .setShowsUserInterface(false)
      .build()

    // 3) Mute 8h action
    val mutePending = PendingIntent.getBroadcast(
      context,
      400000 + meta.convId,
      actionIntent(ACTION_MUTE),
      immutableFlags
    )
    val muteAction = NotificationCompat.Action.Builder(smallIcon, "Mute 8h", mutePending)
      .setShowsUserInterface(false)
      .build()

    val deletePending = PendingIntent.getBroadcast(
      context,
      500000 + meta.convId,
      actionIntent(ACTION_DISMISSED),
      immutableFlags
    )

    val lastLineText = if (hidePreview) "New message" else (meta.lines.lastOrNull()?.text ?: "New message")
    val notif = NotificationCompat.Builder(context, CHANNEL_MESSAGES)
      .setSmallIcon(smallIcon)
      .apply { if (avatarBmp != null) setLargeIcon(avatarBmp) }
      .setContentTitle(meta.senderName)
      .setContentText(lastLineText)
      .setStyle(style)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true)
      .setGroup(GROUP_KEY)
      .setOnlyAlertOnce(silentUpdate)
      .setSilent(silentUpdate)
      .setWhen(meta.lines.lastOrNull()?.ts ?: System.currentTimeMillis())
      .setShowWhen(true)
      .setDeleteIntent(deletePending)
      .apply { if (contentPending != null) setContentIntent(contentPending) }
      .addAction(replyAction)
      .addAction(markReadAction)
      .addAction(muteAction)
      .build()

    val nm = NotificationManagerCompat.from(context)
    try {
      nm.notify(chatTag(meta.convId), chatNotifId(meta.convId), notif)
      updateGroupSummary(context, smallIcon)
    } catch (_: SecurityException) {}
  }

  private fun updateGroupSummary(context: Context, smallIcon: Int) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return
    val sysNm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    val activeChats = sysNm.activeNotifications.filter { it.tag?.startsWith(CHAT_TAG_PREFIX) == true }
    val nm = NotificationManagerCompat.from(context)
    if (activeChats.size < 2) {
      nm.cancel(SUMMARY_ID)
      return
    }
    val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)?.apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NEW_TASK
    }
    val contentPending = launchIntent?.let {
      PendingIntent.getActivity(context, SUMMARY_ID, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    val summary = NotificationCompat.Builder(context, CHANNEL_MESSAGES)
      .setSmallIcon(smallIcon)
      .setContentTitle("Cgram")
      .setContentText("${activeChats.size} conversations with new messages")
      .setStyle(NotificationCompat.InboxStyle().setSummaryText("${activeChats.size} chats"))
      .setGroup(GROUP_KEY)
      .setGroupSummary(true)
      .setAutoCancel(true)
      .setSilent(true)
      .setOnlyAlertOnce(true)
      .apply { if (contentPending != null) setContentIntent(contentPending) }
      .build()
    try {
      nm.notify(SUMMARY_ID, summary)
    } catch (_: SecurityException) {}
  }

  fun clearConversation(context: Context, convId: Int) {
    clearConvState(context, convId)
    val nm = NotificationManagerCompat.from(context)
    nm.cancel(chatTag(convId), chatNotifId(convId))
    updateGroupSummary(context, resolveSmallIcon(context))
  }

  fun extractTapData(intent: Intent?): Map<String, Any?>? {
    if (intent == null) return null
    val convId = intent.getIntExtra(EXTRA_CONV_ID, 0)
    if (convId <= 0) return null
    val data = mapOf(
      "conversation_id" to convId,
      "sender_id" to intent.getIntExtra(EXTRA_SENDER_ID, 0),
      "sender_name" to (intent.getStringExtra(EXTRA_SENDER_NAME) ?: "Chat"),
      "sender_avatar" to intent.getStringExtra(EXTRA_SENDER_AVATAR)?.ifBlank { null },
      "message_id" to intent.getIntExtra(EXTRA_MESSAGE_ID, 0).takeIf { it > 0 }
    )
    intent.removeExtra(EXTRA_CONV_ID)
    return data
  }
}
