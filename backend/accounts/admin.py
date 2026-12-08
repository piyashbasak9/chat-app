from django.contrib import admin

from .models import Photo, User

admin.site.register(User, list_display=["email", "name", "age", "gender", "is_verified", "last_seen"], search_fields=["email", "name"])
admin.site.register(Photo)
