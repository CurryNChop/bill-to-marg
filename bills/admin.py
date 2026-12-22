from django.contrib import admin

from .models import Bill, Member, Photo, Shop


class MemberInline(admin.TabularInline):
    model = Member
    extra = 1


@admin.register(Shop)
class ShopAdmin(admin.ModelAdmin):
    list_display = ["name", "created_at"]
    inlines = [MemberInline]


@admin.register(Member)
class MemberAdmin(admin.ModelAdmin):
    list_display = ["user", "shop"]
    list_filter = ["shop"]


class PhotoInline(admin.TabularInline):
    model = Photo
    extra = 0
    fields = ["position", "content_type", "size", "created_at"]
    readonly_fields = ["content_type", "size", "created_at"]


@admin.register(Bill)
class BillAdmin(admin.ModelAdmin):
    list_display = ["supplier", "bill_no", "bill_date", "shop", "read", "created_at", "exported_at"]
    list_filter = ["shop", "read"]
    search_fields = ["supplier", "bill_no", "gstin"]
    inlines = [PhotoInline]
