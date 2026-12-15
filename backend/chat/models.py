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
    text = models.TextField(blank=True)
    image = models.ImageField(upload_to=random_upload_path, null=True, blank=True)
    audio = models.FileField(upload_to=random_upload_path, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["id"]

    def preview(self):
        """Short text for the chat list and for notifications."""
        if self.text:
            return self.text[:80]
        return "📷 Photo" if self.image else "🎤 Voice message"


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
