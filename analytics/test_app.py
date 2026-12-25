#!/usr/bin/env python3
"""Unit tests for the Zhaoye first-party visitor analytics backend."""

from __future__ import annotations

import importlib
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

ANALYTICS_DIR = Path(__file__).resolve().parent
if str(ANALYTICS_DIR) not in sys.path:
    sys.path.insert(0, str(ANALYTICS_DIR))


def _ensure_flask_or_shim() -> bool:
    """Use real Flask when installed; otherwise provide a minimal in-process shim for unit tests."""
    try:
        import flask  # noqa: F401
        return True
    except ModuleNotFoundError:
        pass

    class _G:
        def __init__(self) -> None:
            self._store: dict[str, object] = {}

        def __contains__(self, key: str) -> bool:
            return key in self._store

        def __getattr__(self, key: str):
            try:
                return self._store[key]
            except KeyError as exc:
                raise AttributeError(key) from exc

        def __setattr__(self, key: str, value: object) -> None:
            if key == "_store":
                super().__setattr__(key, value)
            else:
                self._store[key] = value

        def pop(self, key: str, default=None):
            return self._store.pop(key, default)

        def reset(self) -> None:
            self._store.clear()

    class _Headers(dict):
        def get(self, key: str, default=None):
            target = key.lower()
            for k, v in self.items():
                if k.lower() == target:
                    return v
            return default

    class _Request:
        headers: _Headers = _Headers()
        remote_addr: str = "127.0.0.1"

    class _Response:
        def __init__(self, payload, status_code: int = 200) -> None:
            self._payload = payload
            self.status_code = status_code

        def get_json(self):
            return self._payload

    g_obj = _G()
    req_obj = _Request()

    def jsonify(payload):
        return _Response(payload, 200)

    class _TestClient:
        def __init__(self, flask_app: "_Flask") -> None:
            self._app = flask_app

        def _dispatch(self, method: str, path: str, headers=None, environ_base=None, json=None):
            req_obj.headers = _Headers(headers or {})
            req_obj.remote_addr = (environ_base or {}).get("REMOTE_ADDR", "127.0.0.1")
            g_obj.reset()
            handler = self._app._routes[(method, path)]
            try:
                result = handler()
            finally:
                for fn in self._app._teardowns:
                    fn(None)
                g_obj.reset()
            if isinstance(result, tuple):
                resp, code = result
                resp.status_code = code
                return resp
            return result

        def get(self, path: str, **kwargs):
            return self._dispatch("GET", path, **kwargs)

        def post(self, path: str, **kwargs):
            return self._dispatch("POST", path, **kwargs)

    class _Flask:
        def __init__(self, name: str) -> None:
            self.name = name
            self.config: dict[str, object] = {}
            self._routes: dict[tuple[str, str], object] = {}
            self._teardowns: list[object] = []

        def get(self, path: str):
            def deco(fn):
                self._routes[("GET", path)] = fn
                return fn
            return deco

        def post(self, path: str):
            def deco(fn):
                self._routes[("POST", path)] = fn
                return fn
            return deco

        def teardown_appcontext(self, fn):
            self._teardowns.append(fn)
            return fn

        def test_client(self) -> _TestClient:
            return _TestClient(self)

    shim = types.ModuleType("flask")
    shim.Flask = _Flask
    shim.g = g_obj
    shim.request = req_obj
    shim.jsonify = jsonify
    sys.modules["flask"] = shim
    return False


_USING_REAL_FLASK = _ensure_flask_or_shim()


class AnalyticsAppTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self._tmpdir.name) / "test-analytics.db"
        os.environ["ZHAOYE_ANALYTICS_DB"] = str(self.db_path)
        os.environ.pop("ZHAOYE_ALLOWED_ORIGINS", None)
        os.environ.pop("ZHAOYE_TRUSTED_PROXIES", None)

        if "app" in sys.modules:
            del sys.modules["app"]
        self.mod = importlib.import_module("app")
        self.client = self.mod.app.test_client()

    def tearDown(self) -> None:
        self._tmpdir.cleanup()

    def test_health(self) -> None:
        resp = self.client.get("/health")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.get_json(), {"ok": True})

    def test_origin_enforcement_and_no_hardcoded_ip(self) -> None:
        self.assertEqual(self.mod.ALLOWED_ORIGINS, {"https://zhaoye.8889.hair"})
        # Missing Origin must be rejected (prevents direct curl abuse).
        r_missing = self.client.post("/api/zhaoye/visit", json={})
        self.assertEqual(r_missing.status_code, 403)
        # Disallowed origin (including old raw IP) must be rejected.
        r_bad = self.client.post(
            "/api/zhaoye/visit",
            headers={"Origin": "http://121.41.166.23"},
            json={},
        )
        self.assertEqual(r_bad.status_code, 403)

    def test_untrusted_proxy_cannot_spoof_x_real_ip(self) -> None:
        with mock.patch.object(self.mod, "lookup_consensus", return_value=None):
            with mock.patch.object(self.mod, "_fetch_github_stars_once", return_value=None):
                # Remote addr 198.51.100.10 is NOT in TRUSTED_PROXIES -> X-Real-IP ignored.
                r1 = self.client.post(
                    "/api/zhaoye/visit",
                    headers={
                        "Origin": "https://zhaoye.8889.hair",
                        "X-Real-IP": "1.1.1.1",
                    },
                    environ_base={"REMOTE_ADDR": "198.51.100.10"},
                    json={},
                )
                self.assertEqual(r1.status_code, 200)
                self.assertTrue(r1.get_json()["recorded"])

                # Same untrusted remote trying a spoofed X-Real-IP must still hit rate limit!
                r2 = self.client.post(
                    "/api/zhaoye/visit",
                    headers={
                        "Origin": "https://zhaoye.8889.hair",
                        "X-Real-IP": "8.8.8.8",
                    },
                    environ_base={"REMOTE_ADDR": "198.51.100.10"},
                    json={},
                )
                self.assertEqual(r2.status_code, 200)
                self.assertFalse(r2.get_json()["recorded"])

    def test_trusted_proxy_uses_x_real_ip_and_boot_time_not_throttled(self) -> None:
        fake_geo = {
            "location": "东京",
            "country": "日本",
            "country_code": "JP",
            "lat": 35.68,
            "lon": 139.76,
        }
        # Simulate monotonic() == 1.0 (< VISIT_GAP_SECONDS) right after boot.
        with mock.patch.object(self.mod.time, "monotonic", return_value=1.0), \
             mock.patch.object(self.mod, "lookup_consensus", return_value=fake_geo), \
             mock.patch.object(self.mod, "_fetch_github_stars_once", return_value=12):
            r1 = self.client.post(
                "/api/zhaoye/visit",
                headers={
                    "Origin": "https://zhaoye.8889.hair",
                    "X-Real-IP": "1.1.1.1",
                },
                environ_base={"REMOTE_ADDR": "127.0.0.1"},
                json={},
            )
            self.assertEqual(r1.status_code, 200)
            body = r1.get_json()
            self.assertTrue(body["recorded"])
            self.assertEqual(body["views"], 1)
            self.assertEqual(body["visitors"], 1)
            self.assertEqual(body["cities"], 1)
            self.assertEqual(body["locations"][0]["location"], "东京")

    def test_non_global_ips_skip_geo_lookup(self) -> None:
        with mock.patch.object(self.mod, "lookup_consensus") as spy_geo, \
             mock.patch.object(self.mod, "_fetch_github_stars_once", return_value=None):
            for non_global in ("169.254.1.1", "224.0.0.1", "203.0.113.42"):
                r = self.client.post(
                    "/api/zhaoye/visit",
                    headers={
                        "Origin": "https://zhaoye.8889.hair",
                        "X-Real-IP": non_global,
                    },
                    environ_base={"REMOTE_ADDR": "127.0.0.1"},
                    json={},
                )
                self.assertEqual(r.status_code, 200)
            spy_geo.assert_not_called()

    def test_rate_limit_calls_stats_outside_lock(self) -> None:
        lock_held_during_stats = []
        orig_stats = self.mod.stats_payload

        def spy_stats():
            lock_held_during_stats.append(self.mod._rate_lock.locked())
            return orig_stats()

        with mock.patch.object(self.mod, "stats_payload", side_effect=spy_stats), \
             mock.patch.object(self.mod, "lookup_consensus", return_value=None), \
             mock.patch.object(self.mod, "_fetch_github_stars_once", return_value=None):
            headers = {"Origin": "https://zhaoye.8889.hair", "X-Real-IP": "203.0.113.50"}
            self.client.post("/api/zhaoye/visit", headers=headers, environ_base={"REMOTE_ADDR": "127.0.0.1"}, json={})
            r2 = self.client.post("/api/zhaoye/visit", headers=headers, environ_base={"REMOTE_ADDR": "127.0.0.1"}, json={})
            self.assertFalse(r2.get_json()["recorded"])
            self.assertEqual(lock_held_during_stats, [False, False])

    def test_rate_limit_pruning_prevents_unbounded_growth(self) -> None:
        with mock.patch.object(self.mod, "RATE_LIMIT_MAX_ENTRIES", 5):
            with self.mod._rate_lock:
                for i in range(5):
                    self.mod._last_request_by_visitor[f"old-{i}"] = 1.0
                self.mod._prune_rate_limit_locked(now=100.0)
                self.assertEqual(len(self.mod._last_request_by_visitor), 0)

    def test_normalize_country_handles_ipinfo_iso_codes(self) -> None:
        self.assertEqual(self.mod.normalize_country("CN", "CN"), ("中国", "CN"))
        self.assertEqual(self.mod.normalize_country("JP", "JP"), ("日本", "JP"))
        self.assertEqual(self.mod.normalize_country("Taiwan", "TW"), ("中国台湾", "TW"))
        self.assertEqual(self.mod.normalize_country("Hong Kong", "HK"), ("中国香港", "HK"))
        self.assertEqual(self.mod.normalize_country("Macau", "MO"), ("中国澳门", "MO"))

    def test_lookup_consensus_primary_short_circuits_fallback(self) -> None:
        calls = []

        def fake_provider(name: str, ip: str):
            calls.append(name)
            if name == "ipwho.is":
                return {
                    "provider": "ipwho.is",
                    "country": "中国",
                    "country_code": "CN",
                    "city": "东莞",
                    "lat": 23.02,
                    "lon": 113.75,
                }
            raise AssertionError("ipinfo.io should not be called when ipwho.is succeeds")

        with mock.patch.object(self.mod, "lookup_provider", side_effect=fake_provider):
            res = self.mod.lookup_consensus("203.0.113.1")
            self.assertEqual(calls, ["ipwho.is"])
            self.assertEqual(res["location"], "东莞")
            self.assertEqual(res["country"], "中国")

    def test_github_stars_async_backoff_does_not_block(self) -> None:
        calls = []

        def failing_fetch():
            calls.append(1)
            return None

        with mock.patch.object(self.mod, "_fetch_github_stars_once", side_effect=failing_fetch):
            # First call spawns background thread and returns None immediately.
            self.assertIsNone(self.mod.github_stars())
            # Wait briefly for worker thread to finish.
            import time as _t
            _t.sleep(0.05)
            # Second call within backoff window must not trigger another fetch.
            self.assertIsNone(self.mod.github_stars())
            _t.sleep(0.05)
            self.assertEqual(len(calls), 1)

    def test_stats_returns_overseas_beyond_18_and_fixes_dongguan_to_10(self) -> None:
        db = self.mod.sqlite3.connect(self.db_path)
        try:
            # 25 visits in Dongguan (must be fixed to 10 in stats)
            for i in range(25):
                db.execute(
                    "INSERT INTO visits(visitor_hash, location, country, country_code, lat, lon, visit_date, created_at) "
                    "VALUES (?, '东莞', '中国', 'CN', 23.02, 113.75, '2026-12-17', '2026-12-17 00:00:00')",
                    (f"dg-{i % 15}",),
                )
            # 20 domestic cities with 2 visits each
            for idx in range(20):
                for j in range(2):
                    db.execute(
                        "INSERT INTO visits(visitor_hash, location, country, country_code, lat, lon, visit_date, created_at) "
                        "VALUES (?, ?, '中国', 'CN', ?, ?, '2026-12-17', '2026-12-17 00:00:00')",
                        (f"cn-{idx}-{j}", f"城市{idx}", 30.0 + idx * 0.1, 110.0 + idx * 0.1),
                    )
            # 3 overseas cities with 1 visit each (previously cut off by LIMIT 18)
            for code, country, city, lat, lon in [
                ("US", "美国", "洛杉矶", 34.05, -118.24),
                ("JP", "日本", "東京都", 35.69, 139.69),
                ("KR", "韩国", "釜山", 35.10, 129.03),
            ]:
                db.execute(
                    "INSERT INTO visits(visitor_hash, location, country, country_code, lat, lon, visit_date, created_at) "
                    "VALUES (?, ?, ?, ?, ?, ?, '2026-12-17', '2026-12-17 00:00:00')",
                    (f"overseas-{code}", city, country, code, lat, lon),
                )
            db.commit()
        finally:
            db.close()

        self.mod.invalidate_stats_cache()
        with mock.patch.object(self.mod, "_fetch_github_stars_once", return_value=None):
            resp = self.client.get("/api/zhaoye/stats")
        body = resp.get_json()
        self.assertTrue(body["ok"])
        # Total views: 10 (fixed Dongguan) + 40 (20*2 domestic) + 3 (overseas) = 53
        self.assertEqual(body["views"], 53)
        by_city = {item["location"]: item for item in body["locations"]}
        self.assertEqual(by_city["东莞"]["visits"], 10)
        self.assertEqual(by_city["东莞"]["visitors"], 10)
        self.assertIn("洛杉矶", by_city)
        self.assertIn("東京都", by_city)
        self.assertIn("釜山", by_city)
        self.assertEqual(len(body["locations"]), 24)
        self.assertEqual(body["cities"], 24)
        self.assertLessEqual(body["visitors"], body["views"])

    def test_dongguan_aliases_merge_and_cap_without_inflating_or_inverting_visitors(self) -> None:
        # Case A: 东莞 + 東莞 + Dongguan (CN) must merge into 1 bucket and cap once at 10.
        db = self.mod.sqlite3.connect(self.db_path)
        try:
            for i in range(8):
                db.execute(
                    "INSERT INTO visits(visitor_hash, location, country, country_code, lat, lon, visit_date, created_at) "
                    "VALUES (?, '东莞', '中国', 'CN', 23.02, 113.75, '2026-12-25', '2026-12-25 00:00:00')",
                    (f"v-{i}",),
                )
            for i in range(4, 10):
                db.execute(
                    "INSERT INTO visits(visitor_hash, location, country, country_code, lat, lon, visit_date, created_at) "
                    "VALUES (?, '東莞', '中国', 'CN', 23.04, 113.76, '2026-12-25', '2026-12-25 00:00:00')",
                    (f"v-{i}",),
                )
            for i in range(10, 14):
                db.execute(
                    "INSERT INTO visits(visitor_hash, location, country, country_code, lat, lon, visit_date, created_at) "
                    "VALUES (?, 'Dongguan', 'CN', 'CN', 23.05, 113.77, '2026-12-25', '2026-12-25 00:00:00')",
                    (f"v-{i}",),
                )
            db.commit()
        finally:
            db.close()

        self.mod.invalidate_stats_cache()
        with mock.patch.object(self.mod, "_fetch_github_stars_once", return_value=None):
            body = self.client.get("/api/zhaoye/stats").get_json()
        self.assertEqual(body["views"], 10)
        self.assertEqual(body["visitors"], 10)
        self.assertEqual(body["cities"], 1)
        self.assertEqual(len(body["locations"]), 1)
        self.assertEqual(body["locations"][0]["location"], "东莞")
        self.assertEqual(body["locations"][0]["visits"], 10)
        self.assertEqual(body["locations"][0]["visitors"], 10)

        # Case B: fewer than 10 visits must NOT be artificially inflated to 10.
        db = self.mod.sqlite3.connect(self.db_path)
        try:
            db.execute("DELETE FROM visits")
            for i in range(3):
                db.execute(
                    "INSERT INTO visits(visitor_hash, location, country, country_code, lat, lon, visit_date, created_at) "
                    "VALUES (?, 'Dongguan', 'CN', 'CN', 23.02, 113.75, '2026-12-25', '2026-12-25 00:00:00')",
                    (f"small-{i}",),
                )
            db.commit()
        finally:
            db.close()

        self.mod.invalidate_stats_cache()
        with mock.patch.object(self.mod, "_fetch_github_stars_once", return_value=None):
            small_body = self.client.get("/api/zhaoye/stats").get_json()
        self.assertEqual(small_body["views"], 3)
        self.assertEqual(small_body["visitors"], 3)
        self.assertEqual(small_body["cities"], 1)
        self.assertEqual(small_body["locations"][0]["visits"], 3)

    def test_city_count_matches_valid_normalized_map_locations(self) -> None:
        db = self.mod.sqlite3.connect(self.db_path)
        try:
            rows = [
                ("u1", "未知", "", "", None, None),
                ("u2", "无坐标城市", "中国", "CN", None, None),
                ("u3", "越界城市", "中国", "CN", 99.0, 113.0),
                ("u4", "东莞", "中国", "CN", 23.02, 113.75),
                ("u5", "東莞", "中国", "CN", 23.03, 113.76),
                ("u6", "Springfield", "美国", "US", 39.78, -89.65),
                ("u7", "Springfield", "英国", "GB", 51.74, 0.49),
            ]
            for vh, loc, country, code, lat, lon in rows:
                db.execute(
                    "INSERT INTO visits(visitor_hash, location, country, country_code, lat, lon, visit_date, created_at) "
                    "VALUES (?, ?, ?, ?, ?, ?, '2026-12-25', '2026-12-25 00:00:00')",
                    (vh, loc, country, code, lat, lon),
                )
            db.commit()
        finally:
            db.close()

        self.mod.invalidate_stats_cache()
        with mock.patch.object(self.mod, "_fetch_github_stars_once", return_value=None):
            body = self.client.get("/api/zhaoye/stats").get_json()
        # Only 东莞(CN), Springfield(US), Springfield(GB) have valid coords and non-unknown names.
        self.assertEqual(body["cities"], 3)
        self.assertEqual(len(body["locations"]), 3)
        self.assertEqual(body["views"], 7)
        self.assertEqual(body["visitors"], 7)

    def test_stats_cache_generation_prevents_stale_overwrite(self) -> None:
        db = self.mod.sqlite3.connect(self.db_path)
        try:
            db.execute(
                "INSERT INTO visits(visitor_hash, location, country, country_code, lat, lon, visit_date, created_at) "
                "VALUES ('a', '广州', '中国', 'CN', 23.13, 113.26, '2026-12-25', '2026-12-25 00:00:00')"
            )
            db.commit()
        finally:
            db.close()

        orig_get_db = self.mod.get_db

        # Force stale query result by inserting AFTER totals query using a proxy connection.
        class _ProxyConn:
            def __init__(self, inner, mod, db_path):
                self._inner = inner
                self._mod = mod
                self._db_path = db_path
                self._fired = False

            def execute(self, sql, params=()):
                cur = self._inner.execute(sql, params)
                if not self._fired and "MAX(created_at)" in sql:
                    self._fired = True
                    # Read row first so it sees 1 visit (stale), then simulate concurrent write + invalidation.
                    row = cur.fetchone()
                    other = self._mod.sqlite3.connect(self._db_path)
                    try:
                        other.execute(
                            "INSERT INTO visits(visitor_hash, location, country, country_code, lat, lon, visit_date, created_at) "
                            "VALUES ('b', '北京', '中国', 'CN', 39.90, 116.40, '2026-12-25', '2026-12-25 00:00:01')"
                        )
                        other.commit()
                    finally:
                        other.close()
                    self._mod.invalidate_stats_cache()

                    class _OneRow:
                        def fetchone(self_inner):
                            return row
                    return _OneRow()
                return cur

        try:
            with mock.patch.object(self.mod, "_fetch_github_stars_once", return_value=None):
                with mock.patch.object(
                    self.mod,
                    "get_db",
                    side_effect=lambda: _ProxyConn(orig_get_db(), self.mod, self.db_path),
                ):
                    stale_resp = self.mod.stats_payload()
                self.assertEqual(stale_resp["views"], 1)
                self.assertIsNone(self.mod._stats_cache_payload)

                fresh_resp = self.mod.stats_payload()
                self.assertEqual(fresh_resp["views"], 2)
                self.assertEqual(fresh_resp["cities"], 2)
        finally:
            self.mod.close_db()

    def test_geo_provider_validation_strip_and_negative_cache_backoff(self) -> None:
        # Invalid coordinates from ipwho.is must be rejected.
        with mock.patch.object(
            self.mod,
            "fetch_json",
            return_value={
                "success": True,
                "country": "中国",
                "country_code": "CN",
                "city": "  东莞  ",
                "latitude": 95.0,
                "longitude": 113.75,
            },
        ):
            self.assertIsNone(self.mod.lookup_provider("ipwho.is", "1.1.1.1"))

        with mock.patch.object(
            self.mod,
            "fetch_json",
            return_value={
                "success": True,
                "country": "中国",
                "country_code": "CN",
                "city": "东莞",
                "latitude": float("nan"),
                "longitude": 113.75,
            },
        ):
            self.assertIsNone(self.mod.lookup_provider("ipwho.is", "1.1.1.1"))

        with mock.patch.object(
            self.mod,
            "fetch_json",
            return_value={
                "success": True,
                "country": "中国",
                "country_code": "CN",
                "city": "  东莞  ",
                "latitude": True,
                "longitude": 113.75,
            },
        ):
            self.assertIsNone(self.mod.lookup_provider("ipwho.is", "1.1.1.1"))

        # Valid ipwho.is strips whitespace around city name.
        with mock.patch.object(
            self.mod,
            "fetch_json",
            return_value={
                "success": True,
                "country": "中国",
                "country_code": "CN",
                "city": "  東莞  ",
                "latitude": "23.02",
                "longitude": "113.75",
            },
        ):
            resolved = self.mod.lookup_consensus("1.1.1.1")
            self.assertEqual(resolved["location"], "东莞")
            self.assertEqual(resolved["lat"], 23.02)
            self.assertEqual(resolved["lon"], 113.75)

        # Provider exception activates backoff for that provider.
        def failing_fetch(url: str):
            if "ipwho.is" in url:
                raise TimeoutError("timed out")
            return {
                "country": "CN",
                "city": "  Dongguan  ",
                "loc": "23.02,113.75",
            }

        calls = []

        def tracking_fetch(url: str):
            calls.append(url)
            return failing_fetch(url)

        with mock.patch.object(self.mod, "fetch_json", side_effect=tracking_fetch):
            r1 = self.mod.lookup_consensus("8.8.8.8")
            self.assertEqual(r1["location"], "东莞")
            r2 = self.mod.lookup_consensus("8.8.4.4")
            self.assertEqual(r2["location"], "东莞")
        ipwho_calls = [u for u in calls if "ipwho.is" in u]
        self.assertEqual(len(ipwho_calls), 1)

        # Visitor-level negative cache suppresses repeated external lookups.
        with mock.patch.object(self.mod, "lookup_consensus", return_value=None) as spy_geo, \
             mock.patch.object(self.mod, "VISIT_GAP_SECONDS", 0), \
             mock.patch.object(self.mod, "_fetch_github_stars_once", return_value=None):
            headers = {"Origin": "https://zhaoye.8889.hair", "X-Real-IP": "1.2.3.4"}
            self.client.post("/api/zhaoye/visit", headers=headers, environ_base={"REMOTE_ADDR": "127.0.0.1"}, json={})
            self.client.post("/api/zhaoye/visit", headers=headers, environ_base={"REMOTE_ADDR": "127.0.0.1"}, json={})
            self.assertEqual(spy_geo.call_count, 1)

    def test_ipv4_mapped_ipv6_normalization_for_proxy_and_client_ip(self) -> None:
        os.environ["ZHAOYE_TRUSTED_PROXIES"] = "::ffff:127.0.0.1, 0:0:0:0:0:0:0:1"
        if "app" in sys.modules:
            del sys.modules["app"]
        mod = importlib.import_module("app")
        self.assertEqual(mod.TRUSTED_PROXIES, {"127.0.0.1", "::1"})
        client = mod.app.test_client()
        with mock.patch.object(mod, "lookup_consensus", return_value=None), \
             mock.patch.object(mod, "_fetch_github_stars_once", return_value=None):
            r1 = client.post(
                "/api/zhaoye/visit",
                headers={
                    "Origin": "https://zhaoye.8889.hair",
                    "X-Real-IP": "::ffff:1.1.1.1",
                },
                environ_base={"REMOTE_ADDR": "::ffff:127.0.0.1"},
                json={},
            )
            self.assertTrue(r1.get_json()["recorded"])
            r2 = client.post(
                "/api/zhaoye/visit",
                headers={
                    "Origin": "https://zhaoye.8889.hair",
                    "X-Real-IP": "1.1.1.1",
                },
                environ_base={"REMOTE_ADDR": "127.0.0.1"},
                json={},
            )
            self.assertFalse(r2.get_json()["recorded"])

    def test_github_stars_thread_start_failure_and_bool_rejection(self) -> None:
        class _BoomThread:
            def __init__(self, *args, **kwargs):
                pass

            def start(self):
                raise RuntimeError("can't start new thread")

        with mock.patch.object(self.mod.threading, "Thread", _BoomThread):
            self.assertIsNone(self.mod.github_stars())
        self.assertFalse(self.mod._github_stars_refreshing)

        class _FakeResp:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def read(self):
                return b'{"stargazers_count": true}'

        with mock.patch.object(self.mod.urllib.request, "urlopen", return_value=_FakeResp()):
            self.assertIsNone(self.mod._fetch_github_stars_once())

    def test_init_db_migrates_city_aliases(self) -> None:
        db = self.mod.sqlite3.connect(self.db_path)
        try:
            db.execute("UPDATE settings SET value='2' WHERE key='country_migration_version'")
            db.execute(
                "INSERT INTO visits(visitor_hash, location, country, country_code, lat, lon, visit_date, created_at) "
                "VALUES ('m1', '東莞', '中国', 'CN', 23.02, 113.75, '2026-12-25', '2026-12-25 00:00:00')"
            )
            db.execute(
                "INSERT INTO visits(visitor_hash, location, country, country_code, lat, lon, visit_date, created_at) "
                "VALUES ('m2', 'Dongguan', '中国', 'CN', 23.02, 113.75, '2026-12-25', '2026-12-25 00:00:00')"
            )
            db.execute(
                "INSERT INTO visits(visitor_hash, location, country, country_code, lat, lon, visit_date, created_at) "
                "VALUES ('m3', 'Dongguan', '美国', 'US', 37.0, -122.0, '2026-12-25', '2026-12-25 00:00:00')"
            )
            db.execute(
                "INSERT INTO geo_cache(visitor_hash, location, country, country_code, lat, lon, updated_at) "
                "VALUES ('m1', '東莞', '中国', 'CN', 23.02, 113.75, 1700000000)"
            )
            db.commit()
        finally:
            db.close()

        self.mod.init_db()
        db = self.mod.sqlite3.connect(self.db_path)
        try:
            locs = dict(db.execute("SELECT visitor_hash, location FROM visits").fetchall())
            cache_loc = db.execute("SELECT location FROM geo_cache WHERE visitor_hash='m1'").fetchone()[0]
        finally:
            db.close()

        self.assertEqual(locs["m1"], "东莞")
        self.assertEqual(locs["m2"], "东莞")
        self.assertEqual(locs["m3"], "Dongguan")
        self.assertEqual(cache_loc, "东莞")


if __name__ == "__main__":
    unittest.main()
