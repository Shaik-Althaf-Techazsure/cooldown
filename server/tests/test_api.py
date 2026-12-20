"""The API end to end, on a throwaway SQLite database: python -m pytest server/tests"""
import itertools
import os
import sys
import tempfile

DBFILE = os.path.join(tempfile.mkdtemp(), 'test.db')
os.environ['DATABASE_URL'] = 'sqlite:///' + DBFILE
os.environ['DOCTOR_SIGNUP_CODE'] = 'clinic-code-1'
os.environ['JWT_SECRET'] = 'test-secret-' + 'x' * 40
os.environ['RISK_MODEL'] = os.path.join(tempfile.mkdtemp(), 'none.json')  # rules only, whatever is trained
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402

c = TestClient(app)
c.__enter__()  # runs the start-up: makes the tables

WEEK = {'periodStart': '2026-12-12', 'periodEnd': '2026-12-18', 'kind': 'weekly', 'appVersion': '1.4.0', 'device': 'Pixel 9a',
        'metrics': {'summary': {'days': 7, 'watchedMinPerDay': 330, 'blinkRate': 6.5, 'blinkBase': 16, 'fullBlinkPct': 52,
                                'nearPct': 44, 'distanceCm': 27, 'neckDeg': 38, 'neckPeakDeg': 55, 'breaksPerHour': 0.3,
                                'lateNightMinPerDay': 45, 'strainFatigue': 60},
                    'days': [{'date': '2026-12-18', 'watchedMin': 310}]},
        'selfReport': {'eyeStrain': 7, 'neckPain': 5, 'symptoms': ['dry_eyes', 'headache', 'neck_stiffness', 'made_up']}}


_n = itertools.count()


def account(email=None, nick='Arjun'):
    """Signs an app user up on the website: their sign-in header there."""
    r = c.post('/api/v1/accounts', json={'email': email or f'user{next(_n)}@example.com', 'password': 'a-long-password',
                                         'consent': True, 'consentVersion': '2026-12-20', 'nickname': nick, 'ageBand': '18-24'})
    assert r.status_code == 201, r.text
    return {'Authorization': 'Bearer ' + r.json()['token']}


def connect(web):
    """Makes a code on the website and types it in the app: what the phone gets back."""
    code = c.post('/api/v1/accounts/connect-code', headers=web).json()['code']
    r = c.post('/api/v1/accounts/connect', json={'code': code, 'phone': 'Pixel 9a'})
    assert r.status_code == 200, r.text
    return r.json()


def enrol(nick='Arjun'):
    return connect(account(nick=nick))


def doctor(email='dr.rao@example.com'):
    r = c.post('/api/v1/auth/register', json={'email': email, 'password': 'a-long-password', 'name': 'Dr Rao',
                                              'clinic': 'City Eye Care', 'specialty': 'Optometry', 'signupCode': 'clinic-code-1'})
    assert r.status_code == 201, r.text
    return {'Authorization': 'Bearer ' + r.json()['token']}


def test_consent_is_required():
    new = {'email': 'no@example.com', 'password': 'a-long-password', 'consentVersion': 'x'}
    assert c.post('/api/v1/accounts', json={**new, 'consent': False}).status_code == 422
    assert c.post('/api/v1/accounts', json=new).status_code == 422
    assert c.post('/api/v1/accounts/login', json={'email': 'no@example.com', 'password': 'a-long-password'}).status_code == 401


def test_report_is_screened_and_shared():
    p = enrol()
    assert p['token'].startswith('pt_') and len(p['shareCode']) == 9
    ph = {'Authorization': 'Bearer ' + p['token']}
    r = c.post('/api/v1/reports', json=WEEK, headers=ph)
    assert r.status_code == 201, r.text
    out = r.json()
    assert out['risk']['eye']['level'] == 'high' and out['risk']['neck']['score'] > 35
    codes = {f['code'] for f in out['findings']}
    assert {'low_blink_rate', 'incomplete_blinks', 'near_screen', 'neck_flexion', 'late_night', 'long_screen_time'} <= codes
    assert 'possible_digital_eye_strain' in codes
    assert all(f['source'] and f['suggestion'] for f in out['findings'])
    assert any(a['code'] == 'severe_symptoms' for a in out['alerts'])
    assert out['sharedWith'] == 0

    dh = doctor()
    assert c.post('/api/v1/doctor/patients', json={'shareCode': 'WRONG123'}, headers=dh).status_code == 404
    lr = c.post('/api/v1/doctor/patients', json={'shareCode': p['shareCode'].lower()}, headers=dh)
    assert lr.status_code == 201 and lr.json()['nickname'] == 'Arjun' and lr.json()['openAlerts'] >= 1
    rows = c.get('/api/v1/doctor/patients', headers=dh).json()
    assert len(rows) == 1 and rows[0]['risk']['eye']['level'] == 'high'
    d = c.get(f"/api/v1/doctor/patients/{p['patientId']}", headers=dh).json()
    assert d['latest']['selfReport']['symptoms'] == ['dry_eyes', 'headache', 'neck_stiffness']  # unknown dropped
    assert c.patch(f"/api/v1/doctor/patients/{p['patientId']}", json={'status': 'follow_up', 'priority': 'high',
                   'tags': ['dry eye?'], 'nextFollowUp': '2026-12-26'}, headers=dh).json()['status'] == 'follow_up'
    n = c.post(f"/api/v1/doctor/patients/{p['patientId']}/notes", json={'body': 'Advised 20-20-20.', 'kind': 'advice'}, headers=dh)
    assert n.status_code == 201
    al = c.get('/api/v1/doctor/alerts', headers=dh).json()
    assert al and al[0]['severity'] in ('urgent', 'high')
    assert c.post(f"/api/v1/doctor/alerts/{al[0]['id']}/ack", headers=dh).status_code == 200
    an = c.get('/api/v1/doctor/analytics', headers=dh).json()
    assert an['patients'] == 1 and an['byStatus']['follow_up'] == 1 and an['riskLevels']['eye']['high'] == 1

    # The patient sees who they share with, and can stop.
    me = c.get('/api/v1/patients/me', headers=ph).json()
    assert me['doctors'][0]['name'] == 'Dr Rao' and me['reports'] == 1
    assert c.delete(f"/api/v1/patients/me/doctors/{me['doctors'][0]['linkId']}", headers=ph).status_code == 204
    assert c.get(f"/api/v1/doctor/patients/{p['patientId']}", headers=dh).status_code == 404
    assert c.get('/api/v1/doctor/patients', headers=dh).json() == []


def test_doctors_see_only_their_patients():
    a, b = enrol('A'), enrol('B')
    d1, d2 = doctor('one@example.com'), doctor('two@example.com')
    c.post('/api/v1/doctor/patients', json={'shareCode': a['shareCode']}, headers=d1)
    assert c.get(f"/api/v1/doctor/patients/{a['patientId']}", headers=d2).status_code == 404
    assert c.get(f"/api/v1/doctor/patients/{a['patientId']}/reports", headers=d2).status_code == 404
    assert c.get('/api/v1/doctor/patients', headers=d2).json() == []
    # A patient's token is not a doctor's.
    assert c.get('/api/v1/doctor/patients', headers={'Authorization': 'Bearer ' + b['token']}).status_code == 401
    assert c.get('/api/v1/patients/me', headers=d1).status_code == 401


def test_signup_code_and_login():
    bad = c.post('/api/v1/auth/register', json={'email': 'x@example.com', 'password': 'a-long-password', 'name': 'Dr X',
                                               'signupCode': 'guess'})
    assert bad.status_code == 403
    doctor('login@example.com')
    assert c.post('/api/v1/auth/login', json={'email': 'login@example.com', 'password': 'wrong-password'}).status_code == 401
    ok = c.post('/api/v1/auth/login', json={'email': 'LOGIN@example.com', 'password': 'a-long-password'})
    assert ok.status_code == 200 and c.get('/api/v1/auth/me', headers={'Authorization': 'Bearer ' + ok.json()['token']}).status_code == 200


def test_red_flags_and_worsening():
    p = enrol()
    ph = {'Authorization': 'Bearer ' + p['token']}
    calm = {**WEEK, 'metrics': {'summary': {'watchedMinPerDay': 60, 'blinkRate': 15, 'neckDeg': 10}}, 'selfReport': {}}
    r1 = c.post('/api/v1/reports', json=calm, headers=ph).json()
    assert r1['risk']['eye']['level'] == 'low' and not r1['alerts']
    r2 = c.post('/api/v1/reports', json={**WEEK, 'selfReport': {'symptoms': ['double_vision']}}, headers=ph).json()
    codes = {a['code'] for a in r2['alerts']}
    assert 'red_flag_double_vision' in codes and 'eye_worse' in codes


def test_bad_input_is_refused():
    p = enrol()
    ph = {'Authorization': 'Bearer ' + p['token']}
    assert c.post('/api/v1/reports', json={**WEEK, 'periodEnd': '2026-12-01'}, headers=ph).status_code == 422
    assert c.post('/api/v1/reports', json={**WEEK, 'metrics': {'summary': {'blinkRate': -3}}}, headers=ph).status_code == 422
    assert c.post('/api/v1/reports', json=WEEK).status_code == 401
    big = {**WEEK, 'selfReport': {'note': 'x' * 300_000}}
    assert c.post('/api/v1/reports', json=big, headers=ph).status_code == 413


def test_share_code_rotation_and_delete_everything():
    p = enrol()
    ph = {'Authorization': 'Bearer ' + p['token']}
    c.post('/api/v1/reports', json=WEEK, headers=ph)
    dh = doctor('rot@example.com')
    c.post('/api/v1/doctor/patients', json={'shareCode': p['shareCode']}, headers=dh)
    new = c.post('/api/v1/patients/me/share-code', headers=ph).json()['shareCode']
    assert new != p['shareCode']
    assert c.post('/api/v1/doctor/patients', json={'shareCode': p['shareCode']}, headers=doctor('late@example.com')).status_code == 404
    assert c.delete('/api/v1/patients/me', headers=ph).status_code == 204
    assert c.get('/api/v1/patients/me', headers=ph).status_code == 401
    assert c.get('/api/v1/doctor/patients', headers=dh).json() == []
    assert c.get('/api/v1/doctor/alerts', headers=dh).json() == []


def test_health():
    h = c.get('/api/v1/health').json()
    assert h['ok'] and h['screening']['rules'] == 'rules-v1'
