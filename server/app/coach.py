"""The posture coach's plan, written by an outside AI service for a connected phone. Off unless the AI settings are there.

The phone sends only numbers and choices from fixed lists, after the person agrees on the phone: no photo, name, email,
id or typed text. This server adds the key, which never reaches the phone. What comes back is checked again on the phone
(js/fit/plan.js): only exercises it can show, sane amounts, and food that fits what the person eats.
"""
import json
import threading
from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from . import config, summary

# The same text as COACH_PROMPT in js/fit/ai.js; a test keeps them equal.
PROMPT = """You are a careful fitness and posture coach. You write one week of home exercise and food ideas for one person, from the data in the message. A phone measured their posture; the exercises are ones their phone can show and count.

Answer with one JSON object and nothing else, in exactly this shape:
{"summary":"","week":[{"day":"Monday","title":"","exercises":[{"id":"chin_tuck","sets":2,"reps":8}]}],"food":{"idea":"","meals":[{"meal":"Breakfast","options":["",""]},{"meal":"Lunch","options":["",""]},{"meal":"Snack","options":["",""]},{"meal":"Dinner","options":["",""]}],"more":[""],"less":[""]},"habits":[""]}

Rules:
- summary: two or three short sentences to the person. Say what their posture numbers show and what this week works on. If there is an earlier check, say what changed. Changes under 3 degrees are not real changes.
- week: all seven days, Monday to Sunday. Give a full session on "training_days" of them, within "minutes_a_day" including rests, and one or two easy exercises on the others.
- Use only ids from "allowed_exercises". Use "seconds" instead of "reps" for plank. Start low for someone who is just starting.
- Put exercises for the measures marked mild or clear into most days.
- food: everyday Indian home meals that fit "eats" and leave out everything in "avoids". Two or three options a meal, each under 15 words.
- habits: three to five short things to do at a desk or while gaming.
- Plain English, short sentences, no markdown. Be encouraging and factual. Never comment on looks or body size.
- Never mention calories, weights to reach, fasting, supplements, medicine or a diagnosis. This is general wellbeing advice."""

Deg = Annotated[int, Field(ge=0, le=90)]
Score = Annotated[int, Field(ge=0, le=100)]
Level = Literal['ok', 'mild', 'clear']


class _Strict(BaseModel):
    model_config = ConfigDict(extra='forbid')


class Measure(_Strict):
    measure: Literal['headFwd', 'trunk', 'hipShift', 'shoulders', 'head', 'sway']
    what: Annotated[str, Field(max_length=60, pattern=r'^(The|They) [a-z ]+$')]  # one of the app's own sentences
    degrees: Deg
    level: Level
    degrees_at_first_check: Deg | None = None


class Facts(_Strict):
    goal: Literal['posture', 'strong', 'stamina', 'energy', 'weight']
    age: Literal['adult', 'mid', 'senior']  # under 18, the app makes its own plan and asks no AI
    experience: Literal['new', 'some', 'regular']
    training_days: Annotated[int, Field(ge=2, le=6)]
    minutes_a_day: Annotated[int, Field(ge=5, le=60)]
    eats: Literal['vegetarian, no eggs', 'vegetarian, and eggs', 'meat, fish and eggs too', 'vegan', 'Jain: vegetarian, no eggs, no root vegetables']
    avoids: list[Literal['milk', 'gluten', 'nuts', 'soy', 'egg', 'fish']] = Field([], max_length=6)
    pain: list[Literal['neck', 'shoulder', 'back', 'knee', 'wrist']] = Field([], max_length=5)
    take_extra_care: bool = False
    posture_score: Score | None = None
    first_posture_score: Score | None = None
    posture: list[Measure] = Field([], max_length=7)
    days_between_checks: Annotated[int, Field(ge=0, le=5000)] = 0
    workouts_last_7_days: Annotated[int, Field(ge=0, le=7)] = 0
    allowed_exercises: list[Annotated[str, Field(max_length=30, pattern=r'^[a-z_]+$')]] = Field(min_length=1, max_length=40)


class CoachIn(_Strict):
    facts: Facts
    model: Annotated[str, Field(max_length=80)] | None = None
    consent: Literal[True]  # the person agreed, on the phone, to these numbers going to an AI service


def models():
    """What a phone may choose from: the server's own model first, then any named in AI_COACH_MODELS."""
    return list(dict.fromkeys([config.AI_MODEL, *config.AI_COACH_MODELS]))


def read_json(text):
    a, b = text.find('{'), text.rfind('}')
    try:
        out = json.loads(text[a:b + 1]) if 0 <= a < b else None
    except ValueError:
        out = None
    return out if isinstance(out, dict) else None


_lock = threading.Lock()
_count = {}  # (patient id, day) → plans asked for, so one phone cannot use up the day's limit. Kept in memory only.


def plan(patient_id, facts: Facts, model=None):
    model = model or config.AI_MODEL
    if model not in models():
        raise summary.SummaryError(422, 'This server does not offer that model.')
    key = (patient_id, date.today())
    with _lock:
        for k in [k for k in _count if k[1] != key[1]]:
            del _count[k]
        if _count.get(key, 0) >= config.AI_COACH_PER_PERSON:
            raise summary.SummaryError(429, "You have asked for today's limit of AI plans. Your plan still works. Ask again tomorrow.")
        summary.take_one()
        _count[key] = _count.get(key, 0) + 1
    text = summary.ask(PROMPT, facts.model_dump(exclude_none=True), model=model, max_tokens=8000, timeout=110)
    out = read_json(text)
    if not out or not isinstance(out.get('week'), list):
        raise summary.SummaryError(502, "The AI's answer was not a plan. Try again, or pick another model.")
    return {'plan': out, 'model': model}
