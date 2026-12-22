from getpass import getpass

from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError

from bills.models import Member, Shop


class Command(BaseCommand):
    help = "Create a shop (if new) and a login for it: manage.py addshopuser --shop 'Example Pharmacy' --username example"

    def add_arguments(self, parser):
        parser.add_argument("--shop", required=True)
        parser.add_argument("--username", required=True)

    def handle(self, *args, **opts):
        shop, made = Shop.objects.get_or_create(name=opts["shop"].strip())
        User = get_user_model()
        if User.objects.filter(username=opts["username"]).exists():
            raise CommandError("That username is taken.")
        pw = getpass("Password for the new login: ")
        if pw != getpass("Same password again: "):
            raise CommandError("The passwords don't match.")
        try:
            validate_password(pw)
        except ValidationError as e:
            raise CommandError(" ".join(e.messages))
        user = User.objects.create_user(username=opts["username"], password=pw)
        Member.objects.create(user=user, shop=shop)
        self.stdout.write(self.style.SUCCESS(f"{'Created shop ' + shop.name + ' and ' if made else ''}login {user.username} for {shop.name}."))
