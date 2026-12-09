"""Sends email through Brevo's web API (HTTPS). Free hosts like Render block normal SMTP ports.
Turned on by setting BREVO_API_KEY. DEFAULT_FROM_EMAIL must be a sender verified in Brevo."""
import json
import urllib.request
from email.utils import parseaddr

from django.conf import settings
from django.core.mail.backends.base import BaseEmailBackend


class BrevoEmailBackend(BaseEmailBackend):
    def send_messages(self, email_messages):
        sent = 0
        for message in email_messages:
            name, address = parseaddr(message.from_email or settings.DEFAULT_FROM_EMAIL)
            payload = {
                "sender": {"name": name or "Spark", "email": address},
                "to": [{"email": to} for to in message.to],
                "subject": message.subject,
                "textContent": message.body,
            }
            request = urllib.request.Request(
                "https://api.brevo.com/v3/smtp/email",
                json.dumps(payload).encode(),
                {"api-key": settings.BREVO_API_KEY, "Content-Type": "application/json", "Accept": "application/json"},
            )
            try:
                urllib.request.urlopen(request, timeout=15)
                sent += 1
            except Exception:
                if not self.fail_silently:
                    raise
        return sent
