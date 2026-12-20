# Cooldown Care: the website for app users and doctors

People who use the Cooldown app create an account here and connect their phone with a one-time code. Each weekly health
check-up is then saved to their account, and they choose which doctor, optometrist or physiotherapist can see it. This
server stores the check-ups (Postgres), screens each one, raises alerts, and serves the website: "My health" for app
users, and a small CRM for doctors to follow patients up.

- **API**: FastAPI, under `/api/v1` (interactive docs at `/docs`).
- **Website**: `app/static/`, served at `/`. The same sign-in page has a side for app users and a side for clinicians.
- **Database**: Postgres in production; SQLite for development and tests.
- **Screening**: `app/risk.py`, the same rules and survey model as the app's `js/screening.js` (a test checks they agree on 137 cases). What the model can and can't do: [ml/risk/MODEL_CARD.md](../ml/risk/MODEL_CARD.md).

## What it holds, and what it never holds

| Held | Never held |
|---|---|
| The check-ups of people who made an account and agreed: screen time, blink rate, blink completeness, distance, neck angle, late-night minutes, scores, findings, their answers | Camera images or video (the phone never keeps any) |
| The account's email, and the connected phone's model | Phone numbers, contacts, location |
| An optional nickname, age band and sex | Real names, unless the patient types one |
| Doctors' notes, status, tags and follow-up dates | Passwords, connect codes or phone tokens as typed (only their hashes) |

Doctors never see a patient's email. Patients can stop sharing with any doctor, make a new share code, disconnect the
phone, or delete the account, from the app or the website. Deleting an account deletes its check-ups, alerts and
doctors' notes.

**Screening, not diagnosis.** Findings are flags for a clinician's review. Cooldown is a wellness and screening aid,
not a medical device.

## Run it on one machine (Docker)

```bash
cd server
cp .env.example .env          # then change every value in .env
docker compose up -d --build
docker compose exec api python -m app.seed --patients 24 --doctor-email demo@cooldown.care
```

The seed command prints a password for the demo doctor. Open http://localhost:8000 and sign in. Every seeded patient
is made up and marked **Demo** on every screen.

Is port 8000 taken? Set `API_PORT=8020` in `.env`.

## Connect the phone

1. Plug the phone in over USB and run:
   ```bash
   adb reverse tcp:8000 tcp:8000
   ```
   With `API_PORT=8020`, use `adb reverse tcp:8000 tcp:8020`.
2. On the website, choose **I use the app**, create an account, and choose **Get my code**.
3. In Cooldown, type the code in the welcome guide, or later under **Me → Connect my account**, and tap **Connect**.
   If the website is open on the same phone, its **Open Cooldown** button fills the code in. A code works once, for 15
   minutes.
4. In the app, run a check-up under **Reports → Health check-up**. It is saved to the account by itself.
5. To show a doctor: on the clinician side, choose **Add patient** and enter the patient's share code.

An account has one phone at a time; connecting a new one disconnects the old one. There is no password reset by email
yet.

For real use, host the server with HTTPS (below), then set that address as `CARE_SITE` in `js/care.js` and build the
app again, so new phones open the right website. One phone can also be pointed at it under **Website address** on the
connect screen. Plain HTTP is allowed only to the phone itself, for the USB demo.

## Host it

**On your own server, over SSH.** The server needs Docker with Compose, and ports 80 and 443 open. From `server/`:

```bash
./deploy.sh user@your-server care.example.com
```

It copies the files, makes the passwords, starts Postgres and the website, adds the demo doctor with 24 demo patients,
and gets an HTTPS certificate with Caddy. Run it again to update; the data stays.

- **No domain name?** Leave it out, and the site uses a free `sslip.io` name made from the server's address.
- **Already a web server there?** The script stops and changes nothing. Run it with `--behind-proxy`, then point your web
  server at `127.0.0.1:8030`.
- **Sign-ins:** the demo doctor's password and the doctors' sign-up code are in `server/.env.live` on your computer. Git
  ignores it. Keep a copy somewhere safe.
- **Backup**, on the server in `cooldown-care/server`:
  `docker compose exec -T db pg_dump -U cooldown cooldown | gzip > care-$(date +%F).sql.gz`
- **AI summary and posture plans:** run `./set-ai-key.sh` on the server.

**Elsewhere.** Any host that runs a Docker image and gives you Postgres works (Render, Railway, Fly.io).
`render.yaml` in the repository root sets up Render in one go: a web service built from `server/Dockerfile` and a
Postgres database. It generates `JWT_SECRET`; you set `DOCTOR_SIGNUP_CODE` yourself.

| Variable | What it is |
|---|---|
| `DATABASE_URL` | Postgres address (`postgres://…` works as given) |
| `JWT_SECRET` | Long random string for website sign-ins |
| `DOCTOR_SIGNUP_CODE` | Doctors need it to make an account; empty means sign-up is closed |
| `CORS_ORIGINS` | Comma-separated origins allowed to call the API (default `*`; the dashboard is same-origin) |
| `RISK_MODEL` | Path to a trained screening model (`ml/risk/risk_v1.json`), if there is one |
| `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` | The optional AI summary and posture plans (below). Empty key: both off |
| `AI_DAILY_LIMIT` | Most new AI summaries and plans a day together (default 100), so a mistake can't use up the credits |
| `AI_COACH_MODELS` | Models people can pick for their plan, separated by commas. The first is the usual one |
| `AI_COACH_PER_PERSON` | Most plans one account can ask for in a day (default 10) |

## AI summary (optional, demo patients only)

With a key set, a demo patient's page has a **Write a summary** button. It sends the latest report to an outside AI
service and shows the short paragraph that comes back.

- **It only rewords.** `app/risk.py` works out every score, finding and alert. The AI never changes one.
- **Demo patients only.** Real patients agreed to share with their doctor, not with an AI service, so the server refuses
  for them. Opening it to real patients would first need a new consent step at sign-up.
- **What is sent:** the numbers, findings, symptoms, age band and sex. **Never sent:** nickname, share code, ids, dates,
  phone model, the patient's own words, or doctors' notes.
- **A number check.** Any number in the text that isn't in the report is listed as a warning. It can't tell when a real
  number is used wrongly, so the doctor still has to check the text.
- Summaries are kept in memory only and are gone when the server restarts. They are left out of the printed summary.

To turn it on, run this and paste the key when asked. The key isn't shown, and it's saved only in `server/.env`, which
git ignores:

```bash
./set-ai-key.sh
```

## AI plan for the posture coach (optional)

With the same key set, people with an account can ask for a week of exercise and food ideas in the app. The phone sends
posture angles and answers picked from fixed lists; the server checks every field and refuses anything else.

- **They agree first.** The app shows exactly what will be sent. The server refuses a request without that mark.
- **Never sent:** pictures, names, emails, ids, which health condition was ticked, or anything typed by hand.
- **Adults only.** For under-18s the app makes the plan itself.
- **Nothing is stored.** The plan goes back to the phone, which checks it again before showing it.

## Develop and test

```bash
uv venv ../venvs/server && uv pip install --python ../venvs/server/bin/python -r requirements.txt pytest httpx
DOCTOR_SIGNUP_CODE=dev JWT_SECRET=dev-secret ../venvs/server/bin/uvicorn app.main:app --reload
../venvs/server/bin/python -m pytest -q tests        # from server/
python tests/make_fixtures.py                         # after changing risk.py: the app's tests then check js/screening.js
```

## API in short

| Who | Call | What |
|---|---|---|
| App user | `POST /accounts`, `/accounts/login` | Agree and create an account / sign in |
| App user | `POST /accounts/connect-code` | A one-time code for the phone, valid for 15 minutes |
| Phone | `POST /accounts/connect` | Trade the code for the phone's token (shown once) |
| Either | `DELETE /patients/me/phone` | Disconnect the phone; the check-ups stay |
| Either | `GET/PATCH/DELETE /patients/me` | Profile and linked doctors / edit / delete the account and everything in it |
| Either | `GET /patients/me/reports` | The account's check-ups |
| Either | `POST /patients/me/share-code` | New share code (old one stops working) |
| Either | `DELETE /patients/me/doctors/{linkId}` | Stop sharing with one doctor |
| Phone | `POST /reports` | Send a check-up: returns scores, findings, alerts |
| Phone | `GET /coach` | Whether AI plans are on, and which models can be picked |
| Phone | `POST /coach/plan` | A week of exercise and food ideas (adults, with consent, needs a key) |
| Doctor | `POST /auth/register`, `/auth/login` | Account (needs the sign-up code) |
| Doctor | `POST /doctor/patients` | Add a patient by share code |
| Doctor | `GET /doctor/patients`, `GET/PATCH/DELETE /doctor/patients/{id}` | The panel, one patient, status/priority/tags/follow-up, stop following |
| Doctor | `GET /doctor/patients/{id}/reports`, `GET/POST …/notes` | History, notes |
| Doctor | `GET /doctor/alerts`, `POST /doctor/alerts/{id}/ack` | Alerts inbox |
| Doctor | `POST /doctor/patients/{id}/summary` | AI summary of the latest report (demo patients only, needs a key) |
| Doctor | `GET /doctor/analytics` | Panel overview |
| Anyone | `GET /health`, `GET /screening` | Status; how scores are worked out, with sources |
