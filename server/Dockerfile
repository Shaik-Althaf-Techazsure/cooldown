# Cooldown Care: the API and the doctors' dashboard in one small image.
FROM python:3.12-slim
WORKDIR /srv
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY server/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY server/app ./app
# The trained screening model, if there is one (made by ml/risk/train.py).
COPY ml/risk/ ./ml/risk/
# How the phone's eye reading compared with labelled photos (numbers only), shown on the About page.
COPY ml/eyes/results.json ./ml/eyes/results.json
ENV RISK_MODEL=/srv/ml/risk/risk_v1.json EYE_VALIDATION=/srv/ml/eyes/results.json
RUN useradd --create-home care && chown -R care /srv
USER care
EXPOSE 8000
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips='*'"]
