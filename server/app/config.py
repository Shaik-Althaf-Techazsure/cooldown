"""Settings, from environment variables. Defaults suit a laptop; set them properly on a server."""
import os
import secrets

# Postgres in production, e.g. postgresql+psycopg://user:pass@host:5432/cooldown. SQLite for a quick local run and tests.
DATABASE_URL = os.environ.get('DATABASE_URL', 'sqlite:///./cooldown-care.db')
if DATABASE_URL.startswith('postgres://'):  # Render, Heroku and others hand out this older form
    DATABASE_URL = 'postgresql+psycopg://' + DATABASE_URL[len('postgres://'):]
elif DATABASE_URL.startswith('postgresql://'):
    DATABASE_URL = 'postgresql+psycopg://' + DATABASE_URL[len('postgresql://'):]

# Signs doctors' sign-in tokens. Without one, a random secret is made at start, so sign-ins end on every restart.
JWT_SECRET = os.environ.get('JWT_SECRET') or secrets.token_urlsafe(48)
JWT_HOURS = int(os.environ.get('JWT_HOURS', '12'))

# A doctor needs this code to make an account, so the public cannot. Empty: doctor sign-up is closed.
DOCTOR_SIGNUP_CODE = os.environ.get('DOCTOR_SIGNUP_CODE', '')

# Which web pages may call the API from a browser. The app sends a token, never cookies, so * is safe for it.
CORS_ORIGINS = [o.strip() for o in os.environ.get('CORS_ORIGINS', '*').split(',') if o.strip()]

MAX_REPORT_BYTES = 256 * 1024
CONSENT_VERSION = '2026-12-20'

# The optional AI: summaries for doctors (app/summary.py) and the posture coach's plans (app/coach.py).
# All three are needed; without them neither is offered.
AI_BASE_URL = os.environ.get('AI_BASE_URL', '').strip()
AI_API_KEY = os.environ.get('AI_API_KEY', '').strip()
AI_MODEL = os.environ.get('AI_MODEL', '').strip()
AI_DAILY_LIMIT = int(os.environ.get('AI_DAILY_LIMIT') or 100)  # questions a day, so a mistake cannot spend the credits
AI_COACH_MODELS = [m.strip() for m in os.environ.get('AI_COACH_MODELS', '').split(',') if m.strip()]  # others a phone may pick
AI_COACH_PER_PERSON = int(os.environ.get('AI_COACH_PER_PERSON') or 10)  # coach plans a day for one person
