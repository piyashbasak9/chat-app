from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.urls import include, path

from accounts.db_storage import serve_stored_file

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/", include("accounts.urls")),
    path("api/", include("chat.urls")),
] + (
    [path("media/<path:name>", serve_stored_file)]  # uploads kept in the database
    if settings.STORE_FILES_IN_DB
    else static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
)
