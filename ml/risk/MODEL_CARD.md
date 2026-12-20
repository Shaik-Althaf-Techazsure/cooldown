# Model card: survey-eye-v1

A small model that turns hours of screen time a day into a probability of eye symptoms. It supplies one part (up to 30
of 100 points) of the eye score in the health check-up. Everything else in the check-up is the published-research rules
in `server/app/risk.py`. It is a screening aid for a clinician to review, not a diagnosis.

Every number here comes from `results.json`, written by `python ml/risk/train.py <folder with the survey files>`.

## Eye model (used in the app)

| | |
|---|---|
| Type | Logistic regression, one input: screen hours a day |
| Predicts | CVS-Q score of 6 or more, the questionnaire's cut-off for computer vision syndrome |
| Trained on | 100 college students, 63 with symptoms, all at 4 to 18 hours a day |
| AUC, cross-validated (5 folds, 20 repeats) | 0.755 |
| AUC 95% interval (bootstrap) | 0.667 to 0.860 |
| The rule it replaces, same people | 0.736 |
| Model minus rule, 95% interval | -0.005 to 0.072 |
| Brier score (lower is better) | 0.192, against 0.233 for always guessing the average |

**It is not proven better than the rule.** The interval for the difference includes zero. What it adds is a
probability learned from real people, and it keeps separating people above 6 hours, where the rule is flat.

**Severity check.** Among 283 people from the larger survey file, more hours also went with more severe symptoms
(CVS-Q of 12 or more): AUC 0.804 (0.746 to 0.864). The files share people, so 87 possible repeats were left out first.
Everyone in that file had already been chosen for having symptoms, so this does not test who gets symptoms.

**Calibration.** In four groups of 25, predicted against observed: 0.40 / 0.28, 0.52 / 0.72, 0.71 / 0.72, 0.89 / 0.80.
The groups are small, so these are rough.

## Neck model (tested, not used)

400 college students; 121 had moderate or worse neck disability (NDI of 15 or more out of 50).

| Inputs | Cross-validated AUC |
|---|---|
| Hours of use | 0.582 |
| Measured neck angles | 0.528 |
| Hours, angles, age, gender, BMI | 0.582 |
| All of those and the phone-dependence score | 0.598 |

None reached the 0.70 we ask for, so the neck score stays with the rules. The neck angles in this survey said almost
nothing about neck disability. Read the app's neck score as a measure of **load and posture**, plus the pain the person
reports, and not as a prediction of neck disability. The survey's angles were measured on side photos, which is not the
same as the head bend the phone estimates during use.

## Limits

- Small sample of college students, with hours taken from a questionnaire. Not tested on children, older adults or patients.
- Nobody in the survey was under 4 hours a day. Below that the model is not used directly: its value fades to 0 at 2
  hours, as the rule does. Above 18 hours it stays at the 18-hour value.
- The app counts hours in watched apps only. The survey recorded daily screen exposure, so the app will tend to read low.
- **It scores lower than the rule.** On the 44 test cases the eye score fell by 4.5 points on average and 12 at most;
  6 cases dropped a level. Red-flag and severe-symptom alerts do not depend on it.
- The 0.70 bar was set after a first look at how each survey's answers relate, before any model was fitted.
- The 35 and 60 point levels have not been checked against clinical outcomes.

## Data

Both CC BY 4.0, on Mendeley Data. The files are not in this repository: the neck file contains participants' names,
a column the training script never uses.

- tamanna sharma, Saxena Akanksha (2026). Dataset for prevalence of perceptual deficits and their correlation with
  prolonged screen time in young collegiate students, version 1. doi:10.17632/bxjdby69yj.1
- jeyanthi s, R Monisha (2025). Prevalence of text neck syndrome and its associated musculoskeletal risk factor among
  college students, version 1. doi:10.17632/py736nnsb3.1
