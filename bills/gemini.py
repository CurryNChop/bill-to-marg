"""Reads bill photos with Google's Gemini API (a Google AI Studio key)."""
import base64
import json
import logging

import requests
from django.conf import settings

log = logging.getLogger(__name__)

PROMPT = """These photos are the pages, in order, of one Indian pharmaceutical distributor's GST invoice (a purchase bill for a pharmacy).
Read every item line and reply with only JSON in exactly this shape:
{"supplier":"","gstin":"","bill_no":"","bill_date":"DD-MM-YYYY","bill_total":0,"items":[{"name":"","pack":"","company":"","hsn":"","batch":"","expiry":"MM/YY","qty":0,"free":0,"mrp":0,"rate":0,"disc_pct":0,"gst_pct":0,"amount":0}]}
Rules:
- supplier and gstin are the SELLER printed at the top, not the buyer.
- name is the product name exactly as printed; pack is the pack size (e.g. 1X10, 10'S, 100ML); company is the manufacturer if shown.
- batch exactly as printed. expiry as MM/YY.
- qty is the billed quantity in packs. free is the free or bonus quantity (a scheme like 10+1 means qty 10, free 1).
- rate is the purchase rate per pack BEFORE GST (often headed Rate or PTR), never the MRP.
- disc_pct is the item discount percent; if only a discount amount is printed, convert it to a percent of qty x rate. Use 0 if none.
- gst_pct is the total GST percent (CGST + SGST, or IGST).
- amount is the line amount as printed. bill_total is the grand total.
- Use "" or 0 for anything not printed. Never guess or invent lines. Skip totals, tax summary and blank rows."""

URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"


class ReadError(Exception):
    """A reading failure, with a message fit to show the shop."""


def parse_json(text):
    text = (text or "").strip()
    if text.startswith("```"):
        text = text.strip("`")
        text = text[text.find("\n") + 1:] if "\n" in text else text
    try:
        return json.loads(text)
    except ValueError:
        start, end = text.find("{"), text.rfind("}")
        if start >= 0 and end > start:
            return json.loads(text[start:end + 1])
        raise


def read_bill(images):
    """images: list of (bytes, mime_type). Returns the bill as a dict in the PROMPT's shape."""
    if not settings.GEMINI_API_KEY:
        raise ReadError("Reading isn't set up yet: the Google AI Studio key is missing on the server.")
    if not images:
        raise ReadError("This bill has no photos to read.")
    parts = [{"inline_data": {"mime_type": mime, "data": base64.b64encode(data).decode()}} for data, mime in images]
    parts.append({"text": PROMPT})
    body = {"contents": [{"parts": parts}], "generationConfig": {"responseMimeType": "application/json", "temperature": 0}}
    try:
        r = requests.post(URL.format(model=settings.GEMINI_MODEL), json=body, timeout=180,
                          headers={"x-goog-api-key": settings.GEMINI_API_KEY})
    except requests.RequestException as e:
        log.warning("Gemini request failed: %s", e)
        raise ReadError("Couldn't reach Google to read the bill. Try again in a minute.")
    if r.status_code == 429:
        raise ReadError("The Google key has hit its limit for now. Try again later.")
    if r.status_code in (400, 401, 403):
        log.warning("Gemini refused: %s %s", r.status_code, r.text[:500])
        raise ReadError("Google refused the request. The key or model setting on the server may be wrong.")
    if r.status_code >= 300:
        log.warning("Gemini error: %s %s", r.status_code, r.text[:500])
        raise ReadError("Google couldn't read the bill just now. Try again.")
    try:
        cand = r.json()["candidates"][0]
        text = "".join(p.get("text", "") for p in cand["content"]["parts"])
        data = parse_json(text)
    except (KeyError, IndexError, ValueError, TypeError):
        log.warning("Gemini answer not usable: %s", r.text[:500])
        raise ReadError("The reading came back incomplete. Try clearer photos, or read again.")
    if not isinstance(data, dict) or not isinstance(data.get("items"), list):
        raise ReadError("The reading came back incomplete. Try clearer photos, or read again.")
    return data
