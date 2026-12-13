# app/clients/product_client.py
# Klien HTTP untuk berbicara dengan product-service. Satu-satunya tempat yang tahu alamat
# dan cara memanggil service itu, lapisan lain cukup memakai fungsi product_exists().

import os

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

# Alamat product-service, dibaca dari environment saat modul di-import.
PRODUCT_SERVICE_URL = os.getenv("PRODUCT_SERVICE_URL", "http://localhost:3000")


class ProductServiceUnavailable(Exception):
    """product-service tidak bisa dihubungi atau sedang bermasalah."""

# Satu sesi dipakai bersama supaya koneksi bisa dipakai ulang.
# total=1 berarti satu pengulangan, jadi paling banyak dua percobaan.
# Hanya GET yang diulang, dan hanya untuk status yang sifatnya sementara.
# Timeout 1 detik per percobaan (pada pemanggilan session.get di bawah) menjaga
# waktu terburuk tetap di bawah batas diam proxy gateway, yaitu 3000 ms (3 detik).
# Tanpa batas ini, product-service yang macet akan membuat request ke
# review-service ikut menggantung, dan gateway menyerah lebih dulu.
retry = Retry(
    total=1,
    backoff_factor=0.1,
    backoff_jitter=0.1,
    status_forcelist=[408, 429, 502, 503, 504],
    allowed_methods=["GET"],
    respect_retry_after_header=True,
    raise_on_status=False,
)
session = requests.Session()
session.mount("http://", HTTPAdapter(max_retries=retry))
session.mount("https://", HTTPAdapter(max_retries=retry))


# True kalau produk ada, False kalau product-service membalas 404.
# Kalau service tidak bisa dijangkau atau membalas error lain, lempar ProductServiceUnavailable.
def product_exists(product_id):
    try:
        response = session.get(f"{PRODUCT_SERVICE_URL}/products/{product_id}", timeout=1)
    except requests.RequestException as exc:
        # Mencakup koneksi ditolak, DNS gagal, dan timeout.
        raise ProductServiceUnavailable("product-service tidak menjawab") from exc

    if response.status_code == 200:
        return True
    if response.status_code == 404:
        return False
    raise ProductServiceUnavailable(f"product-service menjawab {response.status_code}")