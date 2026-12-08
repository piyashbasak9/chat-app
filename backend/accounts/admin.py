from django.contrib import admin

from .models import Block, Photo, Report, User

admin.site.register(User, list_display=["email", "name", "age", "gender", "is_verified", "last_seen"], search_fields=["email", "name"])
admin.site.register(Photo)
admin.site.register(Report, list_display=["reporter", "reported", "reason", "created_at"])
admin.site.register(Block)
