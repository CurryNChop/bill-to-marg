from django.urls import path

from . import views

urlpatterns = [
    path("", views.home, name="home"),
    path("api/bills", views.bills_api),
    path("api/bills/<int:bill_id>", views.bill_api),
    path("api/bills/<int:bill_id>/photos", views.photos_api),
    path("api/bills/<int:bill_id>/read", views.read_api),
    path("api/bills/mark-exported", views.mark_exported_api),
    path("photos/<int:photo_id>", views.photo),
]
