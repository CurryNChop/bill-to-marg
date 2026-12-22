import os

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = "Create the admin login from ADMIN_USERNAME and ADMIN_PASSWORD if it doesn't exist yet (runs on each deploy)."

    def handle(self, *args, **opts):
        username, password = os.environ.get("ADMIN_USERNAME", "").strip(), os.environ.get("ADMIN_PASSWORD", "")
        if not username or not password:
            self.stdout.write("ADMIN_USERNAME or ADMIN_PASSWORD not set; no admin login created.")
            return
        User = get_user_model()
        if User.objects.filter(username=username).exists():
            self.stdout.write(f"Admin login {username} already exists; left as it is.")
            return
        User.objects.create_superuser(username=username, password=password)
        self.stdout.write(self.style.SUCCESS(f"Created admin login {username}."))
