package com.cgram.nativebridge

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.RemoteInput
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

class CgramNotificationActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val action = intent.action ?: return
    val convId = intent.getIntExtra(CgramNotificationHelper.EXTRA_CONV_ID, 0)
    if (convId <= 0) return

    if (action == CgramNotificationHelper.ACTION_DISMISSED) {
      CgramNotificationHelper.clearConvState(context, convId)
      return
    }

    val pending = goAsync()
    val appCtx = context.applicationContext
    val senderId = intent.getIntExtra(CgramNotificationHelper.EXTRA_SENDER_ID, 0)
    val senderName = intent.getStringExtra(CgramNotificationHelper.EXTRA_SENDER_NAME) ?: "Chat"
    val senderAvatar = intent.getStringExtra(CgramNotificationHelper.EXTRA_SENDER_AVATAR)?.ifBlank { null }
    val messageId = intent.getIntExtra(CgramNotificationHelper.EXTRA_MESSAGE_ID, 0)
    val replyText = RemoteInput.getResultsFromIntent(intent)
      ?.getCharSequence(CgramNotificationHelper.EXTRA_REPLY_KEY)
      ?.toString()
      ?.trim()

    Thread {
      try {
        val baseUrl = CgramNotificationHelper.getApiUrl(appCtx)
        val token = CgramNotificationHelper.getAuthToken(appCtx)
        when (action) {
          CgramNotificationHelper.ACTION_REPLY -> {
            if (replyText.isNullOrEmpty()) return@Thread
            val ok = if (baseUrl.isNotBlank() && token.isNotBlank()) {
              val payload = JSONObject().apply {
                put("text", replyText)
                put("client_id", "notif-${UUID.randomUUID()}")
              }
              httpRequest("$baseUrl/api/conversations/$convId/messages/", "POST", token, payload.toString())
            } else {
              false
            }

            val meta = CgramNotificationHelper.loadConvMeta(appCtx, convId)
              ?: CgramNotificationHelper.ConvMeta(convId, senderId, senderName, senderAvatar, messageId, mutableListOf())
            if (ok) {
              // Just like WhatsApp: append our reply silently so the spinner stops and our reply is confirmed inline.
              meta.lines.add(CgramNotificationHelper.ChatLine(fromMe = true, text = replyText, ts = System.currentTimeMillis()))
              CgramNotificationHelper.saveConvMeta(appCtx, meta)
              CgramNotificationHelper.renderNotification(appCtx, meta, silentUpdate = true, statusHint = null)
            } else {
              CgramNotificationHelper.renderNotification(appCtx, meta, silentUpdate = true, statusHint = "Reply failed — tap to open")
            }
          }

          CgramNotificationHelper.ACTION_MARK_READ -> {
            if (baseUrl.isNotBlank() && token.isNotBlank()) {
              httpRequest("$baseUrl/api/conversations/$convId/messages/?limit=1", "GET", token, null)
            }
            CgramNotificationHelper.clearConversation(appCtx, convId)
          }

          CgramNotificationHelper.ACTION_MUTE -> {
            if (baseUrl.isNotBlank() && token.isNotBlank()) {
              httpRequest("$baseUrl/api/conversations/$convId/preferences/", "POST", token, """{"mute":"8h"}""")
            }
            CgramNotificationHelper.clearConversation(appCtx, convId)
          }
        }
      } catch (_: Exception) {
      } finally {
        pending.finish()
      }
    }.start()
  }

  private fun httpRequest(urlStr: String, method: String, token: String, jsonBody: String?): Boolean {
    var conn: HttpURLConnection? = null
    return try {
      conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
        requestMethod = method
        connectTimeout = 8000
        readTimeout = 8000
        setRequestProperty("Authorization", "Token $token")
        setRequestProperty("ngrok-skip-browser-warning", "1")
        if (jsonBody != null) {
          doOutput = true
          setRequestProperty("Content-Type", "application/json; charset=UTF-8")
        }
      }
      if (jsonBody != null) {
        OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(jsonBody) }
      }
      conn.responseCode in 200..299
    } catch (_: Exception) {
      false
    } finally {
      conn?.disconnect()
    }
  }
}
