#!/usr/bin/env python3
"""Small, privacy-conscious first-party visitor counter for Zhaoye."""

from __future__ import annotations

import hashlib
import hmac
import ipaddress
import json
import os
import secrets
import sqlite3
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path

from flask import Flask, g, jsonify, request


def _parse_csv_env(name: str, default: tuple[str, ...]) -> set[str]:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return set(default)
    return {item.strip().rstrip("/") for item in raw.split(",") if item.strip()}


DB_PATH = Path(os.environ.get(
    "ZHAOYE_ANALYTICS_DB",
    "/var/lib/zhaoye-analytics/analytics.db",
))
ALLOWED_ORIGINS = _parse_csv_env(
    "ZHAOYE_ALLOWED_ORIGINS",
    ("https://zhaoye.8889.hair",),
)
TRUSTED_PROXIES = _parse_csv_env(
    "ZHAOYE_TRUSTED_PROXIES",
    ("127.0.0.1", "::1"),
)
GEO_TIMEOUT_SECONDS = 3.0
GEO_TTL_SECONDS = 86_400
VISIT_GAP_SECONDS = 8
RATE_LIMIT_MAX_ENTRIES = 10_000
STATS_CACHE_TTL_SECONDS = 5.0
GITHUB_REPO_API = "https://api.github.com/repos/Shawn-SU-1/zhaoye"
GITHUB_STARS_TTL_SECONDS = 86_400
GITHUB_STARS_RETRY_SECONDS = 300
COUNTRY_MIGRATION_VERSION = "2"
MAX_MAP_LOCATIONS = 200
FIXED_LOCATION_VISITS = {
    "东莞": 10,
    "東莞": 10,
}

REGION_NAMES = {
    "TW": "中国台湾",
    "HK": "中国香港",
    "MO": "中国澳门",
}
ISO_COUNTRY_NAMES = {
    "CN": "中国",
    "JP": "日本",
    "US": "美国",
    "GB": "英国",
    "SG": "新加坡",
    "KR": "韩国",
    "AU": "澳大利亚",
    "CA": "加拿大",
    "DE": "德国",
    "FR": "法国",
    "NL": "荷兰",
    "MY": "马来西亚",
    "TH": "泰国",
    "VN": "越南",
    "IN": "印度",
    "RU": "俄罗斯",
    "IT": "意大利",
    "ES": "西班牙",
    "CH": "瑞士",
    "NZ": "新西兰",
}
COUNTRY_ALIASES = {
    "taiwan": "中国台湾",
    "taiwan, china": "中国台湾",
    "taiwan province of china": "中国台湾",
    "台湾": "中国台湾",
    "台灣": "中国台湾",
    "中国台湾": "中国台湾",
    "hong kong": "中国香港",
    "hong kong, china": "中国香港",
    "香港": "中国香港",
    "中国香港": "中国香港",
    "macao": "中国澳门",
    "macau": "中国澳门",
    "macao, china": "中国澳门",
    "澳門": "中国澳门",
    "澳门": "中国澳门",
    "中国澳门": "中国澳门",
    "china": "中国",
    "japan": "日本",
    "united states": "美国",
    "united kingdom": "英国",
    "singapore": "新加坡",
    "south korea": "韩国",
}

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 2_048

_rate_lock = threading.Lock()
_last_request_by_visitor: dict[str, float] = {}
_github_stars_lock = threading.Lock()
_github_stars_value: int | None = None
_github_stars_updated_at = 0.0
_github_stars_last_attempt = 0.0
_github_stars_refreshing = False
_stats_cache_lock = threading.Lock()
_stats_cache_payload: dict | None = None
_stats_cache_updated_at = 0.0
_salt_lock = threading.Lock()
_salt_bytes: bytes | None = None


def db_connection() -> sqlite3.Connection:
    connection = sqlite3.connect(DB_PATH)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA busy_timeout=3000")
    return connection


def get_db() -> sqlite3.Connection:
    if "db" not in g:
        g.db = db_connection()
    return g.db


@app.teardown_appcontext
def close_db(_error=None) -> None:
    connection = g.pop("db", None)
    if connection is not None:
        connection.close()


def init_db() -> None:
    global _salt_bytes
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = db_connection()
    try:
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA synchronous=NORMAL")
        connection.executescript(
            """
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS geo_cache (
                visitor_hash TEXT PRIMARY KEY,
                location TEXT NOT NULL,
                country TEXT NOT NULL,
                country_code TEXT NOT NULL,
                lat REAL,
                lon REAL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS visits (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                visitor_hash TEXT NOT NULL,
                location TEXT NOT NULL,
                country TEXT NOT NULL,
                country_code TEXT NOT NULL,
                lat REAL,
                lon REAL,
                visit_date TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_visits_visitor ON visits(visitor_hash);
            CREATE INDEX IF NOT EXISTS idx_visits_location ON visits(location);
            """
        )
        connection.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES('salt', ?)",
            (secrets.token_hex(32),),
        )
        mig = connection.execute(
            "SELECT value FROM settings WHERE key='country_migration_version'"
        ).fetchone()
        if mig is None or mig["value"] != COUNTRY_MIGRATION_VERSION:
            migrate_country_names(connection)
            connection.execute(
                """
                INSERT INTO settings(key, value) VALUES('country_migration_version', ?)
                ON CONFLICT(key) DO UPDATE SET value=excluded.value
                """,
                (COUNTRY_MIGRATION_VERSION,),
            )
        # Failed lookups are not useful cache entries and prevented retries
        # for a whole day. Keep only positive, resolved locations.
        connection.execute(
            "DELETE FROM geo_cache WHERE country_code='' OR lat IS NULL OR lon IS NULL"
        )
        connection.commit()
        with _salt_lock:
            _salt_bytes = None
        invalidate_stats_cache()
    finally:
        connection.close()


def normalize_country(country: str, country_code: str) -> tuple[str, str]:
    code = country_code.strip().upper()
    canonical = REGION_NAMES.get(code)
    if canonical is None:
        raw_country = country.strip()
        canonical = COUNTRY_ALIASES.get(raw_country.casefold())
        if canonical is None and (not raw_country or raw_country.upper() == code):
            canonical = ISO_COUNTRY_NAMES.get(code, raw_country)
        elif canonical is None:
            canonical = raw_country
    return canonical, code


def migrate_country_names(connection: sqlite3.Connection) -> None:
    for code, canonical in {**ISO_COUNTRY_NAMES, **REGION_NAMES}.items():
        connection.execute(
            "UPDATE geo_cache SET country=? WHERE UPPER(country_code)=?",
            (canonical, code),
        )
        connection.execute(
            "UPDATE visits SET country=? WHERE UPPER(country_code)=?",
            (canonical, code),
        )
    for alias, canonical in COUNTRY_ALIASES.items():
        if alias == canonical:
            continue
        connection.execute(
            "UPDATE geo_cache SET country=? WHERE LOWER(TRIM(country))=?",
            (canonical, alias),
        )
        connection.execute(
            "UPDATE visits SET country=? WHERE LOWER(TRIM(country))=?",
            (canonical, alias),
        )


def salt() -> bytes:
    global _salt_bytes
    with _salt_lock:
        if _salt_bytes is not None:
            return _salt_bytes
    row = get_db().execute("SELECT value FROM settings WHERE key='salt'").fetchone()
    value = bytes.fromhex(row["value"])
    with _salt_lock:
        _salt_bytes = value
    return value


def visitor_hash(ip: str) -> str:
    return hmac.new(salt(), ip.encode("utf-8"), hashlib.sha256).hexdigest()


def _is_trusted_proxy(remote_addr: str) -> bool:
    if not remote_addr:
        return False
    try:
        normalized = str(ipaddress.ip_address(remote_addr.strip()))
    except ValueError:
        return False
    return normalized in TRUSTED_PROXIES


def client_ip() -> str:
    remote = (request.remote_addr or "").strip()
    raw = request.headers.get("X-Real-IP", "").strip() if _is_trusted_proxy(remote) else remote
    if not raw:
        raw = remote
    try:
        return str(ipaddress.ip_address(raw))
    except ValueError:
        return ""


def fetch_json(url: str) -> dict:
    req = urllib.request.Request(
        url,
        headers={
            "Accept": "application/json",
            "User-Agent": "Zhaoye-Analytics/1.0",
        },
    )
    with urllib.request.urlopen(req, timeout=GEO_TIMEOUT_SECONDS) as response:
        return json.loads(response.read().decode("utf-8"))


def lookup_provider(name: str, ip: str) -> dict | None:
    try:
        if name == "ipwho.is":
            data = fetch_json(
                f"https://ipwho.is/{urllib.parse.quote(ip)}?lang=zh-CN"
            )
            if not data.get("success"):
                return None
            return {
                "provider": name,
                "country": str(data.get("country") or ""),
                "country_code": str(data.get("country_code") or "").upper(),
                "city": str(data.get("city") or data.get("region") or ""),
                "lat": data.get("latitude"),
                "lon": data.get("longitude"),
            }
        if name == "ipinfo.io":
            data = fetch_json(f"https://ipinfo.io/{urllib.parse.quote(ip)}/json")
            if data.get("bogon") or not data.get("country"):
                return None
            latitude = longitude = None
            loc = str(data.get("loc") or "").split(",")
            if len(loc) == 2:
                try:
                    latitude, longitude = float(loc[0]), float(loc[1])
                except ValueError:
                    pass
            return {
                "provider": name,
                "country": str(data.get("country") or ""),
                "country_code": str(data.get("country") or "").upper(),
                "city": str(data.get("city") or data.get("region") or ""),
                "lat": latitude,
                "lon": longitude,
            }
    except Exception:
        return None
    return None


def lookup_consensus(ip: str) -> dict | None:
    # Sequential primary -> fallback avoids blocking every request on the slower
    # provider's timeout while keeping ipwho.is Chinese city names as primary.
    preferred = lookup_provider("ipwho.is", ip) or lookup_provider("ipinfo.io", ip)
    if preferred is None:
        return None

    country, country_code = normalize_country(
        preferred["country"],
        preferred["country_code"],
    )
    city = preferred["city"] or "未知"
    return {
        "location": city,
        "country": country,
        "country_code": country_code,
        "lat": preferred["lat"],
        "lon": preferred["lon"],
    }


def lookup_location(visitor: str, ip: str) -> dict:
    db = get_db()
    cached = db.execute(
        """
        SELECT location, country, country_code, lat, lon, updated_at
        FROM geo_cache
        WHERE visitor_hash=?
        """,
        (visitor,),
    ).fetchone()
    now = int(time.time())
    if cached is not None and now - cached["updated_at"] < GEO_TTL_SECONDS:
        return {
            "location": cached["location"],
            "country": cached["country"],
            "country_code": cached["country_code"],
            "lat": cached["lat"],
            "lon": cached["lon"],
        }

    result = {
        "location": "未知",
        "country": "",
        "country_code": "",
        "lat": None,
        "lon": None,
    }
    try:
        address = ipaddress.ip_address(ip)
        if address.is_global and not address.is_multicast:
            resolved = lookup_consensus(ip)
            if resolved is not None:
                result = resolved
    except Exception:
        pass

    if result["country_code"] and result["lat"] is not None and result["lon"] is not None:
        db.execute(
            """
            INSERT INTO geo_cache(visitor_hash, location, country, country_code, lat, lon, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(visitor_hash) DO UPDATE SET
              location=excluded.location,
              country=excluded.country,
              country_code=excluded.country_code,
              lat=excluded.lat,
              lon=excluded.lon,
              updated_at=excluded.updated_at
            """,
            (
                visitor,
                result["location"],
                result["country"],
                result["country_code"],
                result["lat"],
                result["lon"],
                now,
            ),
        )
        db.commit()
    return result


def _fetch_github_stars_once() -> int | None:
    try:
        headers = {
            "Accept": "application/vnd.github+json",
            "User-Agent": "Zhaoye-Analytics/1.0",
        }
        token = os.environ.get("ZHAOYE_GITHUB_TOKEN", "").strip()
        if token:
            headers["Authorization"] = f"Bearer {token}"
        req = urllib.request.Request(GITHUB_REPO_API, headers=headers)
        with urllib.request.urlopen(req, timeout=2.5) as response:
            data = json.loads(response.read().decode("utf-8"))
        stars = data.get("stargazers_count")
        if isinstance(stars, int) and stars >= 0:
            return stars
    except Exception:
        return None
    return None


def _refresh_github_stars_worker() -> None:
    global _github_stars_value, _github_stars_updated_at
    global _github_stars_last_attempt, _github_stars_refreshing
    try:
        value = _fetch_github_stars_once()
        finished = time.monotonic()
        with _github_stars_lock:
            _github_stars_last_attempt = finished
            if value is not None:
                _github_stars_value = value
                _github_stars_updated_at = finished
    finally:
        with _github_stars_lock:
            _github_stars_refreshing = False


def github_stars() -> int | None:
    global _github_stars_last_attempt, _github_stars_refreshing
    now = time.monotonic()
    should_refresh = False
    with _github_stars_lock:
        fresh = (
            _github_stars_value is not None
            and now - _github_stars_updated_at < GITHUB_STARS_TTL_SECONDS
        )
        in_backoff = (
            _github_stars_last_attempt > 0.0
            and now - _github_stars_last_attempt < GITHUB_STARS_RETRY_SECONDS
        )
        if not fresh and not in_backoff and not _github_stars_refreshing:
            _github_stars_refreshing = True
            _github_stars_last_attempt = now
            should_refresh = True
        current = _github_stars_value

    if should_refresh:
        thread = threading.Thread(
            target=_refresh_github_stars_worker,
            name="github-stars-refresh",
            daemon=True,
        )
        thread.start()
    return current


def invalidate_stats_cache() -> None:
    global _stats_cache_payload, _stats_cache_updated_at
    with _stats_cache_lock:
        _stats_cache_payload = None
        _stats_cache_updated_at = 0.0


def stats_payload() -> dict:
    global _stats_cache_payload, _stats_cache_updated_at
    now = time.monotonic()
    with _stats_cache_lock:
        if (
            _stats_cache_payload is not None
            and now - _stats_cache_updated_at < STATS_CACHE_TTL_SECONDS
        ):
            return {**_stats_cache_payload, "github_stars": github_stars()}

    db = get_db()
    totals = db.execute(
        "SELECT COUNT(*) AS visits, COUNT(DISTINCT visitor_hash) AS visitors, MAX(created_at) AS updated_at FROM visits"
    ).fetchone()
    locations = db.execute(
        """
        SELECT location, country, country_code,
               AVG(lat) AS lat, AVG(lon) AS lon,
               COUNT(*) AS visits,
               COUNT(DISTINCT visitor_hash) AS visitors
        FROM visits
        WHERE lat IS NOT NULL AND lon IS NOT NULL
        GROUP BY location, country, country_code
        ORDER BY visits DESC, visitors DESC
        LIMIT ?
        """,
        (MAX_MAP_LOCATIONS,),
    ).fetchall()
    city_count = db.execute(
        "SELECT COUNT(DISTINCT location) AS city_count FROM visits WHERE location != '未知'"
    ).fetchone()["city_count"]
    total_views = int(totals["visits"] or 0)
    location_list = []
    for row in locations:
        item = dict(row)
        fixed_visits = FIXED_LOCATION_VISITS.get(str(item.get("location") or "").strip())
        if fixed_visits is not None:
            actual_visits = int(item.get("visits") or 0)
            total_views = max(0, total_views - actual_visits + fixed_visits)
            item["visits"] = fixed_visits
            item["visitors"] = min(int(item.get("visitors") or 0), fixed_visits)
        location_list.append(item)
    location_list.sort(
        key=lambda item: (int(item.get("visits") or 0), int(item.get("visitors") or 0)),
        reverse=True,
    )
    payload = {
        "ok": True,
        "views": total_views,
        "visitors": totals["visitors"],
        "cities": city_count,
        "updated_at": totals["updated_at"],
        "locations": location_list,
    }
    with _stats_cache_lock:
        _stats_cache_payload = payload
        _stats_cache_updated_at = now
    return {**payload, "github_stars": github_stars()}


def _prune_rate_limit_locked(now: float) -> None:
    if len(_last_request_by_visitor) < RATE_LIMIT_MAX_ENTRIES:
        return
    expired = [
        key
        for key, ts in _last_request_by_visitor.items()
        if now - ts >= VISIT_GAP_SECONDS
    ]
    for key in expired:
        del _last_request_by_visitor[key]
    if len(_last_request_by_visitor) >= RATE_LIMIT_MAX_ENTRIES:
        # Evict oldest entries if still at capacity under sustained traffic.
        oldest = sorted(_last_request_by_visitor.items(), key=lambda item: item[1])
        for key, _ in oldest[: len(_last_request_by_visitor) - RATE_LIMIT_MAX_ENTRIES // 2]:
            del _last_request_by_visitor[key]


@app.get("/api/zhaoye/stats")
def stats():
    return jsonify(stats_payload())


@app.post("/api/zhaoye/visit")
def visit():
    origin = request.headers.get("Origin", "").strip().rstrip("/")
    if not origin or origin not in ALLOWED_ORIGINS:
        return jsonify({"ok": False, "error": "origin not allowed"}), 403

    ip = client_ip()
    if not ip:
        return jsonify({"ok": False, "error": "client address unavailable"}), 400
    visitor = visitor_hash(ip)
    now = time.monotonic()
    rate_limited = False
    with _rate_lock:
        previous = _last_request_by_visitor.get(visitor)
        if previous is not None and now - previous < VISIT_GAP_SECONDS:
            rate_limited = True
        else:
            _prune_rate_limit_locked(now)
            _last_request_by_visitor[visitor] = now

    if rate_limited:
        return jsonify({"ok": True, "recorded": False, **stats_payload()})

    location = lookup_location(visitor, ip)
    timestamp = time.gmtime()
    db = get_db()
    db.execute(
        """
        INSERT INTO visits(visitor_hash, location, country, country_code, lat, lon, visit_date, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            visitor,
            location["location"],
            location["country"],
            location["country_code"],
            location["lat"],
            location["lon"],
            time.strftime("%Y-%m-%d", timestamp),
            time.strftime("%Y-%m-%d %H:%M:%S", timestamp),
        ),
    )
    db.commit()
    invalidate_stats_cache()
    return jsonify({"ok": True, "recorded": True, **stats_payload()})


@app.get("/health")
def health():
    return jsonify({"ok": True})


init_db()


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=8090, debug=False)
