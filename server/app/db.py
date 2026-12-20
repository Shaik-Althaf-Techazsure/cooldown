"""The database: tables for patients, doctors, the links between them, reports, alerts and notes.

Only numbers leave the phone: no camera images, no names unless the patient types a nickname."""
import uuid
from datetime import date, datetime, timezone

from sqlalchemy import (JSON, Boolean, Date, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint,
                        create_engine)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship, sessionmaker

from . import config


def now():
    return datetime.now(timezone.utc)


def new_id():
    return uuid.uuid4().hex


class Base(DeclarativeBase):
    pass


class Patient(Base):
    """Someone whose check-ups are kept here. They sign in to the website with their Account; their phone holds a random
    token, and only its hash is here. Doctors see the nickname, age band and sex, never the account's email."""
    __tablename__ = 'patients'
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    share_code: Mapped[str] = mapped_column(String(8), unique=True, index=True)
    nickname: Mapped[str] = mapped_column(String(60), default='')
    age_band: Mapped[str] = mapped_column(String(10), default='')  # '13-17', '18-24', ...
    sex: Mapped[str] = mapped_column(String(10), default='')
    consent_version: Mapped[str] = mapped_column(String(20))
    consent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    last_report_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    demo: Mapped[bool] = mapped_column(Boolean, default=False)  # made-up data for showing the dashboard
    reports: Mapped[list['Report']] = relationship(back_populates='patient', cascade='all, delete-orphan')
    links: Mapped[list['CareLink']] = relationship(back_populates='patient', cascade='all, delete-orphan')


class Account(Base):
    """An app user's sign-in to the website. The phone is connected with a one-time code made there, so the password
    is never typed in the app."""
    __tablename__ = 'accounts'
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    email: Mapped[str] = mapped_column(String(200), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(100))
    patient_id: Mapped[str] = mapped_column(ForeignKey('patients.id', ondelete='CASCADE'), unique=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    connect_hash: Mapped[str | None] = mapped_column(String(64), unique=True, index=True, nullable=True)
    connect_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    phone: Mapped[str] = mapped_column(String(80), default='')  # what is connected now; '' when nothing is
    phone_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    patient: Mapped[Patient] = relationship()


class Doctor(Base):
    __tablename__ = 'doctors'
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    email: Mapped[str] = mapped_column(String(200), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(100))
    name: Mapped[str] = mapped_column(String(100))
    clinic: Mapped[str] = mapped_column(String(120), default='')
    specialty: Mapped[str] = mapped_column(String(80), default='')
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class CareLink(Base):
    """A doctor's link to a patient, made with the patient's share code. The CRM fields live here: each doctor keeps
    their own status, priority, tags and follow-up date for the patient."""
    __tablename__ = 'care_links'
    __table_args__ = (UniqueConstraint('doctor_id', 'patient_id'),)
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    doctor_id: Mapped[str] = mapped_column(ForeignKey('doctors.id', ondelete='CASCADE'), index=True)
    patient_id: Mapped[str] = mapped_column(ForeignKey('patients.id', ondelete='CASCADE'), index=True)
    status: Mapped[str] = mapped_column(String(20), default='new')  # new, reviewing, follow_up, stable, closed
    priority: Mapped[str] = mapped_column(String(10), default='normal')  # low, normal, high
    tags: Mapped[list] = mapped_column(JSON, default=list)
    next_follow_up: Mapped[date | None] = mapped_column(Date, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    patient: Mapped[Patient] = relationship(back_populates='links')
    doctor: Mapped[Doctor] = relationship()


class Report(Base):
    """One health report from the phone: a day or a week of the Guard's measurements, any checks, and how the
    patient feels. risk, findings and model are worked out here, by the server, when it arrives."""
    __tablename__ = 'reports'
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    patient_id: Mapped[str] = mapped_column(ForeignKey('patients.id', ondelete='CASCADE'), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    period_start: Mapped[date] = mapped_column(Date)
    period_end: Mapped[date] = mapped_column(Date)
    kind: Mapped[str] = mapped_column(String(12), default='weekly')
    app_version: Mapped[str] = mapped_column(String(20), default='')
    device: Mapped[str] = mapped_column(String(80), default='')
    metrics: Mapped[dict] = mapped_column(JSON, default=dict)
    self_report: Mapped[dict] = mapped_column(JSON, default=dict)
    risk: Mapped[dict] = mapped_column(JSON, default=dict)
    findings: Mapped[list] = mapped_column(JSON, default=list)
    model: Mapped[str] = mapped_column(String(40), default='')
    patient: Mapped[Patient] = relationship(back_populates='reports')


class Alert(Base):
    __tablename__ = 'alerts'
    __table_args__ = (Index('ix_alerts_patient_open', 'patient_id', 'acknowledged_at'),)
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    patient_id: Mapped[str] = mapped_column(ForeignKey('patients.id', ondelete='CASCADE'), index=True)
    report_id: Mapped[str | None] = mapped_column(ForeignKey('reports.id', ondelete='CASCADE'), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    severity: Mapped[str] = mapped_column(String(10))  # info, warn, high, urgent
    code: Mapped[str] = mapped_column(String(40))
    message: Mapped[str] = mapped_column(Text)
    acknowledged_by: Mapped[str | None] = mapped_column(ForeignKey('doctors.id', ondelete='SET NULL'), nullable=True)
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Note(Base):
    __tablename__ = 'notes'
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    patient_id: Mapped[str] = mapped_column(ForeignKey('patients.id', ondelete='CASCADE'), index=True)
    doctor_id: Mapped[str] = mapped_column(ForeignKey('doctors.id', ondelete='CASCADE'), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    kind: Mapped[str] = mapped_column(String(12), default='note')  # note, call, advice, referral
    body: Mapped[str] = mapped_column(Text)


engine = create_engine(config.DATABASE_URL, pool_pre_ping=True,
                       connect_args={'check_same_thread': False} if config.DATABASE_URL.startswith('sqlite') else {})
Session = sessionmaker(engine, expire_on_commit=False)


def init():
    Base.metadata.create_all(engine)


def session():
    with Session() as s:
        yield s
