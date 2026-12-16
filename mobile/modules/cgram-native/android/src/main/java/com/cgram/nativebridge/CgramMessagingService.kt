package com.cgram.nativebridge

import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService
import org.json.JSONObject

class CgramMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    try {
      val bodyStr = remoteMessage.data["body"]
      val dataObj = if (!bodyStr.isNullOrBlank()) JSONObject(bodyStr) else null
      val type = dataObj?.optString("type", "") ?: ""
      val convId = dataObj?.optInt("conversation_id", 0) ?: 0

      if (type == "message" && convId > 0) {
        // User is currently reading this exact chat in foreground -> suppress notification completely.
        if (CgramNotificationHelper.appInForeground && CgramNotificationHelper.openConversationId == convId) {
          return
        }
        // User is inside the app on another screen -> delegate to Expo so the sleek InAppBanner shows.
        if (CgramNotificationHelper.appInForeground) {
          super.onMessageReceived(remoteMessage)
          return
        }
        // App is in background or killed -> show WhatsApp-style stacked MessagingStyle notification with direct Reply.
        val senderId = dataObj?.optInt("sender_id", 0) ?: 0
        val senderName = dataObj?.optString("sender_name", "")?.ifBlank { null }
          ?: remoteMessage.data["title"]
          ?: "New message"
        val senderAvatar = dataObj?.optString("sender_avatar", "")?.ifBlank { null }
        val messageId = dataObj?.optInt("message_id", 0) ?: 0
        val fallbackBody = remoteMessage.data["message"] ?: "New message"
        val messagesArr = dataObj?.optJSONArray("messages")

        CgramNotificationHelper.showMessageNotification(
          context = applicationContext,
          convId = convId,
          senderId = senderId,
          senderName = senderName,
          senderAvatar = senderAvatar,
          messageId = messageId,
          fallbackBody = fallbackBody,
          incomingMessages = messagesArr,
          silentUpdate = false
        )
        return
      }
    } catch (_: Exception) {
      // Fall back to default Expo handler if payload parsing fails.
    }
    super.onMessageReceived(remoteMessage)
  }
}
