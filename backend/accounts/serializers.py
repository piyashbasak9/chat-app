from rest_framework import serializers

from .models import Photo, User


class PhotoSerializer(serializers.ModelSerializer):
    is_public = serializers.BooleanField(default=True)  # explicit default: form uploads that leave it out stay public

    class Meta:
        model = Photo
        fields = ["id", "image", "is_public"]


class PublicUserSerializer(serializers.ModelSerializer):
    """What other people may see about a user (no email, no private notes)."""

    is_online = serializers.BooleanField(read_only=True)
    photos = serializers.SerializerMethodField()  # public photos only
    private_photo_count = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ["id", "name", "age", "gender", "interest", "bio", "avatar", "is_online", "last_seen", "photos", "private_photo_count"]

    def get_photos(self, user):
        return PhotoSerializer(user.photos.filter(is_public=True), many=True, context=self.context).data

    def get_private_photo_count(self, user):
        return user.photos.filter(is_public=False).count()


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
