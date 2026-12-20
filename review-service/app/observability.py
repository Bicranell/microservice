# app/observability.py
# Log JSON, request ID, dan /health untuk service Flask. Tanpa library tambahan.

import json
import logging
import re
import sys
import time
import uuid
from datetime import datetime, timezone

from flask import g, has_request_context, jsonify, request

# Aturan yang sama dengan gateway: ID dari luar hanya dipercaya kalau bentuknya wajar.
VALID_ID = re.compile(r"[A-Za-z0-9._-]{8,64}")

# Nama level disamakan dengan log gateway.
LEVELS = {"DEBUG": "debug", "INFO": "info", "WARNING": "warn", "ERROR": "error", "CRITICAL": "error"}


class JsonFormatter(logging.Formatter):
    """Satu baris JSON per catatan. Field tambahan dikirim lewat extra={"fields": {...}}."""

    def __init__(self, service):
        super().__init__()
        self.service = service

    def format(self, record):
        entry = {
            "time": datetime.fromtimestamp(record.created, timezone.utc)
            .isoformat(timespec="milliseconds")
            .replace("+00:00", "Z"),
            "level": LEVELS.get(record.levelname, "info"),
            "msg": record.getMessage(),
            "service": self.service,
        }
        # ID request ikut ke setiap catatan yang ditulis selama request berjalan.
        if has_request_context() and "request_id" in g:
            entry["requestId"] = g.request_id
        entry.update(getattr(record, "fields", {}))
        if record.exc_info:
            error = record.exc_info[1]
            entry["error"] = {"name": type(error).__name__, "message": str(error)}
        return json.dumps(entry, ensure_ascii=False)


def propagation_headers():
    """Header yang dipasang pada setiap panggilan ke service lain."""
    if has_request_context() and "request_id" in g:
        return {"X-Request-Id": g.request_id}
    return {}


def install(app, service, stream=None, level=logging.INFO):
    """Memasang log JSON, request ID, access log, dan /health pada aplikasi Flask."""
    handler = logging.StreamHandler(stream or sys.stdout)
    handler.setFormatter(JsonFormatter(service))
    log = logging.getLogger(service)
    log.handlers = [handler]
    log.setLevel(level)
    log.propagate = False
    # app.logger dipakai controller lewat current_app.logger. Arahkan ke handler
    # yang sama supaya catatan yang sudah ada ikut berformat JSON dan membawa
    # requestId, bukan hanya logger bernama service yang dikembalikan di bawah.
    if app.logger is not log:
        app.logger.handlers = [handler]
        app.logger.setLevel(level)
        app.logger.propagate = False
    # Log akses bawaan Werkzeug diganti dengan yang di bawah ini.
    logging.getLogger("werkzeug").setLevel(logging.WARNING)

    @app.before_request
    def start_request():
        incoming = request.headers.get("X-Request-Id", "")
        # fullmatch, bukan match: "$" di Python masih menerima baris baru di ujung teks.
        g.request_id = incoming if VALID_ID.fullmatch(incoming) else str(uuid.uuid4())
        g.started = time.perf_counter()

    @app.after_request
    def finish_request(response):
        response.headers["X-Request-Id"] = g.request_id
        # /health dipanggil terus-menerus oleh pemantau: catat di level debug saja.
        level_name = "debug" if request.path == "/health" else "info"
        log.log(
            logging.getLevelName(level_name.upper()),
            "request selesai",
            extra={
                "fields": {
                    "method": request.method,
                    "path": request.path,
                    "status": response.status_code,
                    "ms": round((time.perf_counter() - g.started) * 1000),
                }
            },
        )
        return response

    @app.get("/health")
    def health():
        return jsonify(status="ok", service=service)

    return log