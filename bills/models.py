from django.conf import settings
from django.db import models


class Shop(models.Model):
    """One business that uses the app. Its people see only its bills."""
    name = models.CharField(max_length=120, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name


class Member(models.Model):
    """Links a login to the shop it works for."""
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="member")
    shop = models.ForeignKey(Shop, on_delete=models.CASCADE, related_name="members")

    def __str__(self):
        return f"{self.user} at {self.shop}"


class Bill(models.Model):
    shop = models.ForeignKey(Shop, on_delete=models.CASCADE, related_name="bills")
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)
    supplier = models.CharField(max_length=200, blank=True)
    gstin = models.CharField(max_length=30, blank=True)
    bill_no = models.CharField(max_length=60, blank=True)
    bill_date = models.CharField(max_length=20, blank=True)   # as typed or read, DD-MM-YYYY
    bill_total = models.CharField(max_length=20, blank=True)
    items = models.JSONField(default=list, blank=True)
    read = models.BooleanField(default=False)                 # Gemini has read it, or someone typed the items
    taken_at = models.DateTimeField(null=True, blank=True)    # when the first photo was taken
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    exported_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.supplier or 'Bill'} {self.bill_no}".strip()


class Photo(models.Model):
    bill = models.ForeignKey(Bill, on_delete=models.CASCADE, related_name="photos")
    data = models.BinaryField()
    size = models.PositiveIntegerField(default=0)
    content_type = models.CharField(max_length=40, default="image/jpeg")
    position = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["position", "id"]
