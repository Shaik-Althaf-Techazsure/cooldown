"""The optional AI summary, against a stand-in AI service on this machine: no key, no credits, nothing sent outside."""
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from test_api import WEEK, c, doctor, enrol

from app import config, db, summary

NOTE = 'My name is Arjun and I live in Indiranagar'
seen, answer = [], {}


class StandIn(BaseHTTPRequestHandler):
    def do_POST(self):
        seen.append((self.path, dict(self.headers), self.rfile.read(int(self.headers['Content-Length'])).decode()))
        self.send_response(answer['status'])
        if answer['status'] == 307:
            self.send_header('Location', f'http://127.0.0.1:{self.server.server_port}/elsewhere')
        self.end_headers()
        self.wfile.write(answer['body'].encode())

    def log_message(self, *_):
        pass


def reply(text='Blink rate is 6.5 a minute.', status=200, stop='end_turn'):
    answer.update(status=status, body=json.dumps({'content': [{'type': 'thinking', 'thinking': 'hidden'},
                                                              {'type': 'text', 'text': text}], 'stop_reason': stop}))


@pytest.fixture
def ai(monkeypatch):
    srv = HTTPServer(('127.0.0.1', 0), StandIn)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    monkeypatch.setattr(config, 'AI_BASE_URL', f'http://127.0.0.1:{srv.server_port}/llm')
    monkeypatch.setattr(config, 'AI_API_KEY', 'test-key')
    monkeypatch.setattr(config, 'AI_MODEL', 'test/model')
    monkeypatch.setattr(config, 'AI_DAILY_LIMIT', 100)
    seen.clear()
    summary._made.clear()
    summary._today[:] = [None, 0]
    reply()
    yield
    srv.shutdown()


_n = iter(range(99))


def linked(demo=True, reports=1):
    p, dh = enrol(), doctor(f'ai{next(_n)}@example.com')
    ph = {'Authorization': 'Bearer ' + p['token']}
    for _ in range(reports):
        body = {**WEEK, 'selfReport': {**WEEK['selfReport'], 'note': NOTE, 'symptoms': ['dry_eyes', 'double_vision']}}
        assert c.post('/api/v1/reports', json=body, headers=ph).status_code == 201
    c.post('/api/v1/doctor/patients', json={'shareCode': p['shareCode']}, headers=dh)
    if demo:
        with db.Session() as s:
            s.get(db.Patient, p['patientId']).demo = True
            s.commit()
    return p, f"/api/v1/doctor/patients/{p['patientId']}", dh


def test_off_without_a_key():
    p, url, dh = linked()
    assert c.get(url, headers=dh).json()['canSummarise'] is False
    assert c.post(url + '/summary', headers=dh).status_code == 503
    assert c.get('/api/v1/screening').json()['aiSummary'] is None


def test_key_is_never_sent_over_plain_http(ai, monkeypatch):
    for base in ('http://example.com/llm', 'http://localhost.example.com', 'ftp://example.com', ''):
        monkeypatch.setattr(config, 'AI_BASE_URL', base)
        assert not summary.enabled()


def test_real_patients_are_never_sent(ai):
    p, url, dh = linked(demo=False)
    assert c.get(url, headers=dh).json()['canSummarise'] is False
    assert c.post(url + '/summary', headers=dh).status_code == 403
    assert seen == []


def test_only_the_patients_own_doctor(ai):
    p, url, dh = linked()
    assert c.post(url + '/summary', headers=doctor('ai-other@example.com')).status_code == 404
    assert c.post(url + '/summary').status_code == 401
    assert seen == []


def test_summary_sends_numbers_but_nothing_that_identifies(ai):
    p, url, dh = linked(reports=2)
    before = c.get(url, headers=dh).json()
    assert before['canSummarise'] is True
    r = c.post(url + '/summary', headers=dh)
    assert r.status_code == 200, r.text
    assert r.json() == {'text': 'Blink rate is 6.5 a minute.', 'model': 'test/model', 'unmatchedNumbers': []}
    path, headers, body = seen[0]
    assert path == '/llm/v1/messages' and headers['Authorization'] == 'Bearer test-key'
    for private in ('Arjun', NOTE, p['patientId'], p['shareCode'], p['shareCode'].replace('-', ''), 'Pixel', 'Dr Rao', '2026-12'):
        assert private not in body, private
    sent = json.loads(json.loads(body)['messages'][0]['content'])
    assert sent['measured']['blinks a minute while playing'] == 6.5 and sent['measured']['hours a day in the watched apps'] == 5.5
    assert sent['red_flag_symptoms'] == ['double vision'] and sent['symptoms'] == ['dry or gritty eyes']
    assert sent['scores']['eye']['previous_score'] == sent['scores']['eye']['score_out_of_100']
    assert c.post(url + '/summary', headers=dh).status_code == 200 and len(seen) == 1  # kept: not paid for twice
    after = c.get(url, headers=dh).json()
    assert after['latest'] == before['latest'] and after['openAlerts'] == before['openAlerts']  # changes no score


def test_made_up_numbers_are_flagged(ai):
    p, url, dh = linked()
    reply('Blinks 6.5 a minute (7 rounded), head bent 38 degrees, pain 8/10, and 97 times a day.')
    assert c.post(url + '/summary', headers=dh).json()['unmatchedNumbers'] == ['8', '97']


def test_service_problems_are_explained_and_not_kept(ai):
    p, url, dh = linked()
    for status, words in ((401, 'key'), (402, 'credits'), (429, 'busy'), (500, 'later'), (307, 'later')):
        reply(status=status)
        r = c.post(url + '/summary', headers=dh)
        assert r.status_code == 502 and words in r.json()['detail'], (status, r.text)
    assert all(path == '/llm/v1/messages' for path, *_ in seen)  # the key did not follow the redirect
    for kw in ({'text': ''}, {'stop': 'max_tokens'}, {'stop': 'refusal'}):
        reply(**kw)
        assert c.post(url + '/summary', headers=dh).status_code == 502
    for bad in ('<html>', '[]', '{}', '{"content": null}', '{"content": ["x"]}'):
        answer.update(status=200, body=bad)
        assert c.post(url + '/summary', headers=dh).status_code == 502, bad
    reply()
    assert c.post(url + '/summary', headers=dh).status_code == 200


def test_daily_limit_protects_the_credits(ai, monkeypatch):
    monkeypatch.setattr(config, 'AI_DAILY_LIMIT', 1)
    _, url1, dh1 = linked()
    _, url2, dh2 = linked()
    assert c.post(url1 + '/summary', headers=dh1).status_code == 200
    assert c.post(url2 + '/summary', headers=dh2).status_code == 429
    assert c.post(url1 + '/summary', headers=dh1).status_code == 200  # already written
    assert len(seen) == 1
