// Made by ml/risk/train.py from the survey data. Do not edit: run the script again.
export default {
  "version": "survey-eye-v1",
  "eye": {
    "intercept": 0.7540870320517887,
    "coef": {
      "screen_hours": 1.2294459359593082
    },
    "scale": {
      "screen_hours": [
        6.943,
        2.897524978322016
      ]
    },
    "range": [
      4.0,
      18.0
    ]
  },
  "metrics": {
    "predicts": "CVS-Q score of 6 or more",
    "crossValidatedAuc": 0.755,
    "auc95PercentRange": [
      0.667,
      0.86
    ],
    "aucOfTheRuleItReplaces": 0.736,
    "comparison": "About level with the rule: not proven better"
  },
  "data": {
    "survey": "Screen time and eye symptoms in college students",
    "people": 100,
    "doi": "10.17632/bxjdby69yj.1",
    "licence": "CC BY 4.0"
  }
};
