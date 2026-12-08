from django.utils import timezone
from rest_framework.authentication import TokenAuthentication


class TrackedTokenAuthentication(TokenAuthentication):
    """Normal token login, plus: every API call marks the user as "seen now".
    This is how we know who is online - no extra service needed."""

    def authenticate(self, request):
        result = super().authenticate(request)
        if result:
            user = result[0]
            type(user).objects.filter(pk=user.pk).update(last_seen=timezone.now())
        return result
