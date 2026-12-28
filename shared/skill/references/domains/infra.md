# Infrastructure guide

This guide adds to ARC rules and relaxes none of them.

## Applies to

Cloud resources, CI/CD, containers, networking and deployment configuration.

## Settle in design

- The target environment and account.
- Differences between the current state and the code.
- The scope of impact.
- How to roll back.
- Where secret values come from.
- The change in cost.
- Downtime.

## Checks and evidence

- Syntax and policy checks.
- The numbers of additions, changes and deletions in plan or dry-run output.
- A check that the container builds and starts.
- How the rollback procedure is verified.

## Hard to test first

- The behavior of real resources.
- Fix the policy checks and the expected plan result first.

This creates no new TDD exemption; only the existing exemptions apply.

## Environment limits

- Do not read cloud credentials.
- A plan made from stale state is not current evidence.
- Record the real apply as unverified.

## Risks that need approval

- Running apply.
- Deploying.
- Deleting or replacing resources.
- Widening permissions.
- Changing DNS or networking.
- Editing state files.
- Increasing cost.
