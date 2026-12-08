from django.core.management.base import BaseCommand

from accounts.models import User

PEOPLE = [
    ("anna@demo.com", "Anna", 24, "female", "music, travel", "Coffee lover and amateur photographer."),
    ("ben@demo.com", "Ben", 28, "male", "football, cooking", "Chef by day, gamer by night."),
    ("clara@demo.com", "Clara", 26, "female", "books, hiking", "Looking for good conversation."),
    ("dan@demo.com", "Dan", 31, "male", "movies, cycling", "Weekend adventurer."),
    ("eli@demo.com", "Eli", 29, "other", "art, yoga", "Creative soul."),
]


class Command(BaseCommand):
    help = "Create a few demo users (password: demo12345) so the app is not empty."

    def handle(self, *args, **options):
        for email, name, age, gender, interest, bio in PEOPLE:
            user, created = User.objects.get_or_create(email=email, defaults=dict(name=name, age=age, gender=gender, interest=interest, bio=bio, is_verified=True))
            if created:
                user.set_password("demo12345")
                user.save()
        self.stdout.write(self.style.SUCCESS("Demo users ready: anna@demo.com, ben@demo.com ... password demo12345"))
