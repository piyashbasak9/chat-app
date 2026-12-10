"""Serves uploaded files (photos, voice messages) from wherever they are stored: the disk or the database.
It understands "Range" requests, which phones use to play voice messages (they jump around inside the file)."""
import mimetypes
import re

from django.core.exceptions import SuspiciousFileOperation
from django.core.files.storage import default_storage
from django.http import Http404, HttpResponse


def serve_media(request, name):
    try:
        with default_storage.open(name) as file:
            data = file.read()
    except (FileNotFoundError, SuspiciousFileOperation):
        raise Http404
    total = len(data)
    content_type = mimetypes.guess_type(name)[0] or "application/octet-stream"

    wanted = re.fullmatch(r"bytes=(\d*)-(\d*)", request.headers.get("Range", ""))
    if wanted and (wanted.group(1) or wanted.group(2)):
        first, last = wanted.groups()
        if first:
            start, end = int(first), min(int(last or total - 1), total - 1)
        else:  # "bytes=-500" means the last 500 bytes
            start, end = max(total - int(last), 0), total - 1
        if start > end:
            response = HttpResponse(status=416)
            response["Content-Range"] = f"bytes */{total}"
            return response
        response = HttpResponse(data[start : end + 1], status=206, content_type=content_type)
        response["Content-Range"] = f"bytes {start}-{end}/{total}"
    else:
        response = HttpResponse(data, content_type=content_type)
    response["Accept-Ranges"] = "bytes"
    response["Cache-Control"] = "public, max-age=86400"
    return response
