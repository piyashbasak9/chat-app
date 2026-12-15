"""Audio / video calls. The media itself goes through LiveKit Cloud; this server only
decides who may call whom, makes the LiveKit access token, and keeps the ringing state."""
import base64
import hashlib
import hmac
import json
import time
from datetime import timedelta

from django.conf import settings
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import Block, User

from .models import Call, Conversation, Message
from .push import notify


def b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def livekit_token(call, user):
    """A signed pass (JWT) that lets this user join this call's room, for one hour."""
    now = int(time.time())
    header = b64(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    payload = b64(
        json.dumps(
            {
                "iss": settings.LIVEKIT_API_KEY,
                "sub": str(user.pk),
                "name": user.name or "New user",
                "nbf": now,
                "exp": now + 3600,
                "video": {"room": call.room, "roomJoin": True, "canPublish": True, "canSubscribe": True},
            }
        ).encode()
    )
    signature = hmac.new(settings.LIVEKIT_API_SECRET.encode(), f"{header}.{payload}".encode(), hashlib.sha256).digest()
    return f"{header}.{payload}.{b64(signature)}"


def log_call(call):
    """Save a call-history message into the conversation once (atomic so concurrent hang-ups never double-log)."""
    if not Call.objects.filter(pk=call.pk, logged=False).update(logged=True):
        return
    call.logged = True
    chat = Conversation.between(call.caller, call.callee)
    message = Message.objects.create(conversation=chat, sender=call.caller, text=call.summary())
    chat.updated_at = message.created_at
    chat.save(update_fields=["updated_at"])
    # Send a missed-call notification with a "Call back" action when the callee didn't answer.
    if not call.accepted_at and call.current_status() in ("missed", "ended"):
        kind = "video" if call.video else "audio"
        notify(
            call.callee,
            f"Missed {kind} call",
            f"From {call.caller.name or 'Someone'}",
            {
                "type": "missed_call",
                "conversation_id": chat.id,
                "caller_id": call.caller_id,
                "caller_name": call.caller.name or "Someone",
                "video": call.video,
            },
            channel="calls",
            category="missed_call",
        )


def expire_missed_calls(user):
    """Finalize any timed-out ringing calls involving `user` so missed calls appear in their chat."""
    cutoff = timezone.now() - timedelta(seconds=settings.CALL_RING_SECONDS)
    expired = Call.objects.filter(Q(caller=user) | Q(callee=user), status="ringing", created_at__lt=cutoff).select_related("caller", "callee")
    for call in expired:
        call.status = "missed"
        call.save(update_fields=["status"])
        log_call(call)


def call_info(call, me, request, with_token=False):
    other = call.callee if call.caller_id == me.pk else call.caller
    info = {
        "id": call.id,
        "video": call.video,
        "status": call.current_status(),
        "other": {
            "id": other.id,
            "name": other.name or "New user",
            "avatar": request.build_absolute_uri(other.avatar.url) if other.avatar else None,
        },
    }
    if with_token:
        info.update(url=settings.LIVEKIT_URL, token=livekit_token(call, me))
    return info


class CallListView(APIView):
    def post(self, request):
        """Start calling someone: body {"user_id": 5, "video": true}. Returns what the app needs to join the room."""
        if not (settings.LIVEKIT_URL and settings.LIVEKIT_API_KEY and settings.LIVEKIT_API_SECRET):
            return Response({"detail": "Calls are not set up on the server yet."}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
        me = request.user
        other = get_object_or_404(User, pk=request.data.get("user_id"), is_verified=True)
        if other == me or other.pk in Block.hidden_ids(me):
            return Response({"detail": "You can't call this person."}, status=status.HTTP_403_FORBIDDEN)
        for old in Call.objects.filter(caller=me, status="ringing").select_related("caller", "callee"):
            old.status = "ended"
            old.save(update_fields=["status"])
            log_call(old)
        call = Call.objects.create(caller=me, callee=other, video=bool(request.data.get("video")))
        kind = "video" if call.video else "audio"
        notify(
            other,
            f"{me.name or 'Someone'} is calling you",
            f"Incoming {kind} call. Tap to answer.",
            {"type": "call", "call_id": call.id, "caller_id": me.id, "caller_name": me.name or "Someone", "video": call.video},
            channel="calls",
            ttl=settings.CALL_RING_SECONDS,
            category="incoming_call",
        )
        return Response(call_info(call, me, request, with_token=True))


class IncomingCallView(APIView):
    def get(self, request):
        """Calls ringing for me right now (the app asks every few seconds)."""
        expire_missed_calls(request.user)
        hidden = Block.hidden_ids(request.user)
        calls = Call.objects.filter(callee=request.user, status="ringing").exclude(caller__in=hidden).select_related("caller", "callee")
        return Response([call_info(c, request.user, request) for c in calls if c.current_status() == "ringing"])


class CallDetailView(APIView):
    def get_call(self, request, pk):
        call = get_object_or_404(Call.objects.select_related("caller", "callee"), pk=pk)
        if request.user.pk not in (call.caller_id, call.callee_id):
            return None
        return call

    def get(self, request, pk):
        call = self.get_call(request, pk)
        if not call:
            return Response(status=status.HTTP_404_NOT_FOUND)
        if call.status == "ringing" and call.current_status() == "missed":
            call.status = "missed"
            call.save(update_fields=["status"])
            log_call(call)
        return Response(call_info(call, request.user, request))

    def post(self, request, pk):
        """body {"action": "accept" | "decline" | "end"}"""
        call = self.get_call(request, pk)
        if not call:
            return Response(status=status.HTTP_404_NOT_FOUND)
        action = request.data.get("action")
        if action == "accept":
            if request.user != call.callee or call.current_status() != "ringing":
                return Response({"detail": "This call has ended."}, status=status.HTTP_400_BAD_REQUEST)
            call.status = "accepted"
            call.accepted_at = timezone.now()
            call.save(update_fields=["status", "accepted_at"])
            return Response(call_info(call, request.user, request, with_token=True))
        if action in ("decline", "end"):
            if call.status in ("ringing", "accepted"):
                call.status = "declined" if action == "decline" and request.user == call.callee else "ended"
                call.save(update_fields=["status"])
                log_call(call)
            return Response(call_info(call, request.user, request))
        return Response({"detail": "Unknown action."}, status=status.HTTP_400_BAD_REQUEST)
