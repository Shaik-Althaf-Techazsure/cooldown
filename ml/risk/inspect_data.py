"""Describe every sheet of the survey workbooks before training: columns, how many values are numbers, missing
counts, ranges and the commonest text answers. Prints a summary only, never whole rows.

    python -I ml/risk/inspect_data.py ~/cooldown-work/datasets/mendeley
"""
import os
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import read_xlsx, sheet_names  # noqa: E402


def header_row(rows):
    """Index of the first row where most cells are non-empty text (surveys often have a title row first)."""
    for i, r in enumerate(rows[:10]):
        cells = [c for c in r if c not in (None, '')]
        if len(cells) >= max(2, len(r) // 2) and sum(isinstance(c, str) for c in cells) >= len(cells) * 0.7:
            return i
    return 0


def describe(path):
    for name in sheet_names(path):
        rows = read_xlsx(path, name)
        if not rows:
            print(f'  [{name}] empty')
            continue
        h = header_row(rows)
        head = rows[h]
        body = [r for r in rows[h + 1:] if any(c not in (None, '') for c in r)]
        print(f'  [{name}] header at row {h + 1}, {len(body)} data rows, {len(head)} columns')
        for j, col in enumerate(head):
            vals = [r[j] if j < len(r) else None for r in body]
            nums = [v for v in vals if isinstance(v, float)]
            texts = [v for v in vals if isinstance(v, str) and v.strip()]
            missing = len(vals) - len(nums) - len(texts)
            line = f'    {j:>3} {str(col)[:48]!r:<50} num={len(nums):<4} text={len(texts):<4} missing={missing:<4}'
            if nums:
                distinct = len(set(nums))
                line += f' range={min(nums):g}..{max(nums):g} mean={sum(nums) / len(nums):.2f} distinct={distinct}'
            if texts and 'NAME' in str(col).upper():
                line += ' (personal data: values not shown)'
            elif texts:
                top = Counter(t.strip()[:20] for t in texts).most_common(6)
                line += ' top=' + ', '.join(f'{t}:{n}' for t, n in top)
            print(line)


def main(folder):
    files = sorted(f for f in os.listdir(folder) if f.lower().endswith('.xlsx'))
    if not files:
        print('No .xlsx files in', folder)
    for f in files:
        print('=' * 8, f)
        try:
            describe(os.path.join(folder, f))
        except Exception as e:  # a damaged or unexpected workbook should not stop the others
            print('  could not read:', type(e).__name__, e)


if __name__ == '__main__':
    main(os.path.expanduser(sys.argv[1] if len(sys.argv) > 1 else '~/cooldown-work/datasets/mendeley'))
