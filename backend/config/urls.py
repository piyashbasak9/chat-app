from django.contrib import admin
from django.urls import include, path

from accounts.media import serve_media

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/", include("accounts.urls")),
    path("api/", include("chat.urls")),
    path("media/<path:name>", serve_media),  # photos and voice messages
]
