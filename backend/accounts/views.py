from datetime import timedelta

from django.conf import settings
from django.contrib.auth import authenticate
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import generics, status
from rest_framework.authtoken.models import Token
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from .emails import send_code
from .google import verify_google_token
from .models import Block, EmailCode, Report, User
from .serializers import MeSerializer, PhotoSerializer, PublicUserSerializer


def bad(message, code=status.HTTP_400_BAD_REQUEST):
    """Every error looks the same: {"detail": "..."} so the app can just show it."""
    return Response({"detail": message}, status=code)


def token_response(user):
    token, _ = Token.objects.get_or_create(user=user)
    return Response({"token": token.key})


def clean_email(request):
    return str(request.data.get("email", "")).strip().lower()


def check_password(password, user=None):
    """Returns an error message, or None if the password is fine."""
    try:
        validate_password(password, user)
    except ValidationError as e:
        return " ".join(e.messages)


class AuthView(APIView):
    """Base for the public auth endpoints: no login needed, rate limited."""

    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_scope = "auth"


class RegisterView(AuthView):
    def post(self, request):
        email, password = clean_email(request), request.data.get("password", "")
        if "@" not in email:
            return bad("Enter a valid email.")
        error = check_password(password)
        if error:
            return bad(error)
        user = User.objects.filter(email=email).first()
        if user and user.is_verified:
            return bad("This email is already registered. Please log in.")
        if not user:
            user = User(email=email)
        user.set_password(password)
        user.save()
        send_code(email, EmailCode.create(email, EmailCode.VERIFY).code, EmailCode.VERIFY)
        return Response({"detail": "We emailed you a verification code."}, status=status.HTTP_201_CREATED)


class VerifyView(AuthView):
    def post(self, request):
        email = clean_email(request)
        user = User.objects.filter(email=email).first()
        if not user or not EmailCode.use_code(email, EmailCode.VERIFY, str(request.data.get("code", ""))):
            return bad("That code is wrong or expired.")
        user.is_verified = True
        user.save(update_fields=["is_verified"])
        return token_response(user)


class ResendCodeView(AuthView):
    def post(self, request):
        email = clean_email(request)
        if User.objects.filter(email=email, is_verified=False).exists():
            send_code(email, EmailCode.create(email, EmailCode.VERIFY).code, EmailCode.VERIFY)
        return Response({"detail": "If the email is waiting for verification, a new code was sent."})


class LoginView(AuthView):
    def post(self, request):
        email = clean_email(request)
        user = authenticate(request, username=email, password=request.data.get("password", ""))
        if not user:
            return bad("Wrong email or password.", status.HTTP_401_UNAUTHORIZED)
        if not user.is_verified:
            return bad("Please verify your email first.", status.HTTP_403_FORBIDDEN)
        return token_response(user)


class GoogleLoginView(AuthView):
    """Sign in with Google: the app sends Google's id_token, we log the person in. No email code needed."""

    def post(self, request):
        google = verify_google_token(str(request.data.get("id_token", "")))
        if not google:
            return bad("Google sign-in failed. Please try again.", status.HTTP_401_UNAUTHORIZED)
        user, created = User.objects.get_or_create(email=google["email"])
        if created or not user.is_verified:
            # Google proved they own this email. Throw away any password set before that proof.
            user.set_unusable_password()
            user.is_verified = True
        if not user.name:
            user.name = google["name"][:60]
        user.save()
        return token_response(user)


class ForgotPasswordView(AuthView):
    def post(self, request):
        email = clean_email(request)
        if User.objects.filter(email=email, is_verified=True).exists():
            send_code(email, EmailCode.create(email, EmailCode.RESET).code, EmailCode.RESET)
        # Same answer either way, so nobody can use this to find out who has an account.
        return Response({"detail": "If this email has an account, we sent a code."})


class ResetPasswordView(AuthView):
    def post(self, request):
        email, password = clean_email(request), request.data.get("password", "")
        user = User.objects.filter(email=email, is_verified=True).first()
        error = check_password(password, user)
        if error:
            return bad(error)
        if not user or not EmailCode.use_code(email, EmailCode.RESET, str(request.data.get("code", ""))):
            return bad("That code is wrong or expired.")
        user.set_password(password)
        user.save()
        Token.objects.filter(user=user).delete()  # log out old devices
        return Response({"detail": "Password changed. You can log in now."})


class LogoutView(APIView):
    def post(self, request):
        request.user.push_token = ""  # stop notifications on this phone
        request.user.save(update_fields=["push_token"])
        Token.objects.filter(user=request.user).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class MeView(generics.RetrieveUpdateDestroyAPIView):
    """GET / PATCH / DELETE my own profile."""

    serializer_class = MeSerializer
    parser_classes = [JSONParser, MultiPartParser, FormParser]

    def get_object(self):
        return self.request.user


class PushTokenView(APIView):
    def post(self, request):
        request.user.push_token = str(request.data.get("token", ""))[:200]
        request.user.save(update_fields=["push_token"])
        return Response(status=status.HTTP_204_NO_CONTENT)


class MyPhotosView(generics.ListCreateAPIView):
    serializer_class = PhotoSerializer
    parser_classes = [MultiPartParser]
    MAX_PHOTOS = 12

    def get_queryset(self):
        return self.request.user.photos.all()

    def create(self, request, *args, **kwargs):
        if self.get_queryset().count() >= self.MAX_PHOTOS:
            return bad(f"Your album is full ({self.MAX_PHOTOS} photos max).")
        return super().create(request, *args, **kwargs)

    def perform_create(self, serializer):
        serializer.save(owner=self.request.user)


class MyPhotoView(generics.UpdateAPIView, generics.DestroyAPIView):
    """PATCH {"is_public": false} to make a photo private, DELETE to remove it."""

    serializer_class = PhotoSerializer
    http_method_names = ["patch", "delete", "options"]

    def get_queryset(self):
        return self.request.user.photos.all()


class UserListView(generics.ListAPIView):
    """Everyone else. Filters: ?search= &gender= &min_age= &max_age= &online=1"""

    serializer_class = PublicUserSerializer

    def get_queryset(self):
        q = self.request.query_params
        hidden = Block.hidden_ids(self.request.user) | {self.request.user.pk}
        users = User.objects.filter(is_verified=True, is_active=True).exclude(name="").exclude(pk__in=hidden)
        if q.get("search"):
            users = users.filter(name__icontains=q["search"])
        if q.get("gender") in ("male", "female", "other"):
            users = users.filter(gender=q["gender"])
        if q.get("min_age", "").isdigit():
            users = users.filter(age__gte=int(q["min_age"]))
        if q.get("max_age", "").isdigit():
            users = users.filter(age__lte=int(q["max_age"]))
        if q.get("online") == "1":
            since = timezone.now() - timedelta(seconds=settings.ONLINE_WINDOW_SECONDS)
            users = users.filter(last_seen__gte=since)
        return users.order_by("-last_seen")[:100]


class UserDetailView(generics.RetrieveAPIView):
    serializer_class = PublicUserSerializer

    def get_queryset(self):
        return User.objects.filter(is_verified=True, is_active=True).exclude(pk__in=Block.hidden_ids(self.request.user))


class BlockedListView(generics.ListAPIView):
    """The people I have blocked (so the app can offer "Unblock")."""

    serializer_class = PublicUserSerializer

    def get_queryset(self):
        return User.objects.filter(blocks_received__blocker=self.request.user)


class BlockView(APIView):
    """POST blocks the user, DELETE unblocks."""

    def post(self, request, pk):
        other = get_object_or_404(User, pk=pk)
        if other != request.user:
            Block.objects.get_or_create(blocker=request.user, blocked=other)
        return Response(status=status.HTTP_204_NO_CONTENT)

    def delete(self, request, pk):
        Block.objects.filter(blocker=request.user, blocked_id=pk).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class ReportView(APIView):
    def post(self, request, pk):
        other = get_object_or_404(User, pk=pk)
        reason = str(request.data.get("reason", "")).strip()[:300]
        if not reason:
            return bad("Please tell us what happened.")
        Report.objects.create(reporter=request.user, reported=other, reason=reason)
        return Response({"detail": "Thank you. We will review this report."}, status=status.HTTP_201_CREATED)
