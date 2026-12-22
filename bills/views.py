import json
from datetime import datetime

from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.core.exceptions import ObjectDoesNotExist
from django.db import transaction
from django.http import Http404, HttpResponse, JsonResponse
from django.shortcuts import render
from django.utils import timezone
from django.views.decorators.http import require_http_methods

from . import gemini
from .models import Bill, Photo

HEAD_FIELDS = {"supplier": 200, "gstin": 30, "bill_no": 60, "bill_date": 20, "bill_total": 20}
ITEM_FIELDS = ["name", "pack", "company", "hsn", "batch", "expiry", "qty", "free", "mrp", "rate", "disc_pct", "gst_pct", "amount"]
MAX_ITEMS = 300
IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp"}


def shop_of(request):
    try:
        return request.user.member.shop
    except ObjectDoesNotExist:
        return None


def no_shop(request):
    return JsonResponse({"error": "This login isn't linked to a shop yet. Ask the admin to add it to one."}, status=403)


def text(v, limit=120):
    return "" if v is None else str(v).strip()[:limit]


def clean_items(items):
    if not isinstance(items, list):
        return []
    out = []
    for it in items[:MAX_ITEMS]:
        if isinstance(it, dict):
            out.append({k: text(it.get(k), 200 if k == "name" else 60) for k in ITEM_FIELDS})
    return out


def apply_fields(bill, data):
    for k, limit in HEAD_FIELDS.items():
        if k in data:
            setattr(bill, k, text(data.get(k), limit))
    if "items" in data:
        bill.items = clean_items(data.get("items"))
    if "read" in data:
        bill.read = bool(data.get("read"))
    if data.get("taken_at") and not bill.taken_at:
        try:
            bill.taken_at = datetime.fromisoformat(str(data["taken_at"]).replace("Z", "+00:00"))
        except ValueError:
            pass


def bill_json(bill):
    iso = lambda d: d.isoformat() if d else ""
    return {
        "id": bill.id, "supplier": bill.supplier, "gstin": bill.gstin, "bill_no": bill.bill_no,
        "bill_date": bill.bill_date, "bill_total": bill.bill_total, "items": bill.items, "read": bill.read,
        "taken_at": iso(bill.taken_at), "created_at": iso(bill.created_at), "updated_at": iso(bill.updated_at),
        "exported_at": iso(bill.exported_at),
        "created_by": bill.created_by.get_username() if bill.created_by else "",
        "photos": [{"id": p.id, "url": f"/photos/{p.id}"} for p in bill.photos.all().only("id", "position", "bill_id")],
    }


def add_photos(bill, files):
    start = bill.photos.count()
    if start + len(files) > settings.MAX_PHOTOS_PER_BILL:
        raise ValueError(f"A bill can have at most {settings.MAX_PHOTOS_PER_BILL} photos.")
    for i, f in enumerate(files):
        if f.size > settings.MAX_PHOTO_BYTES:
            raise ValueError("A photo is too large. Try again; the page shrinks photos before sending.")
        ctype = (f.content_type or "").split(";")[0]
        if ctype not in IMAGE_TYPES:
            raise ValueError("Only JPEG, PNG or WebP photos can be saved.")
        Photo.objects.create(bill=bill, data=f.read(), size=f.size, content_type=ctype, position=start + i)


def get_bill(request, bill_id):
    shop = shop_of(request)
    try:
        return Bill.objects.get(id=bill_id, shop=shop)
    except Bill.DoesNotExist:
        raise Http404


def body_json(request):
    if request.content_type == "application/json":
        try:
            return json.loads(request.body or b"{}")
        except ValueError:
            return {}
    try:
        return json.loads(request.POST.get("data") or "{}")
    except ValueError:
        return {}


@login_required
def home(request):
    return render(request, "bills/app.html", {"shop": shop_of(request)})


@login_required
@require_http_methods(["GET", "POST"])
def bills_api(request):
    shop = shop_of(request)
    if not shop:
        return no_shop(request)
    if request.method == "GET":
        bills = Bill.objects.filter(shop=shop).select_related("created_by")[:500]
        return JsonResponse({"shop": shop.name, "bills": [bill_json(b) for b in bills]})
    data = body_json(request)
    try:
        with transaction.atomic():
            bill = Bill(shop=shop, created_by=request.user)
            apply_fields(bill, data)
            bill.save()
            add_photos(bill, request.FILES.getlist("photos"))
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=400)
    return JsonResponse(bill_json(bill), status=201)


@login_required
@require_http_methods(["GET", "POST", "DELETE"])
def bill_api(request, bill_id):
    if not shop_of(request):
        return no_shop(request)
    bill = get_bill(request, bill_id)
    if request.method == "GET":
        return JsonResponse(bill_json(bill))
    if request.method == "DELETE":
        bill.delete()
        return JsonResponse({"deleted": True})
    # POST: update fields, drop removed photos, add new ones
    data = body_json(request)
    try:
        with transaction.atomic():
            apply_fields(bill, data)
            if isinstance(data.get("keep_photos"), list):
                keep = {int(x) for x in data["keep_photos"] if str(x).isdigit()}
                bill.photos.exclude(id__in=keep).delete()
            bill.save()
            add_photos(bill, request.FILES.getlist("photos"))
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=400)
    return JsonResponse(bill_json(get_bill(request, bill_id)))


@login_required
@require_http_methods(["POST"])
def photos_api(request, bill_id):
    """Adds photos to a saved bill. The page sends one per request to stay under Vercel's 4.5 MB limit."""
    if not shop_of(request):
        return no_shop(request)
    bill = get_bill(request, bill_id)
    try:
        add_photos(bill, request.FILES.getlist("photos"))
    except ValueError as e:
        return JsonResponse({"error": str(e)}, status=400)
    return JsonResponse(bill_json(bill))


@login_required
@require_http_methods(["POST"])
def read_api(request, bill_id):
    if not shop_of(request):
        return no_shop(request)
    bill = get_bill(request, bill_id)
    images = []
    for p in bill.photos.all():
        images.append((bytes(p.data), p.content_type))
    try:
        got = gemini.read_bill(images)
    except gemini.ReadError as e:
        return JsonResponse({"error": str(e)}, status=502)
    keep_no = bill.bill_no
    apply_fields(bill, got)
    if not bill.bill_no and keep_no:
        bill.bill_no = keep_no
    bill.read = True
    bill.save()
    return JsonResponse(bill_json(get_bill(request, bill_id)))


@login_required
@require_http_methods(["POST"])
def mark_exported_api(request):
    shop = shop_of(request)
    if not shop:
        return no_shop(request)
    ids = [int(x) for x in body_json(request).get("ids", []) if str(x).isdigit()]
    n = Bill.objects.filter(shop=shop, id__in=ids).update(exported_at=timezone.now())
    return JsonResponse({"marked": n})


@login_required
def photo(request, photo_id):
    shop = shop_of(request)
    try:
        p = Photo.objects.select_related("bill").get(id=photo_id, bill__shop=shop)
    except Photo.DoesNotExist:
        raise Http404
    resp = HttpResponse(bytes(p.data), content_type=p.content_type)
    resp["Cache-Control"] = "private, max-age=86400"
    return resp
