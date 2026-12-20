"""Small, dependency-light tools for the survey risk models: an .xlsx reader, L2 logistic regression, ROC AUC,
stratified cross-validation and bootstrap intervals. Only numpy is needed."""
import re
import zipfile
import xml.etree.ElementTree as ET

import numpy as np

NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
RNS = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id'


def _col(ref):
    n = 0
    for ch in re.match(r'[A-Z]+', ref).group(0):
        n = n * 26 + ord(ch) - 64
    return n - 1


def read_xlsx(path, sheet=0):
    """Rows of one sheet as lists of str/float/None. sheet: index or name."""
    with zipfile.ZipFile(path) as z:
        shared = []
        if 'xl/sharedStrings.xml' in z.namelist():
            for si in ET.fromstring(z.read('xl/sharedStrings.xml')).findall('m:si', NS):
                shared.append(''.join(t.text or '' for t in si.iter('{%s}t' % NS['m'])))
        wb = ET.fromstring(z.read('xl/workbook.xml'))
        sheets = wb.findall('m:sheets/m:sheet', NS)
        rels = ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))
        target = {r.get('Id'): r.get('Target') for r in rels}
        s = sheets[sheet] if isinstance(sheet, int) else next(x for x in sheets if x.get('name') == sheet)
        t = target[s.get(RNS)].lstrip('/')
        t = t if t.startswith('xl/') else 'xl/' + t
        root = ET.fromstring(z.read(t))
    rows = []
    for r in root.iter('{%s}row' % NS['m']):
        row = {}
        for c in r.findall('m:c', NS):
            v = c.find('m:v', NS)
            typ = c.get('t')
            if typ == 'inlineStr':
                val = ''.join(x.text or '' for x in c.iter('{%s}t' % NS['m']))
            elif v is None:
                val = None
            elif typ == 's':
                val = shared[int(v.text)]
            elif typ in ('str', 'e'):
                val = v.text
            elif typ == 'b':
                val = float(v.text)
            else:
                try:
                    val = float(v.text)
                except ValueError:
                    val = v.text
            row[_col(c.get('r'))] = val
        if row:
            rows.append([row.get(i) for i in range(max(row) + 1)])
    return rows


def sheet_names(path):
    with zipfile.ZipFile(path) as z:
        wb = ET.fromstring(z.read('xl/workbook.xml'))
    return [s.get('name') for s in wb.findall('m:sheets/m:sheet', NS)]


def fit_logistic(X, y, l2=1.0, iters=50):
    """L2-penalised logistic regression by Newton's method on standardised X. Returns (intercept, coef, mu, sd)."""
    mu, sd = X.mean(0), X.std(0)
    sd[sd == 0] = 1
    Z = np.c_[np.ones(len(X)), (X - mu) / sd]
    w = np.zeros(Z.shape[1])
    pen = np.r_[0, np.full(Z.shape[1] - 1, l2)]
    for _ in range(iters):
        p = 1 / (1 + np.exp(-Z @ w))
        g = Z.T @ (p - y) + pen * w
        H = (Z * (p * (1 - p))[:, None]).T @ Z + np.diag(pen)
        step = np.linalg.solve(H, g)
        w -= step
        if np.abs(step).max() < 1e-8:
            break
    return w[0], w[1:], mu, sd


def predict(model, X):
    b0, b, mu, sd = model
    return 1 / (1 + np.exp(-(b0 + ((X - mu) / sd) @ b)))


def auc(y, s):
    """ROC AUC by the rank-sum formula (ties count half)."""
    y = np.asarray(y)
    s = np.asarray(s, float)
    order = np.argsort(s, kind='mergesort')
    ranks = np.empty(len(s))
    sorted_s = s[order]
    i = 0
    while i < len(s):
        j = i
        while j + 1 < len(s) and sorted_s[j + 1] == sorted_s[i]:
            j += 1
        ranks[order[i:j + 1]] = (i + j) / 2 + 1
        i = j + 1
    n1 = y.sum()
    n0 = len(y) - n1
    if n1 == 0 or n0 == 0:
        return float('nan')
    return float((ranks[y == 1].sum() - n1 * (n1 + 1) / 2) / (n1 * n0))


def stratified_folds(y, k, rng):
    idx = [rng.permutation(np.where(y == c)[0]) for c in (0, 1)]
    folds = [[] for _ in range(k)]
    for part in idx:
        for i, v in enumerate(part):
            folds[i % k].append(v)
    return [np.array(f) for f in folds]


def cross_val(X, y, k=5, repeats=20, l2=1.0, seed=7):
    """Out-of-fold predictions repeated with different splits. Returns (mean AUC, all AUCs, last out-of-fold preds)."""
    rng = np.random.default_rng(seed)
    aucs = []
    oof = np.zeros(len(y))
    for _ in range(repeats):
        oof = np.zeros(len(y))
        for f in stratified_folds(y, k, rng):
            tr = np.setdiff1d(np.arange(len(y)), f)
            oof[f] = predict(fit_logistic(X[tr], y[tr], l2), X[f])
        aucs.append(auc(y, oof))
    return float(np.mean(aucs)), aucs, oof


def bootstrap_auc(y, s, n=2000, seed=7):
    rng = np.random.default_rng(seed)
    vals = []
    for _ in range(n):
        i = rng.integers(0, len(y), len(y))
        if 0 < y[i].sum() < len(i):
            vals.append(auc(y[i], s[i]))
    return [float(np.percentile(vals, 2.5)), float(np.percentile(vals, 97.5))]
