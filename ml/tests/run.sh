#!/bin/sh
# Compiles the Guard's plain-Java parts with the test and runs it. Needs a JDK (17 or newer).
# Usage, from the cooldown-app folder: sh ml/tests/run.sh
set -e
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
OUT=$(mktemp -d)
SRC="$ROOT/android/app/src/main/java/app/cooldown/coach/guard"
javac -d "$OUT" "$SRC/SignalEngine.java" "$SRC/StrainNet.java" "$SRC/NudgePolicy.java" "$SRC/Yuv.java" "$SRC/BreakTimer.java" "$SRC/AccuracyCheck.java" "$SRC/PerfTest.java" "$SRC/../ReminderTimes.java" "$ROOT/ml/tests/GuardTest.java"
java -cp "$OUT" GuardTest "$ROOT"
rm -rf "$OUT"
