"""Keeps uploaded files in the database, for free hosts that erase their disk on every restart.
Turned on with STORE_FILES_IN_DB=1. Files are served by serve_stored_file (see config/urls.py)."""
import mimetypes

from django.core.files.base import ContentFile
from django.core.files.storage import Storage
from django.http import Http404, HttpResponse

from .models import StoredFile


class DatabaseStorage(Storage):
    def _save(self, name, content):
        content_type = mimetypes.guess_type(name)[0] or "application/octet-stream"
        StoredFile.objects.update_or_create(name=name, defaults={"data": content.read(), "content_type": content_type})
        return name

    def _open(self, name, mode="rb"):
        try:
            return ContentFile(bytes(StoredFile.objects.get(name=name).data), name=name)
        except StoredFile.DoesNotExist:
            raise FileNotFoundError(name)

    def exists(self, name):
        return StoredFile.objects.filter(name=name).exists()

    def delete(self, name):
        StoredFile.objects.filter(name=name).delete()

    def size(self, name):
        return len(self._open(name).read())

    def url(self, name):
        return "/media/" + name


def serve_stored_file(request, name):
    stored = StoredFile.objects.filter(name=name).first()
    if not stored:
        raise Http404
    response = HttpResponse(bytes(stored.data), content_type=stored.content_type)
    response["Cache-Control"] = "public, max-age=86400"
    return response
