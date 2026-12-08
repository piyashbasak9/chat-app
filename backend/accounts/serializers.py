from rest_framework import serializers

from .models import Photo, User


class PhotoSerializer(serializers.ModelSerializer):
    class Meta:
        model = Photo
        fields = ["id", "image"]


class PublicUserSerializer(serializers.ModelSerializer):
    """What other people may see about a user (no email, no private notes)."""

    is_online = serializers.BooleanField(read_only=True)
    photos = PhotoSerializer(many=True, read_only=True)

    class Meta:
        model = User
        fields = ["id", "name", "age", "gender", "interest", "bio", "avatar", "is_online", "last_seen", "photos"]


class MeSerializer(serializers.ModelSerializer):
    """The logged-in user's own profile. They can edit everything except email."""

    is_online = serializers.BooleanField(read_only=True)
    photos = PhotoSerializer(many=True, read_only=True)

    class Meta:
        model = User
        fields = ["id", "email", "name", "age", "gender", "interest", "bio", "notes", "avatar", "is_online", "photos"]
        read_only_fields = ["email"]

    def validate_age(self, value):
        if value is not None and not 18 <= value <= 100:
            raise serializers.ValidationError("Age must be between 18 and 100.")
        return value
