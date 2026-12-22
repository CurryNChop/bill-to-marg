import io
import json
import shutil
import tempfile
from unittest import mock

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings

from . import gemini
from .models import Bill, Member, Photo, Shop

JPEG = b"\xff\xd8\xff\xe0" + b"0" * 100

GOT = {"supplier": "ABC PHARMA", "gstin": "09ABC", "bill_no": "A/1", "bill_date": "21-12-2026", "bill_total": 1050,
       "items": [{"name": "TEST TAB", "pack": "1X10", "batch": "B1", "expiry": "06/28", "qty": 10, "free": 1,
                  "mrp": 120, "rate": 100, "disc_pct": 0, "gst_pct": 5, "amount": 1000}]}


class BillsTests(TestCase):
    def setUp(self):
        self.media = tempfile.mkdtemp()
        self.override = override_settings(MEDIA_ROOT=self.media, GEMINI_API_KEY="test-key")
        self.override.enable()
        U = get_user_model()
        self.shop_a, self.shop_b = Shop.objects.create(name="Shop A"), Shop.objects.create(name="Shop B")
        self.a = U.objects.create_user("a", password="pass-12345")
        self.b = U.objects.create_user("b", password="pass-12345")
        Member.objects.create(user=self.a, shop=self.shop_a)
        Member.objects.create(user=self.b, shop=self.shop_b)

    def tearDown(self):
        self.override.disable()
        shutil.rmtree(self.media, ignore_errors=True)

    def login(self, user):
        self.client.force_login(user, backend="django.contrib.auth.backends.ModelBackend")

    def make_bill(self, **data):
        photo = SimpleUploadedFile("p.jpg", JPEG, content_type="image/jpeg")
        r = self.client.post("/api/bills", {"data": json.dumps(data), "photos": [photo]})
        self.assertEqual(r.status_code, 201, r.content)
        return r.json()

    def test_needs_login(self):
        self.assertEqual(self.client.get("/").status_code, 302)
        self.assertEqual(self.client.get("/api/bills").status_code, 302)

    def test_page_and_login_form(self):
        r = self.client.get("/login/")
        self.assertContains(r, "Sign in")
        self.login(self.a)
        self.assertContains(self.client.get("/"), "Shop A")

    def test_create_list_and_shops_are_separate(self):
        self.login(self.a)
        b = self.make_bill(supplier="X Pharma", taken_at="2026-12-22T10:00:00Z")
        self.assertEqual(len(b["photos"]), 1)
        self.assertEqual(b["created_by"], "a")
        self.assertTrue(b["taken_at"].startswith("2026-12-22"))
        self.assertEqual(len(self.client.get("/api/bills").json()["bills"]), 1)
        self.assertEqual(self.client.get(b["photos"][0]["url"]).status_code, 200)
        self.login(self.b)
        self.assertEqual(self.client.get("/api/bills").json()["bills"], [])
        self.assertEqual(self.client.get(f"/api/bills/{b['id']}").status_code, 404)
        self.assertEqual(self.client.get(b["photos"][0]["url"]).status_code, 404)
        self.assertEqual(self.client.post(f"/api/bills/{b['id']}/read").status_code, 404)
        self.assertEqual(self.client.delete(f"/api/bills/{b['id']}").status_code, 404)
        r = self.client.post("/api/bills/mark-exported", json.dumps({"ids": [b["id"]]}), content_type="application/json")
        self.assertEqual(r.json()["marked"], 0)

    def test_update_fields_and_photos(self):
        self.login(self.a)
        b = self.make_bill()
        extra = SimpleUploadedFile("q.jpg", JPEG, content_type="image/jpeg")
        r = self.client.post(f"/api/bills/{b['id']}", {"data": json.dumps({"supplier": "Y", "items": [{"name": "Z", "bogus": "x"}], "keep_photos": []}), "photos": [extra]})
        got = r.json()
        self.assertEqual(got["supplier"], "Y")
        self.assertEqual(got["items"][0]["name"], "Z")
        self.assertNotIn("bogus", got["items"][0])
        self.assertEqual(len(got["photos"]), 1)
        self.assertNotEqual(got["photos"][0]["id"], b["photos"][0]["id"])
        self.assertEqual(Photo.objects.count(), 1)

    def test_photos_one_at_a_time(self):
        self.login(self.a)
        r = self.client.post("/api/bills", json.dumps({"supplier": "One"}), content_type="application/json")
        bid = r.json()["id"]
        for _ in range(2):
            r = self.client.post(f"/api/bills/{bid}/photos", {"photos": [SimpleUploadedFile("p.jpg", JPEG, content_type="image/jpeg")]})
            self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(len(r.json()["photos"]), 2)
        self.assertEqual(self.client.get(r.json()["photos"][1]["url"]).content, JPEG)
        self.login(self.b)
        r = self.client.post(f"/api/bills/{bid}/photos", {"photos": [SimpleUploadedFile("p.jpg", JPEG, content_type="image/jpeg")]})
        self.assertEqual(r.status_code, 404)

    def test_ensureadmin(self):
        from django.core.management import call_command
        with mock.patch.dict("os.environ", {"ADMIN_USERNAME": "boss", "ADMIN_PASSWORD": "long-pass-123"}):
            call_command("ensureadmin", stdout=io.StringIO())
            call_command("ensureadmin", stdout=io.StringIO())
        self.assertTrue(get_user_model().objects.get(username="boss").is_superuser)

    def test_rejects_non_images(self):
        self.login(self.a)
        bad = SimpleUploadedFile("x.html", b"<html>", content_type="text/html")
        r = self.client.post("/api/bills", {"data": "{}", "photos": [bad]})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(Bill.objects.count(), 0)

    def test_read_with_gemini(self):
        self.login(self.a)
        b = self.make_bill(bill_no="KEEP")
        with mock.patch.object(gemini, "read_bill", return_value=GOT) as rb:
            r = self.client.post(f"/api/bills/{b['id']}/read")
        self.assertEqual(r.status_code, 200)
        got = r.json()
        self.assertTrue(got["read"])
        self.assertEqual(got["supplier"], "ABC PHARMA")
        self.assertEqual(got["bill_no"], "A/1")
        self.assertEqual(got["items"][0]["qty"], "10")
        self.assertEqual(rb.call_args[0][0][0][1], "image/jpeg")

    def test_read_error_is_shown(self):
        self.login(self.a)
        b = self.make_bill()
        with mock.patch.object(gemini, "read_bill", side_effect=gemini.ReadError("Key missing")):
            r = self.client.post(f"/api/bills/{b['id']}/read")
        self.assertEqual(r.status_code, 502)
        self.assertEqual(r.json()["error"], "Key missing")

    def test_gemini_request_shape(self):
        resp = mock.Mock(status_code=200)
        resp.json.return_value = {"candidates": [{"content": {"parts": [{"text": "```json\n" + json.dumps(GOT) + "\n```"}]}}]}
        with mock.patch("requests.post", return_value=resp) as post:
            out = gemini.read_bill([(JPEG, "image/jpeg")])
        self.assertEqual(out["supplier"], "ABC PHARMA")
        kwargs = post.call_args.kwargs
        self.assertEqual(kwargs["headers"]["x-goog-api-key"], "test-key")
        self.assertIn("inline_data", kwargs["json"]["contents"][0]["parts"][0])
        self.assertEqual(kwargs["json"]["generationConfig"]["responseMimeType"], "application/json")
        resp.status_code = 429
        with mock.patch("requests.post", return_value=resp), self.assertRaises(gemini.ReadError):
            gemini.read_bill([(JPEG, "image/jpeg")])

    def test_mark_exported_and_delete(self):
        self.login(self.a)
        b = self.make_bill()
        r = self.client.post("/api/bills/mark-exported", json.dumps({"ids": [b["id"]]}), content_type="application/json")
        self.assertEqual(r.json()["marked"], 1)
        self.assertTrue(self.client.get(f"/api/bills/{b['id']}").json()["exported_at"])
        self.assertEqual(self.client.delete(f"/api/bills/{b['id']}").json()["deleted"], True)
        self.assertEqual(Photo.objects.count(), 0)

    def test_login_without_shop(self):
        U = get_user_model()
        self.login(U.objects.create_user("lonely", password="pass-12345"))
        self.assertEqual(self.client.get("/api/bills").status_code, 403)
        self.assertContains(self.client.get("/"), "linked to a shop")
