from datetime import timedelta

from django.conf import settings
from django.db import models
from django.db.models import Q
from django.utils import timezone

from accounts.models import random_upload_path


class Conversation(models.Model):
    """A chat between exactly two people. user1 always has the smaller id, so a pair has one conversation."""

    user1 = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    user2 = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    updated_at = models.DateTimeField(auto_now_add=True)  # bumped on every new message

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user1", "user2"], name="one_chat_per_pair")]
        ordering = ["-updated_at"]

    @classmethod
    def for_user(cls, user):
        return cls.objects.filter(Q(user1=user) | Q(user2=user))

    @classmethod
    def between(cls, a, b):
        low, high = sorted([a, b], key=lambda u: u.pk)
        return cls.objects.get_or_create(user1=low, user2=high)[0]

    def other(self, user):
        return self.user2 if self.user1_id == user.pk else self.user1


class Message(models.Model):
    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="messages")
    sender = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    client_id = models.CharField(max_length=64, blank=True, db_index=True)
    text = models.TextField(blank=True)
    image = models.ImageField(upload_to=random_upload_path, null=True, blank=True)
    audio = models.FileField(upload_to=random_upload_path, null=True, blank=True)
    audio_duration = models.PositiveIntegerField(default=0)  # voice message length in seconds
    reply_to = models.ForeignKey("self", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    forwarded = models.BooleanField(default=False)
    edited_at = models.DateTimeField(null=True, blank=True)
    deleted_for_everyone = models.BooleanField(default=False)
    pinned_at = models.DateTimeField(null=True, blank=True)
    deleted_for = models.ManyToManyField(settings.AUTH_USER_MODEL, blank=True, related_name="+")
    starred_by = models.ManyToManyField(settings.AUTH_USER_MODEL, blank=True, related_name="starred_messages")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    delivered_at = models.DateTimeField(null=True, blank=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["created_at", "id"]
        indexes = [
            models.Index(fields=["conversation", "-id"]),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["conversation", "sender", "client_id"],
                condition=~Q(client_id=""),
                name="unique_client_id_per_sender_chat",
            )
        ]

    def preview(self):
        """Short text for the chat list and for notifications."""
        if self.deleted_for_everyone:
            return "🚫 This message was deleted"
        if self.text:
            return self.text[:80]
        if self.image:
            return "📷 Photo"
        if self.audio_duration:
            return f"🎤 Voice message {self.audio_duration // 60}:{self.audio_duration % 60:02d}"
        return "🎤 Voice message"


class MessageReaction(models.Model):
    """One emoji reaction per user on a message."""

    message = models.ForeignKey(Message, on_delete=models.CASCADE, related_name="reactions")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    emoji = models.CharField(max_length=16)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["message", "user"], name="one_reaction_per_user_msg")]


class ChatActivity(models.Model):
    """Short-lived typing / recording audio state per user in a conversation."""

    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="activities")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    action = models.CharField(max_length=16, blank=True)  # "", "typing", "recording"
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["conversation", "user"], name="one_activity_per_user_chat")]


class ChatPreference(models.Model):
    """Per-user settings for a conversation: mute, pin, archive, mark-as-unread, custom tone/vibration."""

    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="preferences")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    muted_until = models.DateTimeField(null=True, blank=True)  # far future = always muted
    pinned_at = models.DateTimeField(null=True, blank=True)
    archived = models.BooleanField(default=False)
    marked_unread = models.BooleanField(default=False)
    custom_tone = models.CharField(max_length=40, blank=True)
    custom_vibrate = models.BooleanField(default=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["conversation", "user"], name="one_pref_per_user_chat")]

    @property
    def is_muted(self):
        return bool(self.muted_until and self.muted_until > timezone.now())


class Call(models.Model):
    """An audio or video call. It rings until the other person answers, declines, or CALL_RING_SECONDS pass."""

    caller = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    callee = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    video = models.BooleanField(default=False)
    status = models.CharField(max_length=10, default="ringing")  # ringing, accepted, declined, ended, missed
    created_at = models.DateTimeField(auto_now_add=True)
    accepted_at = models.DateTimeField(null=True, blank=True)
    logged = models.BooleanField(default=False)  # True once written as a message in the conversation

    @property
    def room(self):
        return f"call-{self.pk}"

    def current_status(self):
        """Like status, but a ringing call that nobody answered in time is "missed"."""
        too_old = timezone.now() - self.created_at > timedelta(seconds=settings.CALL_RING_SECONDS)
        return "missed" if self.status == "ringing" and too_old else self.status

    def summary(self, now=None):
        """Short message saved in the conversation when a call finishes."""
        icon = "📹" if self.video else "📞"
        kind = "Video call" if self.video else "Audio call"
        if self.accepted_at:
            secs = max(1, int(((now or timezone.now()) - self.accepted_at).total_seconds()))
            return f"{icon} {kind} · {secs // 60}:{secs % 60:02d}"
        if self.current_status() == "declined":
            return f"{icon} Declined {kind.lower()}"
        return f"{icon} Missed {kind.lower()}"
