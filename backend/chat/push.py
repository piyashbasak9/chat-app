"""Push notifications through Expo's free push service. Runs in a thread so sending a message stays fast."""
import json
import threading
import urllib.request

EXPO_URL = "https://exp.host/--/api/v2/push/send"


def _send(payload):
    try:
        request = urllib.request.Request(
            EXPO_URL, json.dumps(payload).encode(), {"Content-Type": "application/json"}
        )
        urllib.request.urlopen(request, timeout=10)
    except Exception:
        pass  # a failed notification must never break chatting


def notify(user, title, body, data=None, channel="messages"):
    if not user.push_token:
        return
    payload = {"to": user.push_token, "title": title, "body": body, "sound": "default", "priority": "high", "channelId": channel, "data": data or {}}
    threading.Thread(target=_send, args=(payload,), daemon=True).start()
