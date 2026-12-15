"""Push notifications through Expo's free push service. Runs in a thread so sending a message stays fast."""
import json
import logging
import threading
import urllib.request

from accounts.models import User

EXPO_URL = "https://exp.host/--/api/v2/push/send"
logger = logging.getLogger(__name__)


def _send(user_id, payload):
    try:
        request = urllib.request.Request(
            EXPO_URL,
            json.dumps(payload).encode(),
            {"Content-Type": "application/json", "Accept": "application/json"},
        )
        with urllib.request.urlopen(request, timeout=10) as response:
            result = json.loads(response.read().decode() or "{}")
        ticket = result.get("data")
        if isinstance(ticket, list):
            ticket = ticket[0] if ticket else {}
        if isinstance(ticket, dict) and ticket.get("status") == "error":
            code = (ticket.get("details") or {}).get("error")
            logger.warning("Expo push failed for user %s: %s (%s)", user_id, ticket.get("message"), code)
            if code == "DeviceNotRegistered":
                User.objects.filter(pk=user_id, push_token=payload["to"]).update(push_token="")
    except Exception as exc:
        logger.warning("Expo push request error for user %s: %s", user_id, exc)


def notify(user, title, body, data=None, channel="messages", ttl=None, category=None):
    if not user.push_token:
        return
    payload = {
        "to": user.push_token,
        "title": title,
        "body": body,
        "sound": "default",
        "priority": "high",
        "channelId": channel,
        "data": data or {},
    }
    if ttl is not None:
        payload["ttl"] = ttl
    if category:
        payload["categoryId"] = category
    threading.Thread(target=_send, args=(user.pk, payload), daemon=True).start()
