import hashlib
import hmac
import json
import os
import re
import secrets
import string
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlparse

SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SUPABASE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
CLIENT_API_KEY = os.environ.get("SELFHOST_CLIENT_KEY", "local-client-key")
ADMIN_API_KEY = os.environ.get("SELFHOST_ADMIN_KEY", "local-admin-key")
DEFAULT_DASHBOARD_PASS = os.environ.get("DASHBOARD_PASSWORD", "admin1234")
SESSION_SECRET = os.environ.get("SESSION_SECRET", ADMIN_API_KEY + "-secret")
ENV_GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")


def sb_request(method, path, body=None, prefer=None):
    if not SUPABASE_URL or not SUPABASE_KEY:
        raise RuntimeError("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY")
    url = f"{SUPABASE_URL}/rest/v1/{path.lstrip('/')}"
    headers = {
        "apikey": SUPABASE_KEY,
        "Authorization": f"Bearer {SUPABASE_KEY}",
        "Content-Type": "application/json",
    }
    if prefer:
        headers["Prefer"] = prefer
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, {"message": raw}


def sign_session_token():
    exp = int(time.time()) + 86400 * 7
    payload = f"admin:{exp}"
    sig = hmac.new(SESSION_SECRET.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{payload}:{sig}"


def verify_session_token(token):
    try:
        role, exp_s, sig = str(token or "").split(":", 2)
        if role != "admin" or int(exp_s) < int(time.time()):
            return False
        expected = hmac.new(SESSION_SECRET.encode("utf-8"), f"{role}:{exp_s}".encode("utf-8"), hashlib.sha256).hexdigest()
        return hmac.compare_digest(sig, expected)
    except Exception:
        return False


def get_setting(key, default=""):
    _, rows = sb_request("GET", f"settings?key=eq.{urllib.parse.quote(key)}&select=value")
    if isinstance(rows, list) and rows:
        return rows[0].get("value", default)
    return default


def set_setting(key, value):
    sb_request(
        "POST",
        "settings",
        body={"key": key, "value": str(value)},
        prefer="resolution=merge-duplicates",
    )


def get_dashboard_password():
    return get_setting("dashboard_password", DEFAULT_DASHBOARD_PASS)


def get_gemini_api_key():
    if ENV_GEMINI_API_KEY:
        return ENV_GEMINI_API_KEY
    try:
        return get_setting("gemini_api_key", "")
    except Exception:
        return ""


def generate_key(prefix="LZ"):
    alphabet = string.ascii_uppercase + string.digits
    parts = ["".join(secrets.choice(alphabet) for _ in range(4)) for _ in range(3)]
    return f"{prefix}-" + "-".join(parts)


def is_license_expired(row):
    exp = str(row.get("expires_at") or "").strip()
    if not exp:
        return False
    try:
        exp_dt = datetime.fromisoformat(exp.replace("Z", "+00:00"))
        if exp_dt.tzinfo is None:
            exp_dt = exp_dt.replace(tzinfo=timezone.utc)
        return datetime.now(timezone.utc) > exp_dt
    except Exception:
        return False


def maybe_reset_daily_count(row):
    last = row.get("last_switch_at")
    if not last or int(row.get("daily_switches_count") or 0) == 0:
        return row
    try:
        last_date = datetime.fromisoformat(str(last).replace("Z", "+00:00")).date()
        if last_date < datetime.now(timezone.utc).date():
            key = urllib.parse.quote(row["license_key"])
            sb_request("PATCH", f"licenses?license_key=eq.{key}", body={"daily_switches_count": 0})
            row["daily_switches_count"] = 0
    except Exception:
        pass
    return row


def row_to_license_dict(row):
    limit = int(row.get("daily_switch_limit") or 50)
    used_today = int(row.get("daily_switches_count") or 0)
    return {
        "license_key": row["license_key"],
        "hwid": row.get("hwid"),
        "credits": int(row.get("credits") or 0),
        "switch_count": int(row.get("switch_count") or 0),
        "daily_switch_limit": limit,
        "daily_switches_count": used_today,
        "daily_switches_remaining": max(0, limit - used_today),
        "switch_cooldown_seconds": int(row.get("switch_cooldown_seconds") or 0),
        "last_switch_at": row.get("last_switch_at"),
        "pool_group": row.get("pool_group") or "default",
        "expires_at": row.get("expires_at") or "",
        "active": bool(row.get("active", True)),
    }


def verify_license_in_db(license_key, hwid=None):
    key = str(license_key or "").strip().upper()
    if not key:
        return None, "Please enter a license key"
    _, rows = sb_request("GET", f"licenses?license_key=eq.{urllib.parse.quote(key)}")
    if not isinstance(rows, list) or not rows:
        return None, "LICENSE_NOT_FOUND"
    row = rows[0]
    if not row.get("active", True):
        return None, "LICENSE_INACTIVE"
    if is_license_expired(row):
        return None, "LICENSE_EXPIRED"
    row = maybe_reset_daily_count(row)
    if hwid:
        if not row.get("hwid"):
            sb_request("PATCH", f"licenses?license_key=eq.{urllib.parse.quote(key)}", body={"hwid": hwid})
            row["hwid"] = hwid
        elif row["hwid"] != hwid:
            return None, "License key is bound to another device"
    return row, None


def adjust_license_credits(license_key, delta=None, set_value=None, reason="manual"):
    key = str(license_key or "").strip().upper()
    _, rows = sb_request("GET", f"licenses?license_key=eq.{urllib.parse.quote(key)}&select=credits")
    if not isinstance(rows, list) or not rows:
        return None, "LICENSE_NOT_FOUND"
    current = int(rows[0]["credits"])
    if set_value is not None:
        new_bal = max(0, int(set_value))
    elif delta is not None:
        new_bal = max(0, current + int(delta))
    else:
        return current, None
    actual_delta = new_bal - current
    sb_request("PATCH", f"licenses?license_key=eq.{urllib.parse.quote(key)}", body={"credits": new_bal})
    sb_request(
        "POST",
        "credit_logs",
        body={
            "license_key": key,
            "delta": actual_delta,
            "balance_after": new_bal,
            "reason": str(reason or "manual"),
        },
    )
    return new_bal, None


def evaluate_account_cookies(cookies_json):
    try:
        cookies = json.loads(cookies_json)
    except Exception:
        return "invalid_json", "Invalid cookies JSON"
    if not isinstance(cookies, list) or not cookies:
        return "empty", "No cookies stored"
    now_ts = datetime.now(timezone.utc).timestamp()
    auth_cookies = [
        c for c in cookies
        if isinstance(c, dict)
        and (
            str(c.get("name", "")).startswith("lovable-")
            or "session" in str(c.get("name", "")).lower()
            or c.get("name") == "__session"
        )
    ]
    if not auth_cookies:
        return "missing_auth", "No Lovable session cookies found"
    expired = [c.get("name") for c in auth_cookies if c.get("expirationDate") and float(c["expirationDate"]) < now_ts]
    if len(expired) == len(auth_cookies):
        return "expired", "All auth cookies expired"
    if expired:
        return "partial_expired", f"Some cookies expired ({len(expired)})"
    return "healthy", f"{len(auth_cookies)} valid auth cookies"


PRESET_INSTRUCTIONS = {
    "feature": "Implement cleanly in a single pass. Keep existing design, routes, and working logic intact.",
    "bugfix": "Identify the exact root cause and apply the minimal, surgical fix without redesigning unrelated UI.",
    "ui": "Update only the requested visual/layout elements while preserving existing state/API bindings.",
    "refactor": "Consolidate duplicate logic into clean reusable helpers without changing external behavior.",
}


def optimize_prompt(raw_prompt, preset="feature"):
    text = re.sub(r"\r\n?", "\n", str(raw_prompt or "")).strip()
    if not text:
        return "", "rule_based"
    gemini_key = get_gemini_api_key()
    if gemini_key:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={gemini_key}"
        sys_msg = "Rewrite for Lovable (AI app builder) so it succeeds in ONE shot, saving credits. Output only the improved prompt."
        try:
            req = urllib.request.Request(
                url,
                data=json.dumps({"contents": [{"parts": [{"text": f"{sys_msg}\nPreset: {preset}\n{text}"}]}]}).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=12) as resp:
                res = json.loads(resp.read().decode("utf-8"))
                out = res["candidates"][0]["content"]["parts"][0]["text"].strip()
                if out:
                    return out, "gemini"
        except Exception:
            pass
    rule = PRESET_INSTRUCTIONS.get(preset, PRESET_INSTRUCTIONS["feature"])
    return f"## Task\n{text}\n\n## Execution Rules\n- {rule}", "rule_based"


class handler(BaseHTTPRequestHandler):
    def _send_json(self, status, payload, extra_headers=None):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, x-api-key, x-license-key")
        for k, v in (extra_headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self):
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0:
            return {}
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            return {}

    def _is_client_authorized(self):
        return self.headers.get("x-api-key", "") in (CLIENT_API_KEY, ADMIN_API_KEY)

    def _is_admin_authorized(self):
        if self.headers.get("x-api-key", "") == ADMIN_API_KEY:
            return True
        cookie_hdr = self.headers.get("Cookie", "")
        if cookie_hdr:
            c = SimpleCookie()
            c.load(cookie_hdr)
            if "sh_admin_session" in c and verify_session_token(c["sh_admin_session"].value):
                return True
        return False

    def do_OPTIONS(self):
        self._send_json(200, {"ok": True})

    def do_GET(self):
        parsed = urlparse(self.path)
        try:
            if parsed.path in ("/health", "/api/health"):
                self._send_json(200, {"ok": True, "service": "yalla-vercel-supabase", "dbConfigured": bool(SUPABASE_URL and SUPABASE_KEY)})
                return

            if parsed.path == "/api/admin/session":
                self._send_json(200, {"ok": True, "authenticated": self._is_admin_authorized()})
                return

            if parsed.path == "/api/admin/overview":
                if not self._is_admin_authorized():
                    self._send_json(401, {"ok": False, "error": "AUTH_REQUIRED"})
                    return
                _, lic_rows = sb_request("GET", "licenses?order=created_at.desc")
                _, acc_rows = sb_request("GET", "accounts?select=id,label,email,cookies_json,pool_group,health_status,last_checked_at,active,last_used_at&order=id.asc")
                _, log_rows = sb_request("GET", "credit_logs?order=id.desc&limit=30")
                accounts = []
                for r in (acc_rows or []):
                    try:
                        c_count = len(json.loads(r["cookies_json"]))
                    except Exception:
                        c_count = 0
                    accounts.append({
                        "id": r["id"],
                        "label": r["label"],
                        "email": r.get("email") or "",
                        "cookieCount": c_count,
                        "poolGroup": r.get("pool_group") or "default",
                        "healthStatus": r.get("health_status") or "unknown",
                        "active": bool(r.get("active", True)),
                    })
                self._send_json(200, {
                    "ok": True,
                    "licenses": [row_to_license_dict(r) for r in (lic_rows or [])],
                    "accounts": accounts,
                    "creditLogs": log_rows or [],
                    "geminiConfigured": bool(get_gemini_api_key()),
                    "clientApiKey": CLIENT_API_KEY,
                    "adminApiKey": ADMIN_API_KEY,
                })
                return

            if parsed.path == "/api/accounts":
                if not self._is_admin_authorized():
                    self._send_json(403, {"ok": False, "error": "ADMIN_KEY_REQUIRED"})
                    return
                _, acc_rows = sb_request("GET", "accounts?select=id,label,email,cookies_json,pool_group,health_status,active,last_used_at&order=id.asc")
                accounts = []
                for r in (acc_rows or []):
                    try:
                        c_count = len(json.loads(r["cookies_json"]))
                    except Exception:
                        c_count = 0
                    accounts.append({
                        "id": r["id"],
                        "label": r["label"],
                        "email": r.get("email") or "",
                        "cookieCount": c_count,
                        "poolGroup": r.get("pool_group") or "default",
                        "healthStatus": r.get("health_status") or "unknown",
                        "active": bool(r.get("active", True)),
                    })
                self._send_json(200, {"ok": True, "accounts": accounts})
                return

            if parsed.path == "/api/switch/quote":
                if not self._is_client_authorized():
                    self._send_json(401, {"ok": False, "error": "INVALID_API_KEY"})
                    return
                key = (parse_qs(parsed.query).get("licenseKey") or [""])[0]
                row, err = verify_license_in_db(key)
                if err:
                    self._send_json(403, {"ok": False, "error": err, "deactivated": True})
                    return
                self._send_json(200, {"ok": True, **row_to_license_dict(row)})
                return

            self._send_json(404, {"ok": False, "error": "Not found"})
        except Exception as e:
            self._send_json(500, {"ok": False, "error": str(e)})

    def do_DELETE(self):
        parsed = urlparse(self.path)
        if not self._is_admin_authorized():
            self._send_json(403, {"ok": False, "error": "ADMIN_KEY_REQUIRED"})
            return
        m_lic = re.match(r"^/api/admin/licenses/([^/]+)$", parsed.path)
        if m_lic:
            key = urllib.parse.quote(urllib.parse.unquote(m_lic.group(1)).strip().upper())
            sb_request("DELETE", f"licenses?license_key=eq.{key}")
            self._send_json(200, {"ok": True})
            return
        m_acc = re.match(r"^/api/accounts/(\d+)$", parsed.path)
        if m_acc:
            sb_request("DELETE", f"accounts?id=eq.{m_acc.group(1)}")
            self._send_json(200, {"ok": True})
            return
        self._send_json(404, {"ok": False, "error": "Not found"})

    def do_POST(self):
        parsed = urlparse(self.path)
        data = self._read_json()
        try:
            if parsed.path == "/api/admin/login":
                if str(data.get("password") or "") == get_dashboard_password():
                    tok = sign_session_token()
                    self._send_json(
                        200,
                        {"ok": True},
                        extra_headers={"Set-Cookie": f"sh_admin_session={tok}; Path=/; HttpOnly; SameSite=Lax; Secure"},
                    )
                else:
                    self._send_json(401, {"ok": False, "message": "Invalid password"})
                return

            if parsed.path == "/api/admin/logout":
                self._send_json(200, {"ok": True}, extra_headers={"Set-Cookie": "sh_admin_session=; Path=/; Max-Age=0"})
                return

            if parsed.path.startswith("/api/admin/") and not self._is_admin_authorized():
                self._send_json(401, {"ok": False, "error": "AUTH_REQUIRED"})
                return

            if parsed.path == "/api/admin/licenses":
                key = str(data.get("licenseKey") or generate_key()).strip().upper()
                credits = int(data.get("credits", 100))
                daily_limit = int(data.get("dailySwitchLimit", 50))
                pool_group = str(data.get("poolGroup") or "default").strip() or "default"
                expires_at = str(data.get("expiresAt") or "").strip()
                st, res = sb_request("POST", "licenses", body={
                    "license_key": key,
                    "credits": credits,
                    "daily_switch_limit": daily_limit,
                    "pool_group": pool_group,
                    "expires_at": expires_at,
                    "active": True,
                })
                if st >= 400:
                    self._send_json(st, {"ok": False, "message": str(res)})
                    return
                sb_request("POST", "credit_logs", body={
                    "license_key": key, "delta": credits, "balance_after": credits, "reason": "license_created"
                })
                self._send_json(200, {"ok": True, "licenseKey": key})
                return

            if parsed.path == "/api/admin/licenses/update":
                key = str(data.get("licenseKey") or "").strip().upper()
                if not key:
                    self._send_json(400, {"ok": False, "message": "licenseKey required"})
                    return
                patch = {}
                if data.get("resetHwid"):
                    patch["hwid"] = None
                if "dailySwitchLimit" in data:
                    patch["daily_switch_limit"] = int(data["dailySwitchLimit"])
                if "poolGroup" in data:
                    patch["pool_group"] = str(data["poolGroup"] or "default").strip()
                if "expiresAt" in data:
                    patch["expires_at"] = str(data["expiresAt"] or "").strip()
                if "active" in data:
                    patch["active"] = bool(data["active"])
                if patch:
                    sb_request("PATCH", f"licenses?license_key=eq.{urllib.parse.quote(key)}", body=patch)
                if "delta" in data:
                    adjust_license_credits(key, delta=int(data["delta"]), reason=data.get("reason") or "admin_adjust")
                elif "credits" in data:
                    adjust_license_credits(key, set_value=int(data["credits"]), reason=data.get("reason") or "admin_set")
                self._send_json(200, {"ok": True})
                return

            if parsed.path == "/api/admin/accounts/toggle":
                sb_request("PATCH", f"accounts?id=eq.{int(data.get('id', 0))}", body={"active": bool(data.get("active", True))})
                self._send_json(200, {"ok": True})
                return

            if parsed.path == "/api/admin/accounts/health-check":
                auto_disable = bool(data.get("autoDisable", True))
                now = datetime.now(timezone.utc).isoformat()
                _, rows = sb_request("GET", "accounts?select=id,label,cookies_json,active")
                results = []
                for r in (rows or []):
                    status, detail = evaluate_account_cookies(r["cookies_json"])
                    new_active = bool(r.get("active", True))
                    if auto_disable and status in ("expired", "missing_auth", "invalid_json", "empty"):
                        new_active = False
                    sb_request("PATCH", f"accounts?id=eq.{r['id']}", body={
                        "health_status": status, "last_checked_at": now, "active": new_active
                    })
                    results.append({"id": r["id"], "label": r["label"], "status": status, "detail": detail, "active": new_active})
                self._send_json(200, {"ok": True, "results": results})
                return

            if parsed.path == "/api/admin/settings":
                if "geminiApiKey" in data:
                    set_setting("gemini_api_key", str(data["geminiApiKey"] or "").strip())
                if data.get("dashboardPassword"):
                    set_setting("dashboard_password", str(data["dashboardPassword"]).strip())
                self._send_json(200, {"ok": True, "geminiConfigured": bool(get_gemini_api_key())})
                return

            if parsed.path == "/api/verify-license":
                key = data.get("licenseKey") or data.get("p_license_key") or ""
                hwid = data.get("hwid") or data.get("p_device_id") or ""
                row, err = verify_license_in_db(key, hwid)
                if err:
                    self._send_json(200, {"ok": False, "message": err, "deactivated": err in ("LICENSE_INACTIVE", "LICENSE_NOT_FOUND", "LICENSE_EXPIRED")})
                    return
                self._send_json(200, {"ok": True, "license": row_to_license_dict(row)})
                return

            if parsed.path == "/api/accounts":
                if not self._is_admin_authorized():
                    self._send_json(403, {"ok": False, "error": "ADMIN_KEY_REQUIRED"})
                    return
                label = str(data.get("label") or "").strip()
                cookies = data.get("cookies")
                if not label or not isinstance(cookies, list) or not cookies:
                    self._send_json(400, {"ok": False, "message": "label and cookies array required"})
                    return
                pool_group = str(data.get("poolGroup") or "default").strip() or "default"
                health, _ = evaluate_account_cookies(json.dumps(cookies))
                now = datetime.now(timezone.utc).isoformat()
                _, saved = sb_request("POST", "accounts", body={
                    "label": label,
                    "email": str(data.get("email") or "").strip(),
                    "cookies_json": json.dumps(cookies),
                    "token": str(data.get("token") or "").strip(),
                    "pool_group": pool_group,
                    "health_status": health,
                    "last_checked_at": now,
                    "active": True,
                }, prefer="resolution=merge-duplicates,return=representation")
                acc_id = saved[0]["id"] if isinstance(saved, list) and saved else None
                self._send_json(200, {"ok": True, "id": acc_id, "label": label, "cookieCount": len(cookies), "poolGroup": pool_group, "healthStatus": health})
                return

            if not self._is_client_authorized():
                self._send_json(401, {"ok": False, "error": "INVALID_API_KEY"})
                return

            if parsed.path == "/api/v1/prompt/optimize":
                out, mode = optimize_prompt(data.get("prompt"), str(data.get("preset") or "feature").lower())
                self._send_json(200, {"ok": True, "optimizedPrompt": out, "mode": mode})
                return

            if parsed.path == "/api/switch":
                key = data.get("licenseKey") or self.headers.get("x-license-key") or ""
                invite_url = data.get("inviteUrl") or None
                row, err = verify_license_in_db(key)
                if err:
                    self._send_json(403, {"ok": False, "error": err, "deactivated": True, "message": err})
                    return
                if int(row.get("credits") or 0) <= 0:
                    self._send_json(402, {"ok": False, "error": "INSUFFICIENT_CREDITS", "message": "Insufficient credits"})
                    return
                if int(row.get("daily_switches_count") or 0) >= int(row.get("daily_switch_limit") or 50):
                    self._send_json(429, {"ok": False, "error": "DAILY_LIMIT_REACHED", "message": "Daily switch limit reached"})
                    return

                lic_group = row.get("pool_group") or "default"
                q = "accounts?active=eq.true&order=last_used_at.asc.nullsfirst,id.asc&limit=1"
                if lic_group != "all":
                    q += f"&pool_group=eq.{urllib.parse.quote(lic_group)}"
                _, accs = sb_request("GET", q)
                if not isinstance(accs, list) or not accs:
                    self._send_json(404, {"ok": False, "error": "NO_ACCOUNTS", "message": f"No active accounts in pool '{lic_group}'"})
                    return
                acc = accs[0]
                now = datetime.now(timezone.utc).isoformat()
                new_credits, _ = adjust_license_credits(row["license_key"], delta=-1, reason=f"switch:{acc['label']}")
                new_sc = int(row.get("switch_count") or 0) + 1
                new_daily = int(row.get("daily_switches_count") or 0) + 1
                sb_request("PATCH", f"licenses?license_key=eq.{urllib.parse.quote(row['license_key'])}", body={
                    "switch_count": new_sc, "daily_switches_count": new_daily, "last_switch_at": now
                })
                sb_request("PATCH", f"accounts?id=eq.{acc['id']}", body={"last_used_at": now})

                self._send_json(200, {
                    "success": True,
                    "accountId": str(acc["id"]),
                    "email": acc.get("email") or "",
                    "label": acc["label"],
                    "poolGroup": acc.get("pool_group") or "default",
                    "credits": new_credits,
                    "deductedCredits": 1,
                    "switchCount": new_sc,
                    "dailySwitchesCount": new_daily,
                    "dailySwitchLimit": int(row.get("daily_switch_limit") or 50),
                    "targetUrl": invite_url,
                    "invitationAccepted": bool(invite_url),
                    "session": {"cookies": json.loads(acc["cookies_json"]), "localStorage": {}, "token": acc.get("token") or None},
                })
                return

            self._send_json(404, {"ok": False, "error": "Not found"})
        except Exception as e:
            self._send_json(500, {"ok": False, "error": str(e)})
