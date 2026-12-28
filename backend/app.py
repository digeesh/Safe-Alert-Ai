import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import threading
import time
from collections import defaultdict, deque
from functools import wraps
from pathlib import Path

from dotenv import load_dotenv
from flask import Flask, abort, g, jsonify, request, send_from_directory, session
from werkzeug.security import check_password_hash, generate_password_hash
from classifier import CATEGORIES, classify

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")
MODE = os.getenv("APP_MODE", "demo")
if MODE not in ("demo", "local", "firebase"):
    raise RuntimeError("APP_MODE must be demo, local or firebase")
if MODE == "firebase" and not all(os.getenv(k) for k in (
    "SECRET_KEY", "FIREBASE_DATABASE_URL", "FIREBASE_WEB_API_KEY",
    "FIREBASE_AUTH_DOMAIN", "FIREBASE_PROJECT_ID", "FIREBASE_APP_ID")):
    raise RuntimeError("Firebase mode requires all Firebase settings and SECRET_KEY")
app = Flask(__name__, static_folder=str(ROOT / "frontend"), static_url_path="/static")
app.config.update(SECRET_KEY=os.getenv("SECRET_KEY") or secrets.token_hex(32),
                  SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Lax",
                  SESSION_COOKIE_SECURE=MODE == "firebase" or os.getenv("COOKIE_SECURE", "").lower() == "true",
                  MAX_CONTENT_LENGTH=16384)
db_lock = threading.RLock()
DB_PATH = Path(os.getenv("SAFEALERT_DB_PATH") or ROOT / "backend" / "safealert.sqlite3")
firebase_db = None
if MODE == "firebase":
    import firebase_admin
    from firebase_admin import db as firebase_db
    firebase_admin.initialize_app(options={"databaseURL": os.environ["FIREBASE_DATABASE_URL"]})
else:
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("CREATE TABLE IF NOT EXISTS records (collection TEXT, id TEXT, data TEXT, PRIMARY KEY(collection,id))")

def put(collection, key, value):
    if firebase_db:
        firebase_db.reference(collection + "/" + key).set(json.dumps(value))
    else:
        with db_lock, sqlite3.connect(DB_PATH) as conn:
            conn.execute("INSERT OR REPLACE INTO records VALUES (?,?,?)", (collection, key, json.dumps(value)))

def get(collection, key):
    if firebase_db:
        raw = firebase_db.reference(collection + "/" + key).get()
        value = json.loads(raw) if raw else None
        return expire_session(key, value) if collection == "sessions" else value
    with db_lock, sqlite3.connect(DB_PATH) as conn:
        row = conn.execute("SELECT data FROM records WHERE collection=? AND id=?", (collection, key)).fetchone()
    value = json.loads(row[0]) if row else None
    return expire_session(key, value) if collection == "sessions" else value

def all_records(collection):
    if firebase_db:
        values = {k: json.loads(v) for k, v in (firebase_db.reference(collection).get() or {}).items()}
    else:
        with db_lock, sqlite3.connect(DB_PATH) as conn:
            rows = conn.execute("SELECT id,data FROM records WHERE collection=?", (collection,)).fetchall()
        values = {key: json.loads(data) for key, data in rows}
    if collection == "sessions":
        return {key: expire_session(key, value) for key, value in values.items()}
    return values

def expire_session(key, record):
    if record and record["status"] == "active" and time.time() >= record["created"] + 3600:
        record.update(status="ended", ended=record["created"] + 3600, location=None)
        put("sessions", key, record)
        revoke_tracking(record)
    return record

def revoke_tracking(record):
    for token_hash in {record["token_hash"], *record.get("extra_token_hashes", [])}:
        delete("tracking", token_hash)

def session_tracking_url(record):
    # A secret-derived token can be recovered after reload without storing it in plaintext.
    key = app.secret_key
    if isinstance(key, str):
        key = key.encode()
    token = hmac.new(key, ("tracking:" + record["id"]).encode(), hashlib.sha256).hexdigest()
    token_hash = digest(token)
    if token_hash != record["token_hash"] and token_hash not in record.get("extra_token_hashes", []):
        # Keep older links valid until the session ends.
        record.setdefault("extra_token_hashes", []).append(token_hash)
        put("sessions", record["id"], record)
        put("tracking", token_hash, {"session": record["id"], "expires": record["created"] + 3600})
    return public_origin() + "/track#token=" + token

def location_access_token(sid):
    key = app.secret_key
    if isinstance(key, str):
        key = key.encode()
    return hmac.new(key, ("location-upload:" + sid).encode(), hashlib.sha256).hexdigest()

def delete(collection, key):
    if firebase_db:
        firebase_db.reference(collection + "/" + key).delete()
    else:
        with db_lock, sqlite3.connect(DB_PATH) as conn:
            conn.execute("DELETE FROM records WHERE collection=? AND id=?", (collection, key))

def uid():
    return secrets.token_hex(16)

def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()

def now():
    return int(time.time())

def body():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        abort(400, "Expected a JSON object")
    return data

def clean(value, limit=120):
    return str(value or "").strip()[:limit]

def phone(value):
    value = clean(value, 30).replace(" ", "").replace("-", "")
    if not re.fullmatch(r"\+[1-9]\d{7,14}", value):
        abort(400, "Enter a phone number in international format, such as +15551234567")
    return value

def public_origin():
    # Render terminates TLS before forwarding to the WSGI server. Its internal
    # request scheme can therefore be HTTP even for a public HTTPS request.
    configured = os.getenv("PUBLIC_BASE_URL") or os.getenv("RENDER_EXTERNAL_URL")
    return (configured or request.host_url).rstrip("/")

limits = defaultdict(deque)
limit_lock = threading.Lock()
@app.before_request
def guard():
    if request.path.startswith("/api/"):
        scope = "auth" if request.path.startswith("/api/auth/") else "verify" if request.path.endswith("/verify") else "api"
        key = (request.remote_addr or "unknown", scope)
        with limit_lock:
            q = limits[key]
            while q and q[0] < time.monotonic() - 60:
                q.popleft()
            limit = 10 if scope == "auth" else 5 if scope == "verify" else 180
            if len(q) >= limit:
                abort(429, "Too many requests")
            q.append(time.monotonic())
        if request.method in ("POST", "PUT", "DELETE") and request.path != "/api/sms/status":
            origin = request.headers.get("Origin")
            if origin and origin.rstrip("/") != public_origin():
                abort(403, "Cross-origin requests are not allowed")
            if not request.is_json:
                abort(415, "JSON required")

@app.errorhandler(400)
@app.errorhandler(401)
@app.errorhandler(403)
@app.errorhandler(404)
@app.errorhandler(409)
@app.errorhandler(415)
@app.errorhandler(429)
def error(exc):
    return jsonify(error=exc.description), exc.code

@app.after_request
def headers(response):
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Frame-Options"] = "DENY"
    if request.path.startswith("/api/") or request.path.startswith("/track"):
        response.headers["Cache-Control"] = "no-store"
    return response

def authenticated(fn):
    @wraps(fn)
    def wrapped(*args, **kwargs):
        if MODE == "firebase":
            from firebase_admin import auth
            token = request.headers.get("Authorization", "").removeprefix("Bearer ")
            try:
                claims = auth.verify_id_token(token, check_revoked=True)
                g.uid = claims["uid"]
                g.email = claims.get("email", "")
                g.admin = claims.get("admin") is True
            except Exception:
                abort(401, "Sign in again")
        else:
            g.uid = session.get("uid")
            g.admin = MODE == "demo" and bool(session.get("demo"))
            if not g.uid:
                abort(401, "Sign in required")
        return fn(*args, **kwargs)
    return wrapped

def profile(user_id):
    return get("profiles", user_id) or {}

@app.get("/")
@app.get("/track")
def index():
    return send_from_directory(app.static_folder, "index.html")

@app.get("/api/config")
def config():
    public = None
    if MODE == "firebase":
        public = dict(apiKey=os.environ["FIREBASE_WEB_API_KEY"], authDomain=os.environ["FIREBASE_AUTH_DOMAIN"],
                      projectId=os.environ["FIREBASE_PROJECT_ID"], appId=os.environ["FIREBASE_APP_ID"])
    sms_configured = MODE != "demo" and all(os.getenv(k) for k in (
        "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM_NUMBER",
        "TWILIO_VERIFY_SERVICE_SID", "PUBLIC_BASE_URL"))
    ephemeral_storage = MODE == "local" and bool(os.getenv("RENDER_EXTERNAL_URL")) and not os.getenv("SAFEALERT_DB_PATH")
    return jsonify(mode=MODE, firebase=public, sms_configured=sms_configured, ephemeral_storage=ephemeral_storage)

@app.post("/api/auth/<action>")
def local_auth(action):
    if MODE == "firebase":
        abort(403, "Use Firebase Authentication")
    data = body()
    if action == "logout":
        session.clear()
        return jsonify(ok=True)
    if action == "demo":
        if MODE != "demo":
            abort(403, "Create an account or sign in")
        user_id = uid()
        put("profiles", user_id, {"name": "Demo responder", "email": "", "mobile": "", "created": now()})
        session.clear()
        session.update(uid=user_id, demo=True)
        return jsonify(profile=profile(user_id))
    email = clean(data.get("email"), 254).lower()
    password = str(data.get("password") or "")
    key = digest(email)
    if action == "register":
        name = clean(data.get("name"))
        if not name or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email) or not 8 <= len(password) <= 128:
            abort(400, "Provide a name, valid email and password of 8–128 characters")
        mobile = phone(data.get("mobile"))
        with db_lock:
            if get("accounts", key):
                abort(409, "Email already registered")
            user_id = uid()
            put("accounts", key, {"uid": user_id, "hash": generate_password_hash(password)})
            put("profiles", user_id, {"name": name, "email": email, "mobile": mobile, "created": now()})
    elif action == "login":
        account = get("accounts", key)
        if not account or not check_password_hash(account["hash"], password[:129]):
            abort(401, "Invalid email or password")
        user_id = account["uid"]
    else:
        abort(404)
    session.clear()
    session["uid"] = user_id
    return jsonify(profile=profile(user_id))

@app.route("/api/profile", methods=["GET", "POST"])
@authenticated
def profile_api():
    if request.method == "POST":
        data = body()
        p = profile(g.uid)
        name = clean(data.get("name"))
        if not name:
            abort(400, "Name required")
        email = g.email if MODE == "firebase" else p.get("email", "")
        p.update(name=name, email=email, mobile=phone(data.get("mobile")))
        put("profiles", g.uid, p)
    return jsonify(profile=profile(g.uid))

def contacts_for(user_id):
    return get("contacts", user_id) or {}

def contact_response(user_id, contacts):
    selected = get("sos_contacts", user_id)
    if selected not in contacts:
        selected = next(iter(contacts), None)
    return jsonify(contacts=list(contacts.values()), primary_id=selected)

@app.post("/api/contacts/<cid>/primary")
@authenticated
def select_sos_contact(cid):
    contacts = contacts_for(g.uid)
    if cid not in contacts:
        abort(404)
    put("sos_contacts", g.uid, cid)
    return contact_response(g.uid, contacts)

@app.route("/api/contacts", methods=["GET", "POST"])
@authenticated
def contacts_api():
    contacts = contacts_for(g.uid)
    if request.method == "POST":
        data = body()
        name = clean(data.get("name"))
        number = phone(data.get("phone"))
        if not name:
            abort(400, "Contact name required")
        cid = clean(data.get("id"), 32) or uid()
        if not re.fullmatch(r"[a-f0-9]{32}", cid) or (data.get("id") and cid not in contacts):
            abort(404, "Contact not found")
        old = contacts.get(cid, {})
        contacts[cid] = {"id": cid, "name": name, "phone": number,
                         "relationship": clean(data.get("relationship")),
                         "verified": bool(old.get("verified") and old.get("phone") == number)}
        put("contacts", g.uid, contacts)
    return contact_response(g.uid, contacts)

@app.post("/api/contacts/<cid>/delete")
@authenticated
def delete_contact(cid):
    contacts = contacts_for(g.uid)
    if cid not in contacts:
        abort(404)
    del contacts[cid]
    put("contacts", g.uid, contacts)
    if get("sos_contacts", g.uid) == cid:
        delete("sos_contacts", g.uid)
    return contact_response(g.uid, contacts)

def twilio_client():
    from twilio.rest import Client
    return Client(os.environ["TWILIO_ACCOUNT_SID"], os.environ["TWILIO_AUTH_TOKEN"])

@app.post("/api/contacts/<cid>/verify")
@authenticated
def verify_contact(cid):
    contacts = contacts_for(g.uid)
    c = contacts.get(cid)
    if not c:
        abort(404)
    data = body()
    if MODE == "demo":
        c["verified"] = True
    else:
        if not all(os.getenv(k) for k in ("TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_VERIFY_SERVICE_SID")):
            abort(409, "Phone verification is not configured")
        try:
            service = twilio_client().verify.v2.services(os.environ["TWILIO_VERIFY_SERVICE_SID"])
            if data.get("code"):
                result = service.verification_checks.create(to=c["phone"], code=clean(data["code"], 12))
                if result.status != "approved":
                    abort(400, "Verification code not approved")
                c["verified"] = True
            else:
                service.verifications.create(to=c["phone"], channel="sms")
                return jsonify(pending=True)
        except Exception as exc:
            if getattr(exc, "code", None) == 400:
                raise
            abort(409, "Verification service unavailable or code invalid")
    put("contacts", g.uid, contacts)
    return jsonify(contacts=list(contacts.values()))

def submit_sms(sid, tracking_url, user_id):
    record = get("sessions", sid)
    if not record:
        return
    recipients = [c for c in contacts_for(user_id).values() if c.get("verified")]
    for c in recipients:
        state = {"contact": c["name"], "status": "demo" if MODE == "demo" else "failed"}
        if MODE != "demo":
            try:
                base = os.environ["PUBLIC_BASE_URL"].rstrip("/")
                if not base.startswith("https://"):
                    raise ValueError("HTTPS public URL required")
                msg = twilio_client().messages.create(
                    to=c["phone"], from_=os.environ["TWILIO_FROM_NUMBER"],
                    body="SAFEALERT AI – EMERGENCY ALERT\nAn SOS was activated. Please check on the user. Live status: " + tracking_url,
                    status_callback=base + "/api/sms/status")
                state["status"] = msg.status or "submitted"
                put("message_index", msg.sid, {"session": sid})
                state["sid"] = msg.sid
            except Exception:
                state["status"] = "failed"
        with db_lock:
            latest = get("sessions", sid)
            if not latest:
                return
            latest["notifications"].append(state)
            put("sessions", sid, latest)
    with db_lock:
        latest = get("sessions", sid)
        if not latest:
            return
        latest["sms_pending"] = False
        put("sessions", sid, latest)

def owned(sid):
    record = get("sessions", sid)
    if not record or record["owner"] != g.uid:
        abort(404, "Session not found")
    return record

def public_record(record):
    return {k: v for k, v in record.items() if k not in ("owner", "token_hash", "extra_token_hashes", "request_id")}

@app.post("/api/sos")
@authenticated
def sos():
    data = body()
    rid = clean(data.get("request_id"), 80)
    if not rid:
        abort(400, "Request ID required")
    # Serialize duplicate requests in this process.
    with db_lock:
        for record in all_records("sessions").values():
            if record["owner"] == g.uid and record["status"] == "active":
                url = session_tracking_url(record)
                return jsonify(session=public_record(record), tracking_url=url)
        sid = uid()
        key = app.secret_key
        if isinstance(key, str):
            key = key.encode()
        token = hmac.new(key, ("tracking:" + sid).encode(), hashlib.sha256).hexdigest()
        th = digest(token)
        record = {"id": sid, "owner": g.uid, "request_id": rid, "token_hash": th,
                  "created": now(), "status": "active", "category": "Other / Unknown",
                  "location": None, "location_seen": False, "notifications": [], "sms_pending": True}
        put("sessions", sid, record)
        put("tracking", th, {"session": sid, "expires": now() + 3600})
    base = public_origin()
    url = base + "/track#token=" + token
    threading.Thread(target=submit_sms, args=(sid, url, g.uid), daemon=True).start()
    return jsonify(session=public_record(record), tracking_url=url), 201

@app.post("/api/sessions/<sid>/tracking-link")
@authenticated
def tracking_link(sid):
    with db_lock:
        record = owned(sid)
        if record["status"] != "active":
            abort(409, "Session ended")
        return jsonify(tracking_url=session_tracking_url(record))

@app.post("/api/sessions/<sid>/location")
@authenticated
def location(sid):
    return save_location(sid, body(), owned(sid))

@app.post("/api/sessions/<sid>/location-access")
@authenticated
def location_access(sid):
    record = owned(sid)
    if record["status"] != "active":
        abort(409, "Session ended")
    return jsonify(token=location_access_token(sid), expires_in=max(0, record["created"] + 3600 - now()))

def upload_record(data):
    sid = clean(data.get("session_id"), 32)
    token = request.headers.get("Authorization", "").removeprefix("Bearer ")
    if not re.fullmatch(r"[a-f0-9]{32}", sid) or not re.fullmatch(r"[a-f0-9]{64}", token) or not hmac.compare_digest(token, location_access_token(sid)):
        abort(401, "Invalid location access")
    record = get("sessions", sid)
    if not record or record["status"] != "active":
        abort(409, "Session ended")
    return sid, record

@app.post("/api/location-update")
def native_location_update():
    data = body()
    sid, record = upload_record(data)
    save_location(sid, data, record)
    return jsonify(ok=True)

@app.post("/api/location-stop")
def native_location_stop():
    data = body()
    sid, record = upload_record(data)
    with db_lock:
        record = get("sessions", sid)
        if not record or record["status"] != "active":
            abort(409, "Session ended")
        record.update(status="ended", ended=now(), location=None)
        put("sessions", sid, record)
        revoke_tracking(record)
    return jsonify(ok=True)

def save_location(sid, data, record):
    try:
        lat, lon, accuracy = float(data["lat"]), float(data["lon"]), float(data["accuracy"])
        if not (-90 <= lat <= 90 and -180 <= lon <= 180 and 0 <= accuracy <= 1000000):
            raise ValueError()
    except (KeyError, TypeError, ValueError):
        abort(400, "Invalid location")
    with db_lock:
        r = get("sessions", sid)
        if not r:
            abort(404, "Session not found")
        if r["status"] != "active":
            abort(409, "Session ended")
        r["location"] = {"lat": lat, "lon": lon, "accuracy": accuracy, "updated": now()}
        r["location_seen"] = True
        put("sessions", sid, r)
    return jsonify(session=public_record(r))

@app.post("/api/sessions/<sid>/classify")
@authenticated
def classify_session(sid):
    data = body()
    result = classify(clean(data.get("text"), 1000))
    if data.get("category"):
        if data["category"] not in CATEGORIES:
            abort(400, "Invalid category")
        result = {"category": data["category"], "reason": "Category corrected by user."}
    with db_lock:
        r = owned(sid)
        if r["status"] != "active":
            abort(409, "Session ended")
        r.update(result)
        put("sessions", sid, r)
    return jsonify(session=public_record(r), result=result)

@app.post("/api/sessions/<sid>/end")
@authenticated
def end(sid):
    with db_lock:
        r = owned(sid)
        r.update(status="ended", ended=now(), location=None)
        put("sessions", sid, r)
        revoke_tracking(r)
    return jsonify(session=public_record(r))

@app.get("/api/history")
@authenticated
def history():
    rows = [public_record(r) for r in all_records("sessions").values() if r["owner"] == g.uid]
    return jsonify(sessions=sorted(rows, key=lambda r: r["created"], reverse=True))

@app.post("/api/track")
def track():
    token = clean(body().get("token"), 100)
    link = get("tracking", digest(token))
    if not link or link["expires"] < now():
        abort(404, "Tracking link expired or invalid")
    r = get("sessions", link["session"])
    if not r or r["status"] != "active":
        abort(404, "Tracking has ended")
    return jsonify(session={k: r.get(k) for k in ("id", "status", "category", "location", "created")})

@app.post("/api/sms/status")
def sms_status():
    if MODE == "demo":
        abort(403)
    from twilio.request_validator import RequestValidator
    url = os.environ.get("PUBLIC_BASE_URL", "").rstrip("/") + "/api/sms/status"
    if not RequestValidator(os.environ["TWILIO_AUTH_TOKEN"]).validate(url, request.form, request.headers.get("X-Twilio-Signature", "")):
        abort(403)
    sid = request.form.get("MessageSid", "")
    index = get("message_index", sid)
    if index:
        with db_lock:
            r = get("sessions", index["session"])
            for n in r["notifications"]:
                if n.get("sid") == sid:
                    n["status"] = request.form.get("MessageStatus", "unknown")
            put("sessions", r["id"], r)
    return "", 204

@app.get("/api/admin")
@authenticated
def admin():
    if not g.admin:
        abort(403, "Administrator role required")
    rows = list(all_records("sessions").values())
    categories = {}
    statuses = {}
    for r in rows:
        categories[r["category"]] = categories.get(r["category"], 0) + 1
        for n in r["notifications"]:
            statuses[n["status"]] = statuses.get(n["status"], 0) + 1
    return jsonify(users=len(all_records("profiles")), total=len(rows),
                   active=sum(r["status"] == "active" for r in rows),
                   categories=categories, notifications=statuses, health="API online",
                   recent=[{k: r.get(k) for k in ("id", "created", "category", "status")}
                           for r in sorted((r for r in rows if MODE == "demo" and r["owner"] == g.uid),
                                           key=lambda r: r["created"], reverse=True)[:10]],
                   support=list(all_records("support").values())[-30:])

@app.post("/api/support")
def support():
    data = body()
    email = clean(data.get("email"), 254)
    message = clean(data.get("message"), 1500)
    if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email) or len(message) < 10:
        abort(400, "Enter a valid email and a message of at least 10 characters")
    if MODE != "demo":
        put("support", uid(), {"email": email, "message": message, "created": now()})
    return jsonify(ok=True, demo=MODE == "demo")

@app.cli.command("prune")
def prune():
    """Remove ended sessions older than RETENTION_DAYS and expired tracking links."""
    import click
    days = max(1, int(os.getenv("RETENTION_DAYS", "30")))
    cutoff = now() - days * 86400
    old = [sid for sid, r in all_records("sessions").items()
           if r["status"] == "ended" and r.get("ended", now()) < cutoff]
    expired = [key for key, r in all_records("tracking").items() if r["expires"] < now()]
    if click.confirm(f"Delete {len(old)} old sessions and {len(expired)} expired links?", default=False):
        for sid in old:
            delete("sessions", sid)
        for key in expired:
            delete("tracking", key)
        click.echo("Retention cleanup complete.")

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.getenv("PORT", "5000")), debug=False)
