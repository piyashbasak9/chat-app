import html
import ipaddress
import re
import socket
import urllib.parse
import urllib.request
from datetime import timedelta

from django.conf import settings
from django.core.cache import cache
from django.db.models import Count, Max, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import Block, User

from .calls import expire_missed_calls
from .models import ChatActivity, ChatPreference, Conversation, Message, MessageReaction
from .push import notify
from .serializers import MessageSerializer

MAX_UPLOAD_MB = 10
PAGE_SIZE = 20
MAX_PAGE_SIZE = 100
EDIT_WINDOW_MINUTES = 15
TYPING_TTL_SECONDS = 6


def message_status(message):
    if message.read_at:
        return "seen"
    if message.delivered_at:
        return "delivered"
    return "sent"


def active_typing(conversation, me):
    cutoff = timezone.now() - timedelta(seconds=TYPING_TTL_SECONDS)
    rows = (
        ChatActivity.objects.filter(conversation=conversation, updated_at__gte=cutoff)
        .exclude(user=me)
        .exclude(action="")
        .select_related("user")
    )
    return [{"id": r.user_id, "name": r.user.name or "Someone", "action": r.action} for r in rows]


def typing_summary(typing_list, is_group=False):
    if not typing_list:
        return ""
    first = typing_list[0]
    verb = "recording audio…" if first["action"] == "recording" else "typing…"
    return f"{first['name']} is {verb}" if is_group else verb


def serialize_messages(qs_or_list, request):
    msgs = list(qs_or_list)
    ids = [m.pk for m in msgs]
    starred_ids = set(Message.objects.filter(pk__in=ids, starred_by=request.user).values_list("pk", flat=True)) if ids else set()
    return MessageSerializer(msgs, many=True, context={"request": request, "starred_ids": starred_ids}).data


def conversation_item(conversation, me, request):
    """One row of the home page list."""
    other = conversation.other(me)
    visible = conversation.messages.exclude(deleted_for=me)
    last = visible.last()
    unread = visible.filter(read_at=None).exclude(sender=me).count()
    pref = ChatPreference.objects.filter(conversation=conversation, user=me).first()
    avatar = request.build_absolute_uri(other.avatar.url) if other.avatar else None
    typing = active_typing(conversation, me)
    return {
        "id": conversation.id,
        "other": {"id": other.id, "name": other.name or "New user", "avatar": avatar, "is_online": other.is_online},
        "last_message": last.preview() if last else "",
        "last_message_at": last.created_at if last else conversation.updated_at,
        "last_message_id": last.id if last else None,
        "last_message_mine": bool(last and last.sender_id == me.pk),
        "last_message_status": message_status(last) if (last and last.sender_id == me.pk) else None,
        "typing_text": typing_summary(typing),
        "unread": unread,
        "is_muted": pref.is_muted if pref else False,
        "muted_until": pref.muted_until if pref else None,
        "is_pinned": bool(pref and pref.pinned_at),
        "pinned_at": pref.pinned_at if pref else None,
        "is_archived": bool(pref and pref.archived),
        "marked_unread": bool(pref and pref.marked_unread),
    }


class ConversationListView(APIView):
    def get(self, request):
        """My chats, newest first. ?search= filters by the other person's name."""
        expire_missed_calls(request.user)
        Message.objects.filter(
            conversation__in=Conversation.for_user(request.user),
            delivered_at=None,
        ).exclude(sender=request.user).update(delivered_at=timezone.now())
        hidden = Block.hidden_ids(request.user)
        chats = Conversation.for_user(request.user).filter(messages__isnull=False).exclude(user1__in=hidden).exclude(user2__in=hidden).distinct()
        search = request.query_params.get("search", "").strip()
        if search:
            chats = chats.filter(
                Q(user1__name__icontains=search, user2=request.user) | Q(user2__name__icontains=search, user1=request.user)
            )
        chats = chats.select_related("user1", "user2").order_by("-updated_at")
        return Response([conversation_item(c, request.user, request) for c in chats])

    def post(self, request):
        """Open (or create) the chat with another user: body {"user_id": 5}."""
        other = get_object_or_404(User, pk=request.data.get("user_id"), is_verified=True)
        if other == request.user:
            return Response({"detail": "You can't chat with yourself."}, status=status.HTTP_400_BAD_REQUEST)
        if other.pk in Block.hidden_ids(request.user):
            return Response({"detail": "You can't chat with this person."}, status=status.HTTP_403_FORBIDDEN)
        chat = Conversation.between(request.user, other)
        return Response(conversation_item(chat, request.user, request))


RECENT_CHAT_HOURS = 24


class OnlineUsersView(APIView):
    def get(self, request):
        """People who are online right now, best first."""
        me = request.user
        now = timezone.now()
        online = (
            User.objects.filter(is_verified=True, last_seen__gte=now - timedelta(seconds=settings.ONLINE_WINDOW_SECONDS))
            .exclude(pk=me.pk)
            .exclude(pk__in=Block.hidden_ids(me))
        )

        history = {}
        chats = Conversation.for_user(me).annotate(total=Count("messages"), last=Max("messages__created_at"))
        for chat in chats:
            if chat.total:
                history[chat.other(me).pk] = (chat.total, chat.last)

        recent_since = now - timedelta(hours=RECENT_CHAT_HOURS)

        def rank(user):
            total, last = history.get(user.pk, (0, None))
            if last and last >= recent_since:
                return (0, -last.timestamp())
            if total:
                return (1, -total)
            return (2, -user.last_seen.timestamp())

        people = sorted(online, key=rank)[:30]
        return Response(
            [
                {"id": u.id, "name": u.name or "New user", "avatar": request.build_absolute_uri(u.avatar.url) if u.avatar else None}
                for u in people
            ]
        )


class MessageListView(APIView):
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get_chat(self, request, pk):
        return get_object_or_404(Conversation.for_user(request.user), pk=pk)

    def get(self, request, pk):
        """Messages with incremental polling (?after=), fast pagination (?before=&limit=), and in-chat search (?search=)."""
        chat = self.get_chat(request, pk)
        me = request.user
        visible = chat.messages.exclude(deleted_for=me).select_related("sender", "reply_to", "reply_to__sender").prefetch_related("reactions")

        search = request.query_params.get("search", "").strip()
        if search:
            found = list(visible.filter(deleted_for_everyone=False, text__icontains=search).order_by("-id")[:50])
            return Response({"messages": serialize_messages(reversed(found), request)})

        raw_limit = request.query_params.get("limit", "")
        limit = min(int(raw_limit), MAX_PAGE_SIZE) if raw_limit.isdigit() and int(raw_limit) > 0 else PAGE_SIZE

        # Fast read-only path when scrolling up to load older pages: skip unrelated write/metadata queries.
        before = request.query_params.get("before", "")
        if before.isdigit():
            chunk = list(visible.filter(id__lt=int(before)).order_by("-id")[: limit + 1])
            has_more = len(chunk) > limit
            return Response(
                {
                    "messages": serialize_messages(reversed(chunk[:limit]), request),
                    "has_more": has_more,
                }
            )

        expire_missed_calls(me)
        after = request.query_params.get("after", "")
        since = request.query_params.get("since", "")

        initial_unread = visible.filter(read_at=None).exclude(sender=me).count()
        has_more = False
        updates = []
        if after.isdigit():
            messages = list(visible.filter(id__gt=int(after)))
            if since:
                from django.utils.dateparse import parse_datetime
                dt = parse_datetime(since)
                if dt:
                    updates = list(visible.filter(id__lte=int(after), updated_at__gt=dt)[:50])
        else:
            chunk = list(visible.order_by("-id")[: limit + 1])
            has_more = len(chunk) > limit
            messages = list(reversed(chunk[:limit]))

        now = timezone.now()
        chat.messages.filter(delivered_at=None).exclude(sender=me).update(delivered_at=now)
        chat.messages.filter(read_at=None).exclude(sender=me).update(read_at=now)

        other = chat.other(me)
        last_delivered = chat.messages.filter(sender=me).exclude(delivered_at=None).order_by("id").last()
        last_read = chat.messages.filter(sender=me).exclude(read_at=None).order_by("id").last()
        pinned = list(visible.exclude(pinned_at=None).filter(deleted_for_everyone=False).order_by("-pinned_at")[:5])
        typing = active_typing(chat, me)

        return Response(
            {
                "messages": serialize_messages(messages, request),
                "updates": serialize_messages(updates, request),
                "server_time": now.isoformat(),
                "has_more": has_more,
                "initial_unread_count": initial_unread,
                "other_is_online": other.is_online,
                "other_last_seen": other.last_seen,
                "typing": typing,
                "typing_text": typing_summary(typing),
                "pinned_messages": serialize_messages(pinned, request),
                "delivered_up_to": last_delivered.id if last_delivered else 0,
                "read_up_to": last_read.id if last_read else 0,
            }
        )

    def post(self, request, pk):
        chat = self.get_chat(request, pk)
        if chat.other(request.user).pk in Block.hidden_ids(request.user):
            return Response({"detail": "You can't message this person."}, status=status.HTTP_403_FORBIDDEN)
        client_id = str(request.data.get("client_id", "")).strip()[:64]
        if client_id:
            existing = chat.messages.filter(sender=request.user, client_id=client_id).select_related("sender", "reply_to", "reply_to__sender").prefetch_related("reactions").first()
            if existing:
                return Response(MessageSerializer(existing, context={"request": request}).data, status=status.HTTP_200_OK)

        text = str(request.data.get("text", "")).strip()
        image, audio = request.FILES.get("image"), request.FILES.get("audio")
        if not (text or image or audio):
            return Response({"detail": "Message is empty."}, status=status.HTTP_400_BAD_REQUEST)
        for upload in (image, audio):
            if upload and upload.size > MAX_UPLOAD_MB * 1024 * 1024:
                return Response({"detail": f"File is too big (max {MAX_UPLOAD_MB} MB)."}, status=status.HTTP_400_BAD_REQUEST)

        reply_to = None
        reply_to_id = request.data.get("reply_to")
        if reply_to_id and str(reply_to_id).isdigit():
            reply_to = chat.messages.filter(pk=int(reply_to_id)).first()

        audio_duration = 0
        if audio:
            try:
                audio_duration = max(0, min(36000, int(float(request.data.get("audio_duration") or 0))))
            except (TypeError, ValueError):
                audio_duration = 0

        message = Message.objects.create(
            conversation=chat,
            sender=request.user,
            client_id=client_id,
            text=text,
            image=image,
            audio=audio,
            audio_duration=audio_duration,
            reply_to=reply_to,
            forwarded=str(request.data.get("forwarded", "")).lower() in ("1", "true"),
        )
        # Clear sender's typing indicator and mark incoming messages in this chat as seen (also covers inline notification replies).
        now = timezone.now()
        ChatActivity.objects.filter(conversation=chat, user=request.user).update(action="")
        other = chat.other(request.user)
        chat.messages.filter(sender=other, delivered_at__isnull=True).update(delivered_at=now)
        chat.messages.filter(sender=other, read_at__isnull=True).update(read_at=now)
        ChatPreference.objects.filter(conversation=chat, user=request.user, marked_unread=True).update(marked_unread=False)
        chat.updated_at = message.created_at
        chat.save(update_fields=["updated_at"])

        _notify_new_message(chat, message, request.user, other, request)
        return Response(MessageSerializer(message, context={"request": request}).data, status=status.HTTP_201_CREATED)


def _notify_new_message(chat, message, sender, other, request):
    """Send a grouped push payload containing recent unread messages for WhatsApp-style stacked notifications."""
    pref = ChatPreference.objects.filter(conversation=chat, user=other).first()
    if pref and pref.is_muted:
        return
    unread_qs = chat.messages.filter(sender=sender, read_at__isnull=True, deleted_for_everyone=False)
    unread_count = unread_qs.count()
    recent = list(unread_qs.order_by("-created_at")[:8])
    recent.reverse()
    if not recent:
        recent = [message]
    notify(
        other,
        title=sender.name or "New message",
        body=message.preview(),
        data={
            "type": "message",
            "conversation_id": chat.id,
            "message_id": message.id,
            "sender_id": sender.id,
            "sender_name": sender.name or "New user",
            "sender_avatar": request.build_absolute_uri(sender.avatar.url) if sender.avatar else None,
            "unread_count": max(unread_count, len(recent)),
            "messages": [
                {"id": m.id, "text": m.preview(), "ts": int(m.created_at.timestamp() * 1000)}
                for m in recent
            ],
        },
        channel="messages",
        category="message",
    )


class ChatPreferenceView(APIView):
    """PATCH per-chat preferences: mute ("8h" | "1w" | "always" | "off"), pin, archive, marked_unread, custom_tone, custom_vibrate."""

    def patch(self, request, pk):
        chat = get_object_or_404(Conversation.for_user(request.user), pk=pk)
        pref, _ = ChatPreference.objects.get_or_create(conversation=chat, user=request.user)
        d = request.data
        if "mute" in d:
            m = d["mute"]
            now = timezone.now()
            if m == "8h":
                pref.muted_until = now + timedelta(hours=8)
            elif m == "1w":
                pref.muted_until = now + timedelta(days=7)
            elif m == "always":
                pref.muted_until = now + timedelta(days=3650)
            else:
                pref.muted_until = None
        if "pin" in d:
            if d["pin"]:
                pinned_count = ChatPreference.objects.filter(user=request.user).exclude(pinned_at=None).exclude(pk=pref.pk).count()
                if pinned_count >= 3:
                    return Response({"detail": "You can pin up to 3 chats."}, status=status.HTTP_400_BAD_REQUEST)
                pref.pinned_at = timezone.now()
            else:
                pref.pinned_at = None
        if "archived" in d:
            pref.archived = bool(d["archived"])
        if "marked_unread" in d:
            pref.marked_unread = bool(d["marked_unread"])
        if "custom_tone" in d:
            pref.custom_tone = str(d["custom_tone"] or "")[:40]
        if "custom_vibrate" in d:
            pref.custom_vibrate = bool(d["custom_vibrate"])
        pref.save()
        return Response(conversation_item(chat, request.user, request))

    post = patch


class TypingView(APIView):
    def post(self, request, pk):
        chat = get_object_or_404(Conversation.for_user(request.user), pk=pk)
        action = str(request.data.get("action", "")).strip()
        if action not in ("", "typing", "recording"):
            action = ""
        ChatActivity.objects.update_or_create(conversation=chat, user=request.user, defaults={"action": action})
        return Response(status=status.HTTP_204_NO_CONTENT)


class MessageActionView(APIView):
    """PATCH edits own text message within 15 min; DELETE removes for me or for everyone."""

    def get_message(self, request, pk):
        return get_object_or_404(
            Message.objects.filter(conversation__in=Conversation.for_user(request.user))
            .select_related("sender", "reply_to", "reply_to__sender")
            .prefetch_related("reactions"),
            pk=pk,
        )

    def patch(self, request, pk):
        msg = self.get_message(request, pk)
        if msg.sender_id != request.user.pk:
            return Response({"detail": "You can only edit your own messages."}, status=status.HTTP_403_FORBIDDEN)
        if msg.deleted_for_everyone:
            return Response({"detail": "Deleted messages cannot be edited."}, status=status.HTTP_400_BAD_REQUEST)
        if timezone.now() - msg.created_at > timedelta(minutes=EDIT_WINDOW_MINUTES):
            return Response({"detail": f"Messages can only be edited within {EDIT_WINDOW_MINUTES} minutes."}, status=status.HTTP_400_BAD_REQUEST)
        new_text = str(request.data.get("text", "")).strip()
        if not new_text:
            return Response({"detail": "Message cannot be empty."}, status=status.HTTP_400_BAD_REQUEST)
        msg.text = new_text
        msg.edited_at = timezone.now()
        msg.save(update_fields=["text", "edited_at"])
        return Response(MessageSerializer(msg, context={"request": request}).data)

    def delete(self, request, pk):
        msg = self.get_message(request, pk)
        scope = request.query_params.get("scope", "me")
        if scope == "everyone":
            if msg.sender_id != request.user.pk:
                return Response({"detail": "You can only delete your own messages for everyone."}, status=status.HTTP_403_FORBIDDEN)
            msg.deleted_for_everyone = True
            msg.text = ""
            msg.image = None
            msg.audio = None
            msg.pinned_at = None
            msg.save(update_fields=["deleted_for_everyone", "text", "image", "audio", "pinned_at"])
            return Response(MessageSerializer(msg, context={"request": request}).data)
        msg.deleted_for.add(request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)


class MessageReactView(APIView):
    def post(self, request, pk):
        msg = get_object_or_404(
            Message.objects.filter(conversation__in=Conversation.for_user(request.user))
            .select_related("sender", "reply_to", "reply_to__sender")
            .prefetch_related("reactions"),
            pk=pk,
        )
        emoji = str(request.data.get("emoji", "")).strip()[:16]
        existing = MessageReaction.objects.filter(message=msg, user=request.user).first()
        if not emoji or (existing and existing.emoji == emoji):
            if existing:
                existing.delete()
        elif existing:
            existing.emoji = emoji
            existing.save(update_fields=["emoji"])
        else:
            MessageReaction.objects.create(message=msg, user=request.user, emoji=emoji)
        Message.objects.filter(pk=msg.pk).update(updated_at=timezone.now())
        msg = Message.objects.select_related("sender", "reply_to", "reply_to__sender").prefetch_related("reactions").get(pk=msg.pk)
        return Response(MessageSerializer(msg, context={"request": request}).data)


class MessageStarView(APIView):
    def post(self, request, pk):
        msg = get_object_or_404(
            Message.objects.filter(conversation__in=Conversation.for_user(request.user))
            .select_related("sender", "reply_to", "reply_to__sender")
            .prefetch_related("reactions"),
            pk=pk,
        )
        if msg.starred_by.filter(pk=request.user.pk).exists():
            msg.starred_by.remove(request.user)
        else:
            msg.starred_by.add(request.user)
        return Response(MessageSerializer(msg, context={"request": request}).data)


class MessagePinView(APIView):
    def post(self, request, pk):
        msg = get_object_or_404(
            Message.objects.filter(conversation__in=Conversation.for_user(request.user))
            .select_related("sender", "reply_to", "reply_to__sender")
            .prefetch_related("reactions"),
            pk=pk,
        )
        msg.pinned_at = None if msg.pinned_at else timezone.now()
        msg.save(update_fields=["pinned_at"])
        return Response(MessageSerializer(msg, context={"request": request}).data)


class MessageForwardView(APIView):
    def post(self, request):
        message_ids = request.data.get("message_ids") or []
        conversation_ids = request.data.get("conversation_ids") or []
        my_chats = Conversation.for_user(request.user)
        sources = list(
            Message.objects.filter(pk__in=message_ids, conversation__in=my_chats, deleted_for_everyone=False)
            .exclude(deleted_for=request.user)
            .order_by("created_at", "id")
        )
        targets = list(my_chats.filter(pk__in=conversation_ids))
        hidden = Block.hidden_ids(request.user)
        created = 0
        for target in targets:
            other = target.other(request.user)
            if other.pk in hidden:
                continue
            last_msg = None
            for src in sources:
                msg = Message.objects.create(
                    conversation=target,
                    sender=request.user,
                    text=src.text,
                    image=src.image.name if src.image else None,
                    audio=src.audio.name if src.audio else None,
                    audio_duration=src.audio_duration,
                    forwarded=True,
                )
                target.updated_at = msg.created_at
                target.save(update_fields=["updated_at"])
                last_msg = msg
                created += 1
            if last_msg:
                _notify_new_message(target, last_msg, request.user, other, request)
        return Response({"forwarded": created}, status=status.HTTP_201_CREATED)


class StarredMessagesView(APIView):
    def get(self, request):
        msgs = (
            Message.objects.filter(starred_by=request.user, conversation__in=Conversation.for_user(request.user), deleted_for_everyone=False)
            .exclude(deleted_for=request.user)
            .select_related("sender", "reply_to", "reply_to__sender")
            .prefetch_related("reactions")
            .order_by("-created_at")[:100]
        )
        return Response(serialize_messages(msgs, request))


def _is_safe_public_url(url):
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False
    try:
        ip = ipaddress.ip_address(socket.gethostbyname(parsed.hostname))
        return not (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved)
    except Exception:
        return False


class LinkPreviewView(APIView):
    """Fetches safe OpenGraph / title metadata for a URL so chat bubbles can render link preview cards."""

    def get(self, request):
        url = str(request.query_params.get("url", "")).strip()
        if not url.startswith(("http://", "https://")) or len(url) > 500:
            return Response({"detail": "Invalid URL."}, status=status.HTTP_400_BAD_REQUEST)
        cache_key = f"link_preview:{url}"
        cached = cache.get(cache_key)
        if cached is not None:
            return Response(cached)
        if not _is_safe_public_url(url):
            return Response({"detail": "URL not allowed."}, status=status.HTTP_400_BAD_REQUEST)

        domain = urllib.parse.urlparse(url).netloc
        data = {"url": url, "domain": domain, "title": domain, "description": "", "image": ""}
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "CgramLinkPreview/1.0"})
            with urllib.request.urlopen(req, timeout=4) as res:
                raw = res.read(65536).decode("utf-8", errors="ignore")
            og_title = re.search(r'<meta[^>]+property=["\']og:title["\'][^>]+content=["\']([^"\']+)["\']', raw, re.I)
            title_tag = re.search(r"<title[^>]*>([^<]+)</title>", raw, re.I)
            og_desc = re.search(r'<meta[^>]+(?:property=["\']og:description["\']|name=["\']description["\'])[^>]+content=["\']([^"\']+)["\']', raw, re.I)
            og_img = re.search(r'<meta[^>]+property=["\']og:image["\'][^>]+content=["\']([^"\']+)["\']', raw, re.I)
            if og_title:
                data["title"] = html.unescape(og_title.group(1).strip())[:140]
            elif title_tag:
                data["title"] = html.unescape(title_tag.group(1).strip())[:140]
            if og_desc:
                data["description"] = html.unescape(og_desc.group(1).strip())[:220]
            if og_img:
                data["image"] = urllib.parse.urljoin(url, og_img.group(1).strip())
        except Exception:
            pass
        cache.set(cache_key, data, 3600)
        return Response(data)


class UnreadCountView(APIView):
    """Total unread messages (excluding blocked conversations), for badges."""

    def get(self, request):
        hidden = Block.hidden_ids(request.user)
        chats = Conversation.for_user(request.user).exclude(user1__in=hidden).exclude(user2__in=hidden)
        count = Message.objects.filter(conversation__in=chats, read_at=None).exclude(sender=request.user).exclude(deleted_for=request.user).count()
        return Response({"unread": count})
