"""Cooldown Care: the server that keeps shared health reports and serves the doctors' dashboard.

App users make an account on the website and connect their phone to it with a one-time code. The phone then saves
check-ups to the account. They choose which doctors see them, and can stop sharing or delete everything at any time.
Doctors sign in, link a patient with the share code the patient gives them, and review reports, findings and alerts.
API under /api/v1; the dashboard at /.
"""
import json
import os
from collections import Counter
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session as Db

from . import coach, config, db, risk, security, summary
from .db import Account, Alert, CareLink, Doctor, Note, Patient, Report

@asynccontextmanager
async def _lifespan(_app):
    db.init()
    yield


app = FastAPI(title='Cooldown Care', version='1.0.0', lifespan=_lifespan,
              description='Shared health reports from the Cooldown app, for the doctors patients choose.')
app.add_middleware(CORSMiddleware, allow_origins=config.CORS_ORIGINS, allow_methods=['*'],
                   allow_headers=['Authorization', 'Content-Type'], allow_credentials=False)
API = '/api/v1'


@app.middleware('http')
async def _limit_body(request: Request, call_next):
    if int(request.headers.get('content-length') or 0) > config.MAX_REPORT_BYTES:
        return JSONResponse({'detail': 'Too large.'}, status_code=413)
    return await call_next(request)


DbDep = Annotated[Db, Depends(db.session)]


def _bearer(authorization: str | None) -> str:
    if not authorization or not authorization.lower().startswith('bearer '):
        raise HTTPException(401, 'Sign in first.')
    return authorization[7:].strip()


def current_account(s: DbDep, authorization: Annotated[str | None, Header()] = None) -> Account:
    aid = security.read_web_token('patient', _bearer(authorization))
    a = s.get(Account, aid) if aid else None
    if not a:
        raise HTTPException(401, 'Your sign-in has expired. Sign in again.')
    return a


def current_patient(s: DbDep, authorization: Annotated[str | None, Header()] = None) -> Patient:
    """The same person from either side: their connected phone, or their account on the website."""
    if not _bearer(authorization).startswith('pt_'):
        return current_account(s, authorization).patient
    p = s.scalar(select(Patient).where(Patient.token_hash == security.token_hash(_bearer(authorization))))
    if not p:
        raise HTTPException(401, 'This phone is no longer connected to an account.')
    return p


def current_doctor(s: DbDep, authorization: Annotated[str | None, Header()] = None) -> Doctor:
    did = security.read_web_token('doctor', _bearer(authorization))
    d = s.get(Doctor, did) if did else None
    if not d:
        raise HTTPException(401, 'Your sign-in has expired. Sign in again.')
    return d


PatientDep = Annotated[Patient, Depends(current_patient)]
AccountDep = Annotated[Account, Depends(current_account)]
DoctorDep = Annotated[Doctor, Depends(current_doctor)]


def iso(x):
    if not x:
        return None
    if isinstance(x, datetime) and x.tzinfo is None:
        x = x.replace(tzinfo=timezone.utc)  # SQLite keeps no time zone; every time stored is UTC
    return x.isoformat()


def fmt_code(c):
    return f'{c[:4]}-{c[4:]}'


# ---------------------------------------------------------------- health

@app.get(API + '/health')
def health(s: DbDep):
    s.execute(select(1))
    return {'ok': True, 'version': app.version, 'screening': risk.model_info()}


# ---------------------------------------------------------------- app users: the account and the phone

_sign_ins = security.Throttle()


def _check_sign_in(role, who, email, password):
    """who: the Account or Doctor with this email, or None. Too many wrong passwords pause that email for a while."""
    name = f'{role}:{email.lower()}'
    if _sign_ins.blocked(name):
        raise HTTPException(429, 'Too many wrong passwords. Wait 10 minutes and try again.')
    if not who or not security.check_password(password, who.password_hash):
        _sign_ins.wrong(name)
        raise HTTPException(401, 'Email or password is not right.')
    _sign_ins.right(name)


class NewAccount(BaseModel):
    email: EmailStr
    password: str = Field(min_length=10, max_length=128)
    consent: Literal[True]
    consentVersion: str = Field(max_length=20)
    nickname: str = Field('', max_length=60)
    ageBand: Literal['', 'under-13', '13-17', '18-24', '25-34', '35-44', '45-59', '60+'] = ''
    sex: Literal['', 'female', 'male', 'other'] = ''


def _new_code(s: Db) -> str:
    for _ in range(20):
        c = security.new_share_code()
        if not s.scalar(select(Patient.id).where(Patient.share_code == c)):
            return c
    raise HTTPException(500, 'Could not make a share code.')


def _no_phone():
    """A token hash that no phone has."""
    return security.token_hash(security.new_patient_token())


def _signed_in(a: Account):
    return {'token': security.web_token('patient', a.id), 'account': {'email': a.email, 'name': a.patient.nickname}}


@app.post(API + '/accounts', status_code=201)
def new_account(body: NewAccount, s: DbDep):
    """An app user signs up on the website and agrees to their check-ups being kept here."""
    p = Patient(token_hash=_no_phone(), share_code=_new_code(s), nickname=body.nickname.strip(), age_band=body.ageBand,
                sex=body.sex, consent_version=body.consentVersion)
    s.add(p)
    s.flush()
    a = Account(email=body.email.lower(), password_hash=security.hash_password(body.password), patient_id=p.id)
    s.add(a)
    try:
        s.commit()
    except IntegrityError:
        raise HTTPException(409, 'An account with this email already exists. Sign in instead.')
    return _signed_in(a)


class Login(BaseModel):
    email: EmailStr
    password: str = Field(max_length=128)


@app.post(API + '/accounts/login')
def account_login(body: Login, s: DbDep):
    a = s.scalar(select(Account).where(Account.email == body.email.lower()))
    _check_sign_in('patient', a, body.email, body.password)
    return _signed_in(a)


CONNECT_MINUTES = 15


@app.post(API + '/accounts/connect-code')
def connect_code(a: AccountDep, s: DbDep):
    """A one-time code to type in the app. A new one replaces the last."""
    code = security.new_share_code()
    a.connect_hash = security.token_hash(code)
    a.connect_until = db.now() + timedelta(minutes=CONNECT_MINUTES)
    s.commit()
    return {'code': fmt_code(code), 'minutes': CONNECT_MINUTES}


class Connect(BaseModel):
    code: str = Field(max_length=20)
    phone: str = Field('', max_length=80)


@app.post(API + '/accounts/connect')
def connect(body: Connect, s: DbDep):
    """The app sends the code and gets this phone's secret token (shown once). A phone connected before stops working."""
    a = s.scalar(select(Account).where(Account.connect_hash == security.token_hash(security.clean_code(body.code))))
    until = a and a.connect_until
    if until and until.tzinfo is None:
        until = until.replace(tzinfo=timezone.utc)  # SQLite
    if not until or until < db.now():
        raise HTTPException(404, 'This code is not right, or it has run out. Make a new one on the website.')
    token = security.new_patient_token()
    a.patient.token_hash = security.token_hash(token)
    a.connect_hash = a.connect_until = None
    a.phone, a.phone_at = body.phone.strip() or 'Phone', db.now()
    s.commit()
    return {'token': token, **_patient_view(s, a.patient)}


@app.delete(API + '/patients/me/phone', status_code=204)
def disconnect(p: PatientDep, s: DbDep):
    """From the app or the website: the phone can send nothing more. What was saved stays in the account."""
    p.token_hash = _no_phone()
    for a in s.scalars(select(Account).where(Account.patient_id == p.id)):
        a.phone, a.phone_at = '', None
    s.commit()


def _patient_view(s: Db, p: Patient):
    links = s.scalars(select(CareLink).where(CareLink.patient_id == p.id)).all()
    a = s.scalar(select(Account).where(Account.patient_id == p.id))
    return {'patientId': p.id, 'email': a.email if a else '', 'phone': a.phone if a else '', 'phoneAt': iso(a.phone_at) if a else None, 'nickname': p.nickname, 'ageBand': p.age_band, 'sex': p.sex,
            'shareCode': fmt_code(p.share_code), 'consentVersion': p.consent_version, 'consentAt': iso(p.consent_at),
            'lastReportAt': iso(p.last_report_at),
            'reports': s.scalar(select(func.count()).select_from(Report).where(Report.patient_id == p.id)),
            'doctors': [{'linkId': l.id, 'name': l.doctor.name, 'clinic': l.doctor.clinic,
                         'specialty': l.doctor.specialty, 'since': iso(l.created_at)} for l in links]}


@app.get(API + '/patients/me')
def me(p: PatientDep, s: DbDep):
    return _patient_view(s, p)


class PatientEdit(BaseModel):
    nickname: str | None = Field(None, max_length=60)
    ageBand: Literal['', 'under-13', '13-17', '18-24', '25-34', '35-44', '45-59', '60+'] | None = None
    sex: Literal['', 'female', 'male', 'other'] | None = None


@app.patch(API + '/patients/me')
def edit_me(body: PatientEdit, p: PatientDep, s: DbDep):
    if body.nickname is not None:
        p.nickname = body.nickname.strip()
    if body.ageBand is not None:
        p.age_band = body.ageBand
    if body.sex is not None:
        p.sex = body.sex
    s.commit()
    return _patient_view(s, p)


@app.post(API + '/patients/me/share-code')
def new_code(p: PatientDep, s: DbDep):
    """A new share code. Doctors already linked stay linked; the old code stops working."""
    p.share_code = _new_code(s)
    s.commit()
    return {'shareCode': fmt_code(p.share_code)}


@app.delete(API + '/patients/me/doctors/{link_id}', status_code=204)
def revoke(link_id: str, p: PatientDep, s: DbDep):
    l = s.get(CareLink, link_id)
    if not l or l.patient_id != p.id:
        raise HTTPException(404, 'No such doctor.')
    s.delete(l)
    s.commit()


@app.delete(API + '/patients/me', status_code=204)
def delete_me(p: PatientDep, s: DbDep):
    """Deletes the account and everything in it: reports, alerts, doctors' notes, links."""
    for model in (Alert, Note, Account):
        for row in s.scalars(select(model).where(model.patient_id == p.id)):
            s.delete(row)
    s.delete(p)
    s.commit()


class Summary(BaseModel):
    """The week's measurements. All optional: a phone sends what it measured."""
    model_config = ConfigDict(extra='allow')
    days: int | None = Field(None, ge=0, le=366)
    watchedMinPerDay: float | None = Field(None, ge=0, le=1440)
    blinkRate: float | None = Field(None, ge=0, le=120)
    blinkBase: float | None = Field(None, ge=1, le=60)
    fullBlinkPct: float | None = Field(None, ge=0, le=100)
    nearPct: float | None = Field(None, ge=0, le=100)
    distanceCm: float | None = Field(None, ge=0, le=200)
    neckDeg: float | None = Field(None, ge=0, le=90)
    neckPeakDeg: float | None = Field(None, ge=0, le=90)
    breaksPerHour: float | None = Field(None, ge=0, le=60)
    lateNightMinPerDay: float | None = Field(None, ge=0, le=1440)
    strainEye: float | None = Field(None, ge=0, le=100)
    strainNeck: float | None = Field(None, ge=0, le=100)
    strainFatigue: float | None = Field(None, ge=0, le=100)


class Metrics(BaseModel):
    model_config = ConfigDict(extra='allow')
    summary: Summary = Summary()
    days: list[dict] = Field(default_factory=list, max_length=60)
    checks: dict = Field(default_factory=dict)


class SelfReport(BaseModel):
    eyeStrain: float | None = Field(None, ge=0, le=10)
    neckPain: float | None = Field(None, ge=0, le=10)
    symptoms: list[str] = Field(default_factory=list, max_length=20)
    note: str = Field('', max_length=500)

    @field_validator('symptoms')
    @classmethod
    def known(cls, v):
        return [x for x in dict.fromkeys(v) if x in risk.SYMPTOMS]


class ReportIn(BaseModel):
    periodStart: date
    periodEnd: date
    kind: Literal['daily', 'weekly', 'checkup'] = 'weekly'
    appVersion: str = Field('', max_length=20)
    device: str = Field('', max_length=80)
    metrics: Metrics = Metrics()
    selfReport: SelfReport = SelfReport()


def _report_view(r: Report, full=True):
    o = {'id': r.id, 'createdAt': iso(r.created_at), 'periodStart': iso(r.period_start), 'periodEnd': iso(r.period_end),
         'kind': r.kind, 'risk': r.risk, 'model': r.model, 'summary': (r.metrics or {}).get('summary', {}),
         'selfReport': r.self_report, 'findings': r.findings}
    if full:
        o.update(metrics=r.metrics, appVersion=r.app_version, device=r.device)
    return o


@app.post(API + '/reports', status_code=201)
def upload(body: ReportIn, p: PatientDep, s: DbDep):
    if body.periodEnd < body.periodStart or (body.periodEnd - body.periodStart).days > 62:
        raise HTTPException(422, 'The period is not valid.')
    prev = s.scalar(select(Report).where(Report.patient_id == p.id).order_by(Report.created_at.desc()).limit(1))
    metrics = body.metrics.model_dump(exclude_none=True)
    self_report = body.selfReport.model_dump(exclude_none=True)
    rk, findings, alerts, model = risk.screen(metrics, self_report, prev.risk if prev else None)
    r = Report(patient_id=p.id, period_start=body.periodStart, period_end=body.periodEnd, kind=body.kind,
               app_version=body.appVersion, device=body.device, metrics=metrics, self_report=self_report, risk=rk,
               findings=findings, model=model)
    s.add(r)
    s.flush()
    for a in alerts:
        s.add(Alert(patient_id=p.id, report_id=r.id, **a))
    p.last_report_at = r.created_at
    s.commit()
    return {'reportId': r.id, 'risk': rk, 'findings': findings, 'alerts': alerts, 'model': model,
            'sharedWith': s.scalar(select(func.count()).select_from(CareLink).where(CareLink.patient_id == p.id))}


@app.get(API + '/patients/me/reports')
def my_reports(p: PatientDep, s: DbDep, limit: int = 20):
    rs = s.scalars(select(Report).where(Report.patient_id == p.id).order_by(Report.created_at.desc()).limit(min(limit, 100)))
    return [_report_view(r, full=False) for r in rs]


# ---------------------------------------------------------------- posture coach

@app.get(API + '/coach')
def coach_info(_p: PatientDep):
    """Whether this server can write coach plans, and with which AI models."""
    return {'enabled': summary.enabled(), 'models': coach.models() if summary.enabled() else []}


@app.post(API + '/coach/plan')
def coach_plan(body: coach.CoachIn, p: PatientDep, s: DbDep):
    """A week of exercise and food ideas from an AI service, for a connected phone. Nothing is kept here."""
    if not summary.enabled():
        raise HTTPException(503, 'AI plans are not set up on this server.')
    pid = p.id
    s.close()  # do not hold a database connection while the service thinks
    try:
        return coach.plan(pid, body.facts, body.model)
    except summary.SummaryError as e:
        raise HTTPException(e.status, e.message)


# ---------------------------------------------------------------- doctors: account

class Register(BaseModel):
    email: EmailStr
    password: str = Field(min_length=10, max_length=128)
    name: str = Field(min_length=2, max_length=100)
    clinic: str = Field('', max_length=120)
    specialty: str = Field('', max_length=80)
    signupCode: str


def _doctor_view(d: Doctor):
    return {'id': d.id, 'email': d.email, 'name': d.name, 'clinic': d.clinic, 'specialty': d.specialty}


@app.post(API + '/auth/register', status_code=201)
def register(body: Register, s: DbDep):
    if not config.DOCTOR_SIGNUP_CODE or body.signupCode != config.DOCTOR_SIGNUP_CODE:
        raise HTTPException(403, 'That sign-up code is not right. Ask the clinic administrator for it.')
    d = Doctor(email=body.email.lower(), password_hash=security.hash_password(body.password), name=body.name.strip(),
               clinic=body.clinic.strip(), specialty=body.specialty.strip())
    s.add(d)
    try:
        s.commit()
    except IntegrityError:
        raise HTTPException(409, 'An account with this email already exists.')
    return {'token': security.web_token('doctor', d.id), 'doctor': _doctor_view(d)}


@app.post(API + '/auth/login')
def login(body: Login, s: DbDep):
    d = s.scalar(select(Doctor).where(Doctor.email == body.email.lower()))
    _check_sign_in('doctor', d, body.email, body.password)
    return {'token': security.web_token('doctor', d.id), 'doctor': _doctor_view(d)}


@app.get(API + '/auth/me')
def whoami(d: DoctorDep):
    return _doctor_view(d)


# ---------------------------------------------------------------- doctors: patients (the CRM)

STATUSES = ('new', 'reviewing', 'follow_up', 'stable', 'closed')


def _link(s: Db, d: Doctor, patient_id: str) -> CareLink:
    l = s.scalar(select(CareLink).where(CareLink.doctor_id == d.id, CareLink.patient_id == patient_id))
    if not l:
        raise HTTPException(404, 'No such patient, or they have stopped sharing with you.')
    return l


def _latest(s: Db, pid: str):
    return s.scalar(select(Report).where(Report.patient_id == pid).order_by(Report.created_at.desc()).limit(1))


def _open_alerts(s: Db, pid: str):
    return s.scalar(select(func.count()).select_from(Alert).where(Alert.patient_id == pid, Alert.acknowledged_at.is_(None)))


def _row(s: Db, l: CareLink):
    p, r = l.patient, _latest(s, l.patient_id)
    return {'patientId': p.id, 'nickname': p.nickname or f'Patient {p.share_code[:4]}', 'ageBand': p.age_band, 'sex': p.sex,
            'demo': p.demo, 'status': l.status, 'priority': l.priority, 'tags': l.tags or [],
            'nextFollowUp': iso(l.next_follow_up), 'linkedAt': iso(l.created_at), 'lastReportAt': iso(p.last_report_at),
            'risk': r.risk if r else None, 'summary': (r.metrics or {}).get('summary', {}) if r else None,
            'topFindings': [f['title'] for f in (r.findings if r else [])][:3], 'openAlerts': _open_alerts(s, p.id)}


class LinkIn(BaseModel):
    shareCode: str = Field(max_length=20)


@app.post(API + '/doctor/patients', status_code=201)
def link_patient(body: LinkIn, d: DoctorDep, s: DbDep):
    p = s.scalar(select(Patient).where(Patient.share_code == security.clean_code(body.shareCode)))
    if not p:
        raise HTTPException(404, 'No patient has this share code. Ask them to open Cooldown and read it again.')
    l = s.scalar(select(CareLink).where(CareLink.doctor_id == d.id, CareLink.patient_id == p.id))
    if not l:
        l = CareLink(doctor_id=d.id, patient_id=p.id)
        s.add(l)
        s.commit()
    return _row(s, l)


@app.get(API + '/doctor/patients')
def list_patients(d: DoctorDep, s: DbDep, status: str | None = None, q: str | None = None):
    links = s.scalars(select(CareLink).where(CareLink.doctor_id == d.id)).all()
    rows = [_row(s, l) for l in links if not status or l.status == status]
    if q:
        ql = q.lower()
        rows = [r for r in rows if ql in r['nickname'].lower() or any(ql in t.lower() for t in r['tags'])]
    pr = {'high': 0, 'normal': 1, 'low': 2}
    rows.sort(key=lambda r: (-r['openAlerts'], pr.get(r['priority'], 1),
                             -max((v or {}).get('score', 0) for v in (r['risk'] or {'x': {}}).values())))
    return rows


@app.get(API + '/doctor/patients/{pid}')
def patient_detail(pid: str, d: DoctorDep, s: DbDep):
    l = _link(s, d, pid)
    r = _latest(s, pid)
    return {**_row(s, l), 'latest': _report_view(r) if r else None,
            'canSummarise': bool(r and l.patient.demo and summary.enabled()),
            'reports': s.scalar(select(func.count()).select_from(Report).where(Report.patient_id == pid))}


@app.post(API + '/doctor/patients/{pid}/summary')
def ai_summary(pid: str, d: DoctorDep, s: DbDep):
    """The latest report put into sentences by an outside AI service. Demo patients only: real patients have agreed to
    share with their doctor, not with that service."""
    p = _link(s, d, pid).patient
    if not summary.enabled():
        raise HTTPException(503, 'AI summaries are not set up on this server.')
    if not p.demo:
        raise HTTPException(403, 'AI summaries are for demo patients only: this patient has not agreed to share with an AI service.')
    rs = s.scalars(select(Report).where(Report.patient_id == pid).order_by(Report.created_at.desc()).limit(2)).all()
    if not rs:
        raise HTTPException(404, 'This patient has no reports yet.')
    sent = summary.facts(p.age_band, p.sex, *rs)
    s.close()  # do not hold a database connection while the service thinks
    try:
        return summary.summarise(rs[0].id, sent)
    except summary.SummaryError as e:
        raise HTTPException(e.status, e.message)


class LinkEdit(BaseModel):
    status: Literal['new', 'reviewing', 'follow_up', 'stable', 'closed'] | None = None
    priority: Literal['low', 'normal', 'high'] | None = None
    tags: list[Annotated[str, Field(max_length=30)]] | None = Field(None, max_length=12)
    nextFollowUp: date | None = None
    clearFollowUp: bool = False


@app.patch(API + '/doctor/patients/{pid}')
def edit_patient(pid: str, body: LinkEdit, d: DoctorDep, s: DbDep):
    l = _link(s, d, pid)
    if body.status:
        l.status = body.status
    if body.priority:
        l.priority = body.priority
    if body.tags is not None:
        l.tags = [t.strip() for t in body.tags if t.strip()]
    if body.nextFollowUp:
        l.next_follow_up = body.nextFollowUp
    if body.clearFollowUp:
        l.next_follow_up = None
    s.commit()
    return _row(s, l)


@app.delete(API + '/doctor/patients/{pid}', status_code=204)
def unlink(pid: str, d: DoctorDep, s: DbDep):
    s.delete(_link(s, d, pid))
    s.commit()


@app.get(API + '/doctor/patients/{pid}/reports')
def patient_reports(pid: str, d: DoctorDep, s: DbDep, limit: int = 60):
    _link(s, d, pid)
    rs = s.scalars(select(Report).where(Report.patient_id == pid).order_by(Report.created_at.desc()).limit(min(limit, 200)))
    return [_report_view(r) for r in rs]


class NoteIn(BaseModel):
    body: str = Field(min_length=1, max_length=4000)
    kind: Literal['note', 'call', 'advice', 'referral'] = 'note'


@app.get(API + '/doctor/patients/{pid}/notes')
def notes(pid: str, d: DoctorDep, s: DbDep):
    _link(s, d, pid)
    ns = s.scalars(select(Note).where(Note.patient_id == pid, Note.doctor_id == d.id).order_by(Note.created_at.desc()))
    return [{'id': n.id, 'createdAt': iso(n.created_at), 'kind': n.kind, 'body': n.body} for n in ns]


@app.post(API + '/doctor/patients/{pid}/notes', status_code=201)
def add_note(pid: str, body: NoteIn, d: DoctorDep, s: DbDep):
    _link(s, d, pid)
    n = Note(patient_id=pid, doctor_id=d.id, body=body.body.strip(), kind=body.kind)
    s.add(n)
    s.commit()
    return {'id': n.id, 'createdAt': iso(n.created_at), 'kind': n.kind, 'body': n.body}


@app.get(API + '/doctor/alerts')
def alerts(d: DoctorDep, s: DbDep, open: bool = True, patientId: str | None = None, limit: int = 200):
    pids = [l.patient_id for l in s.scalars(select(CareLink).where(CareLink.doctor_id == d.id))]
    if patientId:
        pids = [x for x in pids if x == patientId]
    if not pids:
        return []
    qy = select(Alert, Patient).join(Patient, Patient.id == Alert.patient_id).where(Alert.patient_id.in_(pids))
    if open:
        qy = qy.where(Alert.acknowledged_at.is_(None))
    rank = {'urgent': 0, 'high': 1, 'warn': 2, 'info': 3}
    rows = s.execute(qy.order_by(Alert.created_at.desc()).limit(min(limit, 500))).all()
    out = [{'id': a.id, 'patientId': a.patient_id, 'nickname': p.nickname or f'Patient {p.share_code[:4]}', 'demo': p.demo,
            'createdAt': iso(a.created_at), 'severity': a.severity, 'code': a.code, 'message': a.message,
            'acknowledgedAt': iso(a.acknowledged_at)} for a, p in rows]
    out.sort(key=lambda a: (a['acknowledgedAt'] is not None, rank.get(a['severity'], 9)))
    return out


@app.post(API + '/doctor/alerts/{aid}/ack')
def ack(aid: str, d: DoctorDep, s: DbDep):
    a = s.get(Alert, aid)
    if not a:
        raise HTTPException(404, 'No such alert.')
    _link(s, d, a.patient_id)
    a.acknowledged_at, a.acknowledged_by = db.now(), d.id
    s.commit()
    return {'id': a.id, 'acknowledgedAt': iso(a.acknowledged_at)}


@app.get(API + '/doctor/analytics')
def analytics(d: DoctorDep, s: DbDep):
    """The doctor's whole panel at a glance: who needs attention, the commonest findings, average measurements."""
    links = s.scalars(select(CareLink).where(CareLink.doctor_id == d.id)).all()
    pids = [l.patient_id for l in links]
    by_status = Counter(l.status for l in links)
    levels = {k: Counter() for k in ('eye', 'neck', 'sleep')}
    findings, sums = Counter(), {}
    for pid in pids:
        r = _latest(s, pid)
        if not r:
            continue
        for k in levels:
            levels[k][((r.risk or {}).get(k) or {}).get('level', 'unknown')] += 1
        findings.update({f['title'] for f in r.findings or []})
        for k, v in ((r.metrics or {}).get('summary') or {}).items():
            if isinstance(v, (int, float)) and not isinstance(v, bool):
                sums.setdefault(k, []).append(v)
    since = db.now() - timedelta(days=30)
    per_day = Counter()
    if pids:
        for (t,) in s.execute(select(Report.created_at).where(Report.patient_id.in_(pids), Report.created_at >= since)):
            per_day[t.date().isoformat()] += 1
    open_alerts = Counter()
    if pids:
        for (sev,) in s.execute(select(Alert.severity).where(Alert.patient_id.in_(pids), Alert.acknowledged_at.is_(None))):
            open_alerts[sev] += 1
    return {'patients': len(links), 'byStatus': {k: by_status.get(k, 0) for k in STATUSES},
            'riskLevels': {k: dict(v) for k, v in levels.items()}, 'topFindings': findings.most_common(8),
            'averages': {k: round(sum(v) / len(v), 1) for k, v in sums.items()}, 'reportsPerDay': dict(sorted(per_day.items())),
            'openAlerts': dict(open_alerts), 'followUpsDue': sum(1 for l in links if l.next_follow_up and l.next_follow_up <= date.today())}


_EYE_RESULTS = os.environ.get('EYE_VALIDATION', os.path.join(os.path.dirname(__file__), '..', '..', 'ml', 'eyes', 'results.json'))


def eye_validation():
    """How the phone's "eyes closed" reading compared with labelled face photos (ml/eyes), if the results are here."""
    try:
        with open(_EYE_RESULTS) as f:
            r = json.load(f)
        cew, held = r['datasets']['cew'], r['held_out_cew']['app_rule_0.35']
        pct = lambda x: round(100 * x, 1)
        return {
            'threshold': r['thresholds']['full_blink'],
            'realPhotos': cew['photos'], 'realAccuracy': pct(cew['at_0.35']['accuracy']),
            'realAccuracyCI': [pct(x) for x in cew['at_0.35']['accuracy_ci']],
            'realSensitivity': pct(cew['at_0.35']['sensitivity']), 'realSpecificity': pct(cew['at_0.35']['specificity']),
            'realAUC': round(cew['auc_blink'], 3),
            'heldOutPhotos': r['held_out_cew']['split']['test_photos'], 'heldOutAccuracy': pct(held['accuracy']),
            'heldOutAccuracyCI': [pct(x) for x in held['accuracy_ci']],
            'dataset': 'CEW, Closed Eyes in the Wild (Song et al., Pattern Recognition 2014): real faces, research use',
            'limits': 'Still photos, not video; scored on a PC with the same face model the phone uses.',
        }
    except (OSError, KeyError, ValueError, TypeError):
        return None


@app.get(API + '/screening')
def screening_info():
    """How the scores are worked out: shown to doctors on the dashboard."""
    return {**risk.model_info(), 'symptoms': risk.SYMPTOMS, 'sources': risk.SOURCES, 'eyeValidation': eye_validation(),
            'aiSummary': config.AI_MODEL if summary.enabled() else None,
            'note': 'Screening flags for a clinician to review, not diagnoses.'}


_static = os.path.join(os.path.dirname(__file__), 'static')
if os.path.isdir(_static):
    app.mount('/', StaticFiles(directory=_static, html=True), name='dashboard')
