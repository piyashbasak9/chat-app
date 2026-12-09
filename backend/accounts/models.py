import os
import random
import uuid
from datetime import timedelta

from django.conf import settings
from django.contrib.auth.models import AbstractUser, BaseUserManager
from django.db import models
from django.utils import timezone


def random_upload_path(instance, filename):
    """Uploaded files get a random name, so nobody can guess the address of a private photo."""
    return f"{instance._meta.model_name}/{uuid.uuid4().hex}{os.path.splitext(filename)[1].lower()}"


class UserManager(BaseUserManager):
    def create_user(self, email, password=None, **extra):
        email = self.normalize_email(email).lower()
        user = self.model(email=email, **extra)
        user.set_password(password)
        user.save()
        return user

    def create_superuser(self, email, password=None, **extra):
        extra.update(is_staff=True, is_superuser=True, is_verified=True)
        return self.create_user(email, password, **extra)


class User(AbstractUser):
    """A person on the app. Logs in with email (no username)."""

    GENDERS = [("male", "Male"), ("female", "Female"), ("other", "Other")]

    username = None
    email = models.EmailField(unique=True)
    is_verified = models.BooleanField(default=False)

    name = models.CharField(max_length=60, blank=True)
    age = models.PositiveSmallIntegerField(null=True, blank=True)
    gender = models.CharField(max_length=10, choices=GENDERS, blank=True)
    interest = models.CharField(max_length=200, blank=True)  # e.g. "music, travel"
    bio = models.TextField(max_length=500, blank=True)
    notes = models.TextField(max_length=500, blank=True)  # private notes, only the owner sees them
    avatar = models.ImageField(upload_to=random_upload_path, null=True, blank=True)

    last_seen = models.DateTimeField(null=True, blank=True)
    push_token = models.CharField(max_length=200, blank=True)

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = []
    objects = UserManager()

    @property
    def is_online(self):
        if not self.last_seen:
            return False
        return timezone.now() - self.last_seen < timedelta(seconds=settings.ONLINE_WINDOW_SECONDS)

    def __str__(self):
        return self.name or self.email


class Photo(models.Model):
    """One picture in a user's album."""

    owner = models.ForeignKey(User, on_delete=models.CASCADE, related_name="photos")
    image = models.ImageField(upload_to=random_upload_path)
    is_public = models.BooleanField(default=True)  # private photos are only visible to the owner
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]


class EmailCode(models.Model):
    """A 6 digit code emailed to the user. Used to verify email and to reset password."""

    VERIFY, RESET = "verify", "reset"

    email = models.EmailField()
    purpose = models.CharField(max_length=10)
    code = models.CharField(max_length=6)
    created_at = models.DateTimeField(auto_now_add=True)

    @classmethod
    def create(cls, email, purpose):
        cls.objects.filter(email=email, purpose=purpose).delete()  # only the latest code works
        return cls.objects.create(email=email, purpose=purpose, code=f"{random.randint(0, 999999):06d}")

    @classmethod
    def use_code(cls, email, purpose, code):
        """True (and the code is used up) if the code is right and not expired."""
        oldest = timezone.now() - timedelta(minutes=settings.VERIFICATION_CODE_MINUTES)
        found = cls.objects.filter(email=email, purpose=purpose, code=code, created_at__gte=oldest)
        if not found.exists():
            return False
        found.delete()
        return True


class Block(models.Model):
    """`blocker` does not want to see or talk to `blocked`. Works in both directions."""

    blocker = models.ForeignKey(User, on_delete=models.CASCADE, related_name="blocks_made")
    blocked = models.ForeignKey(User, on_delete=models.CASCADE, related_name="blocks_received")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["blocker", "blocked"], name="one_block_per_pair")]

    @classmethod
    def hidden_ids(cls, user):
        """Ids of everyone who is blocked by me, or who blocked me."""
        mine = cls.objects.filter(blocker=user).values_list("blocked_id", flat=True)
        theirs = cls.objects.filter(blocked=user).values_list("blocker_id", flat=True)
        return set(mine) | set(theirs)


class Report(models.Model):
    """A complaint about a user. The team reads these in the admin panel."""

    reporter = models.ForeignKey(User, on_delete=models.CASCADE, related_name="reports_made")
    reported = models.ForeignKey(User, on_delete=models.CASCADE, related_name="reports_received")
    reason = models.CharField(max_length=300)
    created_at = models.DateTimeField(auto_now_add=True)


class StoredFile(models.Model):
    """An uploaded file kept inside the database (used on hosts without a permanent disk)."""

    name = models.CharField(max_length=255, unique=True)
    data = models.BinaryField()
    content_type = models.CharField(max_length=100)
