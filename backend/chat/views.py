from datetime import timedelta

from django.conf import settings
from django.db.models import Count, Max, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import Block, User

from .calls import expire_missed_calls
from .models import Conversation, Message
from .push import notify
from .serializers import MessageSerializer

MAX_UPLOAD_MB = 10
PAGE_SIZE = 100


def conversation_item(conversation, me, request):
    """One row of the home page list."""
    other = conversation.other(me)
    last = conversation.messages.last()
    unread = conversation.messages.filter(read_at=None).exclude(sender=me).count()
    avatar = request.build_absolute_uri(other.avatar.url) if other.avatar else None
    return {
        "id": conversation.id,
        "other": {"id": other.id, "name": other.name or "New user", "avatar": avatar, "is_online": other.is_online},
        "last_message": last.preview() if last else "",
        "last_message_at": last.created_at if last else conversation.updated_at,
        "unread": unread,
    }


class ConversationListView(APIView):
    def get(self, request):
        """My chats, newest first. ?search= filters by the other person's name."""
        expire_missed_calls(request.user)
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
        """People who are online right now, best first (the row at the top of the home page):
        1. people I chatted with in the last 24 hours - the most recent chat first
        2. people I chatted with before - the most messages exchanged first
        3. people I never chatted with - the most recently active first
        """
        me = request.user
        now = timezone.now()
        online = (
            User.objects.filter(is_verified=True, last_seen__gte=now - timedelta(seconds=settings.ONLINE_WINDOW_SECONDS))
            .exclude(pk=me.pk)
            .exclude(pk__in=Block.hidden_ids(me))
        )

        # How much and how recently I chatted with each person: {user id: (messages, last message time)}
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
    parser_classes = [MultiPartParser, FormParser]

    def get_chat(self, request, pk):
        return get_object_or_404(Conversation.for_user(request.user), pk=pk)

    def get(self, request, pk):
        """New messages. The app asks ?after=<last id it has>; the first call gets the latest PAGE_SIZE."""
        expire_missed_calls(request.user)
        chat = self.get_chat(request, pk)
        me = request.user
        messages = chat.messages.all()
        after = request.query_params.get("after", "")
        if after.isdigit():
            messages = messages.filter(id__gt=int(after))
        else:
            messages = chat.messages.filter(id__in=chat.messages.order_by("-id").values("id")[:PAGE_SIZE])

        # Opening the chat = reading it.
        chat.messages.filter(read_at=None).exclude(sender=me).update(read_at=timezone.now())

        other = chat.other(me)
        last_read = chat.messages.filter(sender=me).exclude(read_at=None).last()
        return Response(
            {
                "messages": MessageSerializer(messages, many=True, context={"request": request}).data,
                "other_is_online": other.is_online,
                "other_last_seen": other.last_seen,
                "read_up_to": last_read.id if last_read else 0,  # my messages up to this id were seen
            }
        )

    def post(self, request, pk):
        chat = self.get_chat(request, pk)
        if chat.other(request.user).pk in Block.hidden_ids(request.user):
            return Response({"detail": "You can't message this person."}, status=status.HTTP_403_FORBIDDEN)
        text = request.data.get("text", "").strip()
        image, audio = request.FILES.get("image"), request.FILES.get("audio")
        if not (text or image or audio):
            return Response({"detail": "Message is empty."}, status=status.HTTP_400_BAD_REQUEST)
        for upload in (image, audio):
            if upload and upload.size > MAX_UPLOAD_MB * 1024 * 1024:
                return Response({"detail": f"File is too big (max {MAX_UPLOAD_MB} MB)."}, status=status.HTTP_400_BAD_REQUEST)

        message = Message.objects.create(conversation=chat, sender=request.user, text=text, image=image, audio=audio)
        chat.updated_at = message.created_at
        chat.save(update_fields=["updated_at"])

        notify(
            chat.other(request.user),
            title=request.user.name or "New message",
            body=message.preview(),
            data={"type": "message", "conversation_id": chat.id, "sender_id": request.user.id, "sender_name": request.user.name},
        )
        return Response(MessageSerializer(message, context={"request": request}).data, status=status.HTTP_201_CREATED)


class UnreadCountView(APIView):
    """Total unread messages, for the badge on the Chats tab."""

    def get(self, request):
        count = Message.objects.filter(conversation__in=Conversation.for_user(request.user), read_at=None).exclude(sender=request.user).count()
        return Response({"unread": count})
