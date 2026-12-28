# Data guide

This guide adds to ARC rules and relaxes none of them.

## Applies to

Data processing, analysis, notebooks, reports and datasets.

## Settle in design

- The question to answer.
- The source data and its as-of time.
- The schema and units.
- The time zone.
- How missing and duplicate values are handled.
- The tolerance for numeric results.
- The sampling criteria.
- What a rerun should produce.

## Checks and evidence

- Expected output for a small fixed input.
- Reconciliation of row counts and totals.
- Schema and range checks.
- Notebooks run from the start in a fresh kernel.
- A comparison of reruns on the same input.
- Axes and units checked in figures.

## Hard to test first

- Exploratory analysis.
- Write down the question and the criteria for judging the answer first.
- For transformation code that will be reused, write the tests first.

This creates no new TDD exemption; only the existing exemptions apply.

## Environment limits

- Production data and storage may be out of reach.
- Report results from a sample as sample results.
- Keep large output as a summary and a hash.

## Risks that need approval

- Overwriting or deleting source data.
- Writing to production storage.
- Using personal data or moving it out of its environment.
- Running expensive queries.
