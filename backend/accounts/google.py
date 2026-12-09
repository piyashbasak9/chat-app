"""Check a Google sign-in token. Google's own server does the hard part (signature check)."""
import json
import urllib.parse
import urllib.request

from django.conf import settings

TOKEN_INFO_URL = "https://oauth2.googleapis.com/tokeninfo?id_token="


def verify_google_token(id_token):
    """Returns {"email", "name"} if the token is a valid Google token for our app, otherwise None."""
    try:
        with urllib.request.urlopen(TOKEN_INFO_URL + urllib.parse.quote(id_token), timeout=10) as response:
            info = json.load(response)
    except Exception:
        return None
    ok = (
        info.get("aud") in settings.GOOGLE_CLIENT_IDS  # token was made for our app, not another app
        and info.get("iss") in ("accounts.google.com", "https://accounts.google.com")
        and str(info.get("email_verified")).lower() == "true"
        and info.get("email")
    )
    return {"email": info["email"].lower(), "name": info.get("name", "")} if ok else None
