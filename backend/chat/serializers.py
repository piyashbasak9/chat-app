from rest_framework import serializers

from .models import Message


class MessageSerializer(serializers.ModelSerializer):
    sender_name = serializers.SerializerMethodField()
    reply_preview = serializers.SerializerMethodField()
    reactions = serializers.SerializerMethodField()
    is_starred = serializers.SerializerMethodField()

    class Meta:
        model = Message
        fields = [
            "id",
            "conversation",
            "client_id",
            "sender",
            "sender_name",
            "text",
            "image",
            "audio",
            "audio_duration",
            "reply_to",
            "reply_preview",
            "forwarded",
            "edited_at",
            "deleted_for_everyone",
            "pinned_at",
            "is_starred",
            "reactions",
            "created_at",
            "delivered_at",
            "read_at",
        ]

    def get_sender_name(self, obj):
        return obj.sender.name or "New user"

    def get_reply_preview(self, obj):
        if not obj.reply_to_id:
            return None
        r = obj.reply_to
        return {
            "id": r.id,
            "sender": r.sender_id,
            "sender_name": r.sender.name or "New user",
            "preview": r.preview(),
        }

    def get_reactions(self, obj):
        request = self.context.get("request")
        me_id = request.user.pk if request and request.user.is_authenticated else None
        grouped = {}
        for r in obj.reactions.all():
            item = grouped.setdefault(r.emoji, {"emoji": r.emoji, "count": 0, "mine": False})
            item["count"] += 1
            if r.user_id == me_id:
                item["mine"] = True
        return list(grouped.values())

    def get_is_starred(self, obj):
        request = self.context.get("request")
        if not request or not request.user.is_authenticated:
            return False
        starred_ids = self.context.get("starred_ids")
        if starred_ids is not None:
            return obj.pk in starred_ids
        return obj.starred_by.filter(pk=request.user.pk).exists()
