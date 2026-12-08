from django.conf import settings
from django.core.mail import send_mail


def send_code(email, code, purpose):
    what = "verify your email" if purpose == "verify" else "reset your password"
    send_mail(
        subject=f"Your Spark code: {code}",
        message=f"Use this code to {what}: {code}\n\nIt expires in {settings.VERIFICATION_CODE_MINUTES} minutes.\nIf this wasn't you, ignore this email.",
        from_email=None,  # uses DEFAULT_FROM_EMAIL
        recipient_list=[email],
    )
