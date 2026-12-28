# AI guide

This guide adds to ARC rules and relaxes none of them.

## Applies to

Model training, inference, prompts, agents and evals.

## Settle in design

- The model and its version.
- Separation of the evaluation set from the training data.
- The metrics and the baseline.
- The pass rate and the number of runs.
- Cost and latency limits.
- The behavior on failure.
- How far to trust model output.

## Checks and evidence

- Deterministic tests with the model call replaced.
- Checks of the output format.
- The pass rate from running a fixed evaluation set the agreed number of times.
- A comparison with the baseline.
- A record of the model version, settings and seed.

## Hard to test first

- Output quality.
- Fix the evaluation cases and the pass rate before implementation.
- Do not use a single success as evidence.

This creates no new TDD exemption; only the existing exemptions apply.

## Environment limits

- A role run cannot exceed 60 minutes and does not use detached background execution.
- Check long training with a reduced run, or use the record of a run made by the user.
- Mark an eval that needs an API key as host-only.

## Risks that need approval

- Using paid APIs or GPUs.
- Sending user data to an external model.
- The license of a model or of data.
- Changes that let a model carry out external actions.
