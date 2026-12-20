"""App users' accounts: sign up on the website, connect the phone with a code, see the same data from both."""
from datetime import timedelta

from sqlalchemy import select

from test_api import WEEK, account, c, connect, doctor

from app import db, main
from app.db import Account, Patient


def me(h):
    return c.get('/api/v1/patients/me', headers=h)


def phone(out):
    return {'Authorization': 'Bearer ' + out['token']}


def test_check_up_from_the_phone_reaches_the_account_and_the_doctor():
    web = account('flow@example.com')
    assert me(web).json()['phone'] == '' and me(web).json()['reports'] == 0
    out = connect(web)
    assert out['email'] == 'flow@example.com' and out['nickname'] == 'Arjun'
    sent = c.post('/api/v1/reports', json=WEEK, headers=phone(out)).json()
    seen = me(web).json()
    assert seen['phone'] == 'Pixel 9a' and seen['reports'] == 1 and seen['shareCode'] == out['shareCode']
    assert c.get('/api/v1/patients/me/reports', headers=web).json()[0]['risk'] == sent['risk']
    dh = doctor('flow-dr@example.com')
    row = c.post('/api/v1/doctor/patients', json={'shareCode': seen['shareCode']}, headers=dh).json()
    assert row['nickname'] == 'Arjun' and row['risk'] == sent['risk']
    assert 'flow@example.com' not in c.get(f"/api/v1/doctor/patients/{row['patientId']}", headers=dh).text  # not shown to doctors


def test_connect_code_works_once_and_runs_out():
    web = account()
    code = c.post('/api/v1/accounts/connect-code', headers=web).json()['code']
    typed = {'code': f' {code.lower()} '}
    assert c.post('/api/v1/accounts/connect', json=typed).status_code == 200
    assert c.post('/api/v1/accounts/connect', json=typed).status_code == 404
    old = c.post('/api/v1/accounts/connect-code', headers=web).json()['code']
    new = c.post('/api/v1/accounts/connect-code', headers=web).json()['code']
    assert c.post('/api/v1/accounts/connect', json={'code': old}).status_code == 404  # replaced
    with db.Session() as s:
        a = s.scalar(select(Account).where(Account.connect_hash.is_not(None)).order_by(Account.created_at.desc()))
        assert new.replace('-', '') not in (a.connect_hash or '')  # only a hash is kept
        a.connect_until = db.now() - timedelta(seconds=1)
        s.commit()
    assert c.post('/api/v1/accounts/connect', json={'code': new}).status_code == 404
    for bad in ('', '--------', 'WRONG123'):
        assert c.post('/api/v1/accounts/connect', json={'code': bad}).status_code == 404


def test_a_new_phone_replaces_the_old_one_and_either_side_can_disconnect():
    web = account()
    first, second = connect(web), connect(web)
    assert me(phone(first)).status_code == 401 and me(phone(second)).status_code == 200
    c.post('/api/v1/reports', json=WEEK, headers=phone(second))
    assert c.delete('/api/v1/patients/me/phone', headers=web).status_code == 204
    assert me(phone(second)).status_code == 401
    assert me(web).json()['phone'] == '' and me(web).json()['reports'] == 1  # the data stays
    third = connect(web)
    assert c.delete('/api/v1/patients/me/phone', headers=phone(third)).status_code == 204
    assert me(phone(third)).status_code == 401 and me(web).status_code == 200


def test_each_sign_in_opens_only_its_own_side():
    web, out, dh = account(), None, doctor('sides@example.com')
    out = connect(web)
    for h in (web, phone(out)):
        assert c.get('/api/v1/doctor/patients', headers=h).status_code == 401
        assert c.get('/api/v1/auth/me', headers=h).status_code == 401
    assert me(dh).status_code == 401
    assert c.post('/api/v1/accounts/connect-code', headers=dh).status_code == 401
    assert c.post('/api/v1/accounts/connect-code', headers=phone(out)).status_code == 401  # only the website makes codes
    other = account()
    assert c.get('/api/v1/patients/me/reports', headers=other).json() == []


def test_same_email_twice_and_wrong_passwords():
    account('Twice@example.com')
    again = {'email': 'twice@example.com', 'password': 'another-password', 'consent': True, 'consentVersion': 'x'}
    with db.Session() as s:
        before = len(s.scalars(select(Patient)).all())
    assert c.post('/api/v1/accounts', json=again).status_code == 409
    with db.Session() as s:
        assert len(s.scalars(select(Patient)).all()) == before  # nothing left behind
    login = lambda pw, path='/accounts/login': c.post('/api/v1' + path, json={'email': 'TWICE@example.com', 'password': pw}).status_code
    assert login('a-long-password') == 200
    assert [login('wrong') for _ in range(9)] == [401] * 8 + [429]
    assert login('a-long-password') == 429  # paused, even with the right one
    assert login('wrong', '/auth/login') == 401  # the doctors' sign-in is counted apart
    main._sign_ins._tries.clear()
    assert login('a-long-password') == 200


def test_deleting_the_account_deletes_everything():
    web = account('gone@example.com')
    out = connect(web)
    c.post('/api/v1/reports', json=WEEK, headers=phone(out))
    assert c.delete('/api/v1/patients/me', headers=web).status_code == 204
    assert me(web).status_code == 401 and me(phone(out)).status_code == 401
    assert c.post('/api/v1/accounts/login', json={'email': 'gone@example.com', 'password': 'a-long-password'}).status_code == 401
    with db.Session() as s:
        assert not s.get(Patient, out['patientId']) and not s.scalar(select(Account).where(Account.email == 'gone@example.com'))
    account('gone@example.com')  # the email is free again
