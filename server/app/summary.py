"""An optional AI-written summary of one report, for the doctor. Also the shared way to ask the AI service (coach.py). Off unless AI_BASE_URL, AI_API_KEY and AI_MODEL are set.

It only puts the report's own numbers into sentences: the scores, findings and alerts are worked out in risk.py and an
AI never changes them. The numbers go to an outside service, which patients have not agreed to, so main.py allows it
for demo patients only. Nicknames, share codes, ids, notes and the patient's own words are never sent.

The service is any that speaks the Anthropic Messages format and takes a bearer token (the contest's gateway does).
"""
import json
import logging
import re
import threading
import urllib.error
import urllib.request
from datetime import date

from . import config, risk

log = logging.getLogger('uvicorn.error')

# What is sent from a report's measurements, in words the AI can use as they are. Anything else a phone sends stays here.
FIELDS = {
    'blinkRate': 'blinks a minute while playing', 'blinkBase': 'blinks a minute at rest',
    'fullBlinkPct': 'percent of blinks that close fully', 'nearPct': 'percent of time closer than 30 cm',
    'distanceCm': 'median viewing distance in cm', 'neckDeg': 'average forward head bend in degrees',
    'neckPeakDeg': 'peak forward head bend in degrees', 'breaksPerHour': 'breaks an hour',
    'lateNightMinPerDay': 'minutes a night after 11 pm',
}

PROMPT = """You help a clinician read a screening report quickly. A phone app measured these numbers while the patient \
played games or scrolled. The scores and findings were already worked out by fixed rules.

Write at most 130 words of plain text in two short paragraphs, with no headings, lists or markdown:
1. What stands out in this report, most important first. If red_flag_symptoms is not empty, begin with those.
2. What changed since the previous report if there is one, and one or two things worth asking the patient about.

Rules:
- Use only numbers that appear in the data, written as they are. Do not work out new ones.
- This is screening, not diagnosis. Do not name a disease as present, and do not recommend medicine or treatment.
- If something was not measured, do not guess it.
- Do not praise, reassure or address the patient. Write to the clinician."""


class SummaryError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status, self.message = status, message


def enabled():
    """The key is only ever sent over HTTPS (or to this machine, for tests)."""
    return bool(config.AI_API_KEY and config.AI_MODEL
                and re.match(r'https://|http://(127\.0\.0\.1|localhost)[:/]', config.AI_BASE_URL))


def facts(age_band, sex, report, previous=None):
    """Exactly what is sent for a report."""
    s, sr = (report.metrics or {}).get('summary') or {}, report.self_report or {}
    number = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)
    symptoms = [x for x in sr.get('symptoms') or [] if x in risk.SYMPTOMS]
    scores = {k: {'score_out_of_100': v['score'], 'level': v['level']} for k, v in (report.risk or {}).items()}
    for k, v in ((previous.risk if previous else None) or {}).items():
        if k in scores:
            scores[k]['previous_score'] = v['score']
    measured = {label: s[k] for k, label in FIELDS.items() if number(s.get(k))}
    if number(s.get('watchedMinPerDay')):
        measured['hours a day in the watched apps'] = round(s['watchedMinPerDay'] / 60, 1)
    return {
        'age_band': age_band or 'not given', 'sex': sex or 'not given',
        'days_covered': (report.period_end - report.period_start).days + 1,
        'scores': scores, 'measured': measured,
        'findings': [{'title': f['title'], 'evidence': f['evidence']} for f in report.findings or []],
        'reported_by_patient': {label: sr[k] for k, label in (('eyeStrain', 'eye discomfort out of 10'),
                                                              ('neckPain', 'neck pain out of 10')) if number(sr.get(k))},
        'symptoms': [risk.SYMPTOMS[x] for x in symptoms if x not in risk.RED_FLAGS],
        'red_flag_symptoms': [risk.SYMPTOMS[x] for x in symptoms if x in risk.RED_FLAGS],
    }


_NUMBER = re.compile(r'\d+(?:\.\d+)?')


def unmatched_numbers(text, sent):
    """Numbers in the text that are not in what was sent, so the doctor is warned about any the AI made up."""
    known = {float(n) for n in _NUMBER.findall(json.dumps(sent))}
    known |= {float(round(n)) for n in known}
    return [n for n in dict.fromkeys(_NUMBER.findall(text.replace(',', ''))) if float(n) not in known]


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_):  # a redirect would carry the key to another address
        return None


_open = urllib.request.build_opener(_NoRedirect).open


def ask(prompt, sent, model=None, max_tokens=3000, timeout=60):
    """One question to the AI service. Returns the text of a complete answer, or raises SummaryError."""
    body = {'model': model or config.AI_MODEL, 'max_tokens': max_tokens, 'system': prompt,
            'messages': [{'role': 'user', 'content': json.dumps(sent)}]}
    req = urllib.request.Request(config.AI_BASE_URL.rstrip('/') + '/v1/messages', json.dumps(body).encode(), {
        'Content-Type': 'application/json', 'Authorization': 'Bearer ' + config.AI_API_KEY,
        'anthropic-version': '2023-06-01', 'User-Agent': 'api-client/1.0'})
    try:
        with _open(req, timeout=timeout) as r:
            out = json.loads(r.read(1_000_000))
        text = '\n'.join(b['text'] for b in out['content'] if b.get('type') == 'text').strip()
        stop = out.get('stop_reason')
    except urllib.error.HTTPError as e:
        log.warning('AI: the service answered %s', e.code)
        raise SummaryError(502, {401: 'The AI service did not accept the key set on this server.',
                                 403: 'The AI service did not accept the key set on this server.',
                                 402: 'The AI credits are used up.',
                                 429: 'The AI service is busy. Try again in a minute.',
                                 }.get(e.code, 'The AI service could not answer. Try again later.'))
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as e:
        log.warning('AI: %s', type(e).__name__)
        raise SummaryError(502, 'The AI service could not be reached, or its answer was not readable. Try again later.')
    if not text or stop not in ('end_turn', 'stop_sequence', None):  # cut off, declined, or nothing but thinking
        log.warning('AI: no complete answer (stop reason %s)', stop)
        raise SummaryError(502, 'The AI did not give a complete answer. Try again.')
    return text


_count_lock = threading.Lock()
_lock = threading.Lock()
_made = {}  # report id → summary, so opening it again costs nothing. Kept in memory only.
_today = [None, 0]


def take_one():
    """Counts one question against the day's limit, which summaries and coach plans share."""
    with _count_lock:
        if _today[0] != date.today():
            _today[:] = [date.today(), 0]
        if _today[1] >= config.AI_DAILY_LIMIT:
            raise SummaryError(429, "This server's AI limit for today is reached. It resets tomorrow.")
        _today[1] += 1


def summarise(report_id, sent):
    with _lock:
        if report_id in _made:
            return _made[report_id]
        take_one()
    text = ask(PROMPT, sent)
    out = {'text': text, 'model': config.AI_MODEL, 'unmatchedNumbers': unmatched_numbers(text, sent)}
    with _lock:
        _made[report_id] = out
    return out
