#!/usr/bin/env python3
"""Small, privacy-conscious first-party visitor counter for Zhaoye."""

from __future__ import annotations

import hashlib
import hmac
import ipaddress
import json
import math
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


def _normalize_ip(raw: str) -> str:
    candidate = (raw or "").strip()
    if not candidate:
        return ""
    try:
        address = ipaddress.ip_address(candidate)
    except ValueError:
        return ""
    if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped is not None:
        address = address.ipv4_mapped
    return str(address)


def _parse_proxy_env(name: str, default: tuple[str, ...]) -> set[str]:
    result: set[str] = set()
    for item in _parse_csv_env(name, default):
        normalized = _normalize_ip(item)
        if normalized:
            result.add(normalized)
    return result


DB_PATH = Path(os.environ.get(
    "ZHAOYE_ANALYTICS_DB",
    "/var/lib/zhaoye-analytics/analytics.db",
))
ALLOWED_ORIGINS = _parse_csv_env(
    "ZHAOYE_ALLOWED_ORIGINS",
    ("https://zhaoye.8889.hair",),
)
TRUSTED_PROXIES = _parse_proxy_env(
    "ZHAOYE_TRUSTED_PROXIES",
    ("127.0.0.1", "::1"),
)
GEO_TIMEOUT_SECONDS = 3.0
GEO_TTL_SECONDS = 86_400
GEO_NEGATIVE_TTL_SECONDS = 180.0
GEO_PROVIDER_BACKOFF_SECONDS = 60.0
GEO_NEGATIVE_CACHE_MAX_ENTRIES = 10_000
VISIT_GAP_SECONDS = 8
RATE_LIMIT_MAX_ENTRIES = 10_000
STATS_CACHE_TTL_SECONDS = 5.0
GITHUB_REPO_API = "https://api.github.com/repos/Shawn-SU-1/zhaoye"
GITHUB_STARS_TTL_SECONDS = 86_400
GITHUB_STARS_RETRY_SECONDS = 300
COUNTRY_MIGRATION_VERSION = "3"
MAX_MAP_LOCATIONS = 200
FIXED_LOCATION_VISITS = {
    "东莞": 10,
}
CHINESE_CITY_ALIASES = {
    "東莞": "东莞",
    "紹興": "绍兴",
    "濟南": "济南",
    "蘇州": "苏州",
    "武漢": "武汉",
    "廈門": "厦门",
    "澳門": "澳门",
    "屏東": "屏东",
    "無錫": "无锡",
    "大連": "大连",
    "石家莊": "石家庄",
    "烏魯木齊": "乌鲁木齐",
    "青島": "青岛",
    "南寧": "南宁",
    "瀋陽": "沈阳",
    "長沙": "长沙",
    "鄭州": "郑州",
    "哈爾濱": "哈尔滨",
    "寧波": "宁波",
    "溫州": "温州",
    "洛杉磯": "洛杉矶",
}
ENGLISH_CITY_ALIASES = {
    "dongguan": "东莞",
    "dongguan city": "东莞",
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
_stats_cache_generation = 0
_geo_cache_lock = threading.Lock()
_geo_negative_cache: dict[str, float] = {}
_geo_provider_backoff_until: dict[str, float] = {}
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
            migrate_city_names(connection)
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


def _parse_coord(value: object, low: float, high: float) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, str):
        value = value.strip()
        if not value:
            return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(num) or num < low or num > high:
        return None
    return num


def _valid_coords(lat: object, lon: object) -> tuple[float, float] | None:
    parsed_lat = _parse_coord(lat, -90.0, 90.0)
    parsed_lon = _parse_coord(lon, -180.0, 180.0)
    if parsed_lat is None or parsed_lon is None:
        return None
    return parsed_lat, parsed_lon


def normalize_location(location: str, country_code: str = "") -> str:
    raw = str(location or "").strip()
    if not raw:
        return "未知"
    if raw in CHINESE_CITY_ALIASES:
        return CHINESE_CITY_ALIASES[raw]
    code = str(country_code or "").strip().upper()
    if code in ("", "CN"):
        alias = ENGLISH_CITY_ALIASES.get(raw.casefold())
        if alias is not None:
            return alias
    return raw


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


def migrate_city_names(connection: sqlite3.Connection) -> None:
    for alias, canonical in CHINESE_CITY_ALIASES.items():
        connection.execute(
            "UPDATE geo_cache SET location=? WHERE TRIM(location)=?",
            (canonical, alias),
        )
        connection.execute(
            "UPDATE visits SET location=? WHERE TRIM(location)=?",
            (canonical, alias),
        )
    for alias, canonical in ENGLISH_CITY_ALIASES.items():
        connection.execute(
            "UPDATE geo_cache SET location=? WHERE LOWER(TRIM(location))=? AND (country_code='' OR UPPER(country_code)='CN')",
            (canonical, alias),
        )
        connection.execute(
            "UPDATE visits SET location=? WHERE LOWER(TRIM(location))=? AND (country_code='' OR UPPER(country_code)='CN')",
            (canonical, alias),
        )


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
    normalized = _normalize_ip(remote_addr)
    return bool(normalized) and normalized in TRUSTED_PROXIES


def client_ip() -> str:
    remote = (request.remote_addr or "").strip()
    raw = request.headers.get("X-Real-IP", "").strip() if _is_trusted_proxy(remote) else remote
    if not raw:
        raw = remote
    return _normalize_ip(raw)


def _prune_geo_negative_cache_locked(now: float) -> None:
    if len(_geo_negative_cache) < GEO_NEGATIVE_CACHE_MAX_ENTRIES:
        return
    expired = [
        key
        for key, ts in _geo_negative_cache.items()
        if now - ts >= GEO_NEGATIVE_TTL_SECONDS
    ]
    for key in expired:
        del _geo_negative_cache[key]
    if len(_geo_negative_cache) >= GEO_NEGATIVE_CACHE_MAX_ENTRIES:
        oldest = sorted(_geo_negative_cache.items(), key=lambda item: item[1])
        for key, _ in oldest[: len(_geo_negative_cache) - GEO_NEGATIVE_CACHE_MAX_ENTRIES // 2]:
            del _geo_negative_cache[key]


def _is_provider_in_backoff(name: str, now: float) -> bool:
    with _geo_cache_lock:
        until = _geo_provider_backoff_until.get(name)
        if until is None:
            return False
        if now < until:
            return True
        _geo_provider_backoff_until.pop(name, None)
        return False


def _mark_provider_failure(name: str) -> None:
    now = time.monotonic()
    with _geo_cache_lock:
        _geo_provider_backoff_until[name] = now + GEO_PROVIDER_BACKOFF_SECONDS


def _clear_provider_failure(name: str) -> None:
    with _geo_cache_lock:
        _geo_provider_backoff_until.pop(name, None)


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
            _clear_provider_failure(name)
            if not data.get("success"):
                return None
            coords = _valid_coords(data.get("latitude"), data.get("longitude"))
            country_code = str(data.get("country_code") or "").strip().upper()
            if coords is None or not country_code:
                return None
            return {
                "provider": name,
                "country": str(data.get("country") or "").strip(),
                "country_code": country_code,
                "city": str(data.get("city") or data.get("region") or "").strip(),
                "lat": coords[0],
                "lon": coords[1],
            }
        if name == "ipinfo.io":
            data = fetch_json(f"https://ipinfo.io/{urllib.parse.quote(ip)}/json")
            _clear_provider_failure(name)
            country_code = str(data.get("country") or "").strip().upper()
            if data.get("bogon") or not country_code:
                return None
            coords = None
            loc = str(data.get("loc") or "").split(",")
            if len(loc) == 2:
                coords = _valid_coords(loc[0], loc[1])
            if coords is None:
                return None
            return {
                "provider": name,
                "country": country_code,
                "country_code": country_code,
                "city": str(data.get("city") or data.get("region") or "").strip(),
                "lat": coords[0],
                "lon": coords[1],
            }
    except Exception:
        _mark_provider_failure(name)
        return None
    return None


def lookup_consensus(ip: str) -> dict | None:
    # Sequential primary -> fallback avoids blocking every request on the slower
    # provider's timeout while keeping ipwho.is Chinese city names as primary.
    now = time.monotonic()
    preferred = None
    for provider in ("ipwho.is", "ipinfo.io"):
        if _is_provider_in_backoff(provider, now):
            continue
        preferred = lookup_provider(provider, ip)
        if preferred is not None:
            break
    if preferred is None:
        return None

    country, country_code = normalize_country(
        preferred["country"],
        preferred["country_code"],
    )
    city = normalize_location(preferred["city"], country_code)
    coords = _valid_coords(preferred.get("lat"), preferred.get("lon"))
    lat, lon = coords if coords is not None else (None, None)
    return {
        "location": city,
        "country": country,
        "country_code": country_code,
        "lat": lat,
        "lon": lon,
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
        coords = _valid_coords(cached["lat"], cached["lon"])
        if coords is not None:
            country, country_code = normalize_country(
                cached["country"],
                cached["country_code"],
            )
            return {
                "location": normalize_location(cached["location"], country_code),
                "country": country,
                "country_code": country_code,
                "lat": coords[0],
                "lon": coords[1],
            }

    result = {
        "location": "未知",
        "country": "",
        "country_code": "",
        "lat": None,
        "lon": None,
    }
    now_mono = time.monotonic()
    with _geo_cache_lock:
        neg_ts = _geo_negative_cache.get(visitor)
        if neg_ts is not None:
            if now_mono - neg_ts < GEO_NEGATIVE_TTL_SECONDS:
                return result
            _geo_negative_cache.pop(visitor, None)

    should_lookup = False
    try:
        address = ipaddress.ip_address(ip)
        if address.is_global and not address.is_multicast:
            should_lookup = True
            resolved = lookup_consensus(ip)
            if resolved is not None:
                result = resolved
    except Exception:
        pass

    if should_lookup and not (result["country_code"] and result["lat"] is not None and result["lon"] is not None):
        with _geo_cache_lock:
            _prune_geo_negative_cache_locked(now_mono)
            _geo_negative_cache[visitor] = now_mono

    if result["country_code"] and result["lat"] is not None and result["lon"] is not None:
        with _geo_cache_lock:
            _geo_negative_cache.pop(visitor, None)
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
        if isinstance(stars, int) and not isinstance(stars, bool) and stars >= 0:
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
        try:
            thread = threading.Thread(
                target=_refresh_github_stars_worker,
                name="github-stars-refresh",
                daemon=True,
            )
            thread.start()
        except Exception:
            with _github_stars_lock:
                _github_stars_refreshing = False
    return current


def invalidate_stats_cache() -> None:
    global _stats_cache_payload, _stats_cache_updated_at, _stats_cache_generation
    with _stats_cache_lock:
        _stats_cache_generation += 1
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
        generation = _stats_cache_generation

    db = get_db()
    totals = db.execute(
        "SELECT COUNT(*) AS visits, COUNT(DISTINCT visitor_hash) AS visitors, MAX(created_at) AS updated_at FROM visits"
    ).fetchone()
    raw_locations = db.execute(
        """
        SELECT location, country, country_code,
               AVG(lat) AS lat, AVG(lon) AS lon,
               COUNT(*) AS visits,
               COUNT(DISTINCT visitor_hash) AS visitors
        FROM visits
        WHERE lat IS NOT NULL AND lon IS NOT NULL
          AND lat BETWEEN -90 AND 90
          AND lon BETWEEN -180 AND 180
        GROUP BY location, country, country_code
        """
    ).fetchall()

    merged: dict[tuple[str, str, str], dict] = {}
    for row in raw_locations:
        coords = _valid_coords(row["lat"], row["lon"])
        if coords is None:
            continue
        raw_loc = str(row["location"] or "")
        raw_country = str(row["country"] or "")
        raw_code = str(row["country_code"] or "")
        norm_country, norm_code = normalize_country(raw_country, raw_code)
        norm_loc = normalize_location(raw_loc, norm_code)
        if not norm_loc or norm_loc == "未知":
            continue
        lat, lon = coords
        visits = int(row["visits"] or 0)
        visitors = int(row["visitors"] or 0)
        key = (norm_loc, norm_country, norm_code)
        raw_ref = (raw_loc, raw_country, raw_code)
        existing = merged.get(key)
        if existing is None:
            merged[key] = {
                "location": norm_loc,
                "country": norm_country,
                "country_code": norm_code,
                "lat": lat,
                "lon": lon,
                "visits": visits,
                "visitors": visitors,
                "_raw_refs": [raw_ref],
            }
        else:
            prev_w = max(1, existing["visits"])
            add_w = max(1, visits)
            total_w = prev_w + add_w
            existing["lat"] = (existing["lat"] * prev_w + lat * add_w) / total_w
            existing["lon"] = (existing["lon"] * prev_w + lon * add_w) / total_w
            existing["visits"] += visits
            existing["visitors"] += visitors
            existing["_raw_refs"].append(raw_ref)

    for item in merged.values():
        refs = item["_raw_refs"]
        if len(refs) > 1:
            clauses = " OR ".join(
                "(location=? AND country=? AND country_code=?)" for _ in refs
            )
            params: list[str] = []
            for raw_loc, raw_country, raw_code in refs:
                params.extend((raw_loc, raw_country, raw_code))
            distinct_row = db.execute(
                f"SELECT COUNT(DISTINCT visitor_hash) AS visitors FROM visits WHERE lat IS NOT NULL AND lon IS NOT NULL AND lat BETWEEN -90 AND 90 AND lon BETWEEN -180 AND 180 AND ({clauses})",
                params,
            ).fetchone()
            item["visitors"] = int(distinct_row["visitors"] or 0)

    total_views = int(totals["visits"] or 0)
    raw_total_visitors = int(totals["visitors"] or 0)
    capped_refs: list[tuple[str, str, str]] = []
    capped_visitors_sum = 0
    visitors_were_capped = False
    location_list: list[dict] = []
    for item in merged.values():
        refs = item.pop("_raw_refs")
        cap_visits = FIXED_LOCATION_VISITS.get(item["location"])
        if cap_visits is not None:
            actual_visits = int(item["visits"])
            actual_visitors = int(item["visitors"])
            capped_visits = min(actual_visits, cap_visits)
            total_views = max(0, total_views - actual_visits + capped_visits)
            item["visits"] = capped_visits
            item["visitors"] = min(actual_visitors, capped_visits)
            if actual_visitors > item["visitors"]:
                visitors_were_capped = True
                capped_refs.extend(refs)
                capped_visitors_sum += item["visitors"]
        location_list.append(item)

    if visitors_were_capped and capped_refs:
        clauses = " OR ".join(
            "(location=? AND country=? AND country_code=?)" for _ in capped_refs
        )
        params = []
        for raw_loc, raw_country, raw_code in capped_refs:
            params.extend((raw_loc, raw_country, raw_code))
        non_capped_row = db.execute(
            f"SELECT COUNT(DISTINCT visitor_hash) AS visitors FROM visits WHERE lat IS NOT NULL AND lon IS NOT NULL AND lat BETWEEN -90 AND 90 AND lon BETWEEN -180 AND 180 AND NOT ({clauses})",
            params,
        ).fetchone()
        non_capped_visitors = int(non_capped_row["visitors"] or 0)
        total_visitors = min(
            total_views,
            raw_total_visitors,
            non_capped_visitors + capped_visitors_sum,
        )
    else:
        total_visitors = min(raw_total_visitors, total_views)

    city_count = len(location_list)
    location_list.sort(
        key=lambda item: (int(item["visits"]), int(item["visitors"])),
        reverse=True,
    )
    location_list = location_list[:MAX_MAP_LOCATIONS]
    payload = {
        "ok": True,
        "views": total_views,
        "visitors": total_visitors,
        "cities": city_count,
        "updated_at": totals["updated_at"],
        "locations": location_list,
    }
    with _stats_cache_lock:
        if _stats_cache_generation == generation:
            _stats_cache_payload = payload
            _stats_cache_updated_at = now
        elif (
            _stats_cache_payload is not None
            and time.monotonic() - _stats_cache_updated_at < STATS_CACHE_TTL_SECONDS
        ):
            payload = _stats_cache_payload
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
