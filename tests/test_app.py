import os
import sys
import time
from pathlib import Path

import pytest

os.environ["APP_MODE"] = "demo"
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
import app as service

@pytest.fixture
def client(tmp_path, monkeypatch):
    import sqlite3
    db = tmp_path / "test.sqlite3"
    with sqlite3.connect(db) as conn:
        conn.execute("CREATE TABLE records (collection TEXT, id TEXT, data TEXT, PRIMARY KEY(collection,id))")
    monkeypatch.setattr(service, "DB_PATH", db)
    service.limits.clear()
    service.app.config.update(TESTING=True)
    return service.app.test_client()

def register(client, email="person@example.com"):
    return client.post("/api/auth/register", json={
        "name": "Test Person", "email": email, "mobile": "+15551234567", "password": "test-password-123"
    })

def test_authentication(client):
    assert client.get("/api/profile").status_code == 401
    assert register(client).status_code == 200
    assert register(client).status_code == 409
    assert client.post("/api/auth/logout", json={}).status_code == 200
    assert client.post("/api/auth/login", json={"email":"person@example.com","password":"wrong"}).status_code == 401
    assert client.post("/api/auth/login", json={"email":"person@example.com","password":"test-password-123"}).status_code == 200
    assert client.get("/api/admin").status_code == 403

def test_sos_tracking_and_revocation(client):
    assert register(client).status_code == 200
    c = client.post("/api/contacts", json={"name":"Friend","phone":"+15551234568","relationship":"Friend"}).json["contacts"][0]
    assert client.post("/api/contacts/"+c["id"]+"/verify", json={}).status_code == 200
    response = client.post("/api/sos", json={"request_id":"one"})
    assert response.status_code == 201
    sid = response.json["session"]["id"]
    token = response.json["tracking_url"].split("token=")[1]
    assert client.post("/api/sos", json={"request_id":"one"}).json["session"]["id"] == sid
    assert client.post("/api/sessions/"+sid+"/location", json={"lat":91,"lon":1,"accuracy":5}).status_code == 400
    assert client.post("/api/sessions/"+sid+"/location", json={"lat":12.5,"lon":77.5,"accuracy":5}).status_code == 200
    visitor = service.app.test_client()
    assert visitor.post("/api/track", json={"token":token}).json["session"]["location"]["lat"] == 12.5
    for _ in range(100):
        r = client.get("/api/history").json["sessions"][0]
        if not r["sms_pending"]:
            break
        time.sleep(.02)
    assert r["notifications"][0]["status"] == "demo"
    assert client.post("/api/sessions/"+sid+"/end", json={}).status_code == 200
    assert visitor.post("/api/track", json={"token":token}).status_code == 404
    assert client.get("/api/history").json["sessions"][0]["location_seen"] is True

def test_ownership_and_origin(client):
    register(client)
    sid = client.post("/api/sos", json={"request_id":"one"}).json["session"]["id"]
    other = service.app.test_client()
    register(other, "other@example.com")
    assert other.post("/api/sessions/"+sid+"/end", json={}).status_code == 404
    assert other.get("/api/history").json["sessions"] == []
    assert client.post("/api/sos", json={"request_id":"two"}, headers={"Origin":"https://evil.example"}).status_code == 403

def test_classifier_and_contact_edit(client):
    register(client)
    sid = client.post("/api/sos", json={"request_id":"one"}).json["session"]["id"]
    result = client.post("/api/sessions/"+sid+"/classify", json={"text":"My kitchen is on fire and I see smoke"})
    assert result.json["result"]["category"] == "Fire Emergency"
    assert client.post("/api/sessions/"+sid+"/classify", json={"text":"xyzzy"}).json["result"]["category"] == "Other / Unknown"
    c = client.post("/api/contacts", json={"name":"Friend","phone":"+15551234568","relationship":"Friend"}).json["contacts"][0]
    client.post("/api/contacts/"+c["id"]+"/verify", json={})
    updated = client.post("/api/contacts", json={**c,"phone":"+15551234569"}).json["contacts"][0]
    assert updated["verified"] is False
    assert client.post("/api/contacts/"+c["id"]+"/delete", json={}).json["contacts"] == []

def test_sos_contact_selection_is_owned_and_persists(client):
    register(client)
    first = client.post("/api/contacts", json={"name":"First","phone":"+15551234568"}).json
    a = first["contacts"][0]["id"]
    assert first["primary_id"] == a
    second = client.post("/api/contacts", json={"name":"Second","phone":"+15551234569"}).json
    b = second["contacts"][1]["id"]
    assert client.post("/api/contacts/"+b+"/primary", json={}).json["primary_id"] == b
    other = service.app.test_client()
    register(other, "other@example.com")
    assert other.post("/api/contacts/"+b+"/primary", json={}).status_code == 404
    assert client.get("/api/contacts").json["primary_id"] == b
    assert client.post("/api/contacts/"+b+"/delete", json={}).json["primary_id"] == a

def test_local_mode_requires_account_and_disables_simulated_verification(client, monkeypatch):
    monkeypatch.setattr(service, "MODE", "local")
    assert client.post("/api/auth/demo", json={}).status_code == 403
    assert register(client).status_code == 200
    c = client.post("/api/contacts", json={"name":"Friend","phone":"+15551234568"}).json["contacts"][0]
    assert client.post("/api/contacts/"+c["id"]+"/verify", json={}).status_code == 409

def test_expired_session_clears_location(client):
    register(client)
    response = client.post("/api/sos", json={"request_id":"one"})
    sid = response.json["session"]["id"]
    token = response.json["tracking_url"].split("token=")[1]
    r = service.get("sessions", sid)
    r.update(created=service.now()-3601, location={"lat":1,"lon":2,"accuracy":3})
    service.put("sessions", sid, r)
    expired = service.get("sessions", sid)
    assert expired["status"] == "ended"
    assert expired["location"] is None
    assert client.post("/api/track", json={"token":token}).status_code == 404

def test_render_https_origin_behind_http_proxy(client, monkeypatch):
    monkeypatch.setenv("RENDER_EXTERNAL_URL", "https://safealert-ai-8bt0.onrender.com")
    headers = {"Origin": "https://safealert-ai-8bt0.onrender.com"}
    base = "http://safealert-ai-8bt0.onrender.com"
    response = client.post("/api/auth/demo", json={}, headers=headers, base_url=base)
    assert response.status_code == 200
    assert client.post("/api/track", json={"token":"invalid"}, headers=headers, base_url=base).status_code == 404
    assert client.post("/api/auth/demo", json={}, headers={"Origin":"https://evil.example"}, base_url=base).status_code == 403
    session = client.post("/api/sos", json={"request_id":"proxy"}, headers=headers, base_url=base)
    assert session.status_code == 201
    assert session.json["tracking_url"].startswith("https://safealert-ai-8bt0.onrender.com/track")
