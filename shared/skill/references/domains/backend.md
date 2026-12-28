# Backend guide

This guide adds to ARC rules and relaxes none of them.

## Applies to

Server APIs, job queues, scheduled jobs, data stores and migrations.

## Settle in design

- The request, response and error contracts.
- Compatibility with existing clients.
- Authentication and authorization.
- Transaction boundaries.
- Concurrent requests and retries.
- Idempotency.
- Time limits.
- The order of migrations and how to roll them back.
- The records to look at in production.

## Checks and evidence

- Contract tests.
- Integration tests on a temporary database of the same kind as the real one.
- Tests of concurrent execution and duplicate requests.
- A record of applying the migration and rolling it back.
- Rejection of unauthorized requests.

## Hard to test first

- Race conditions.
- Outages of external services.
- Design in points where the order can be controlled, and inject failures to test them.

This creates no new TDD exemption; only the existing exemptions apply.

## Environment limits

- If the database or container does not run in the role environment, mark the check as host-only.
- Do not report a result that passed only with mocks as a check against a real database.

## Risks that need approval

- Changing production data.
- Migrations that cannot be rolled back.
- Changes that break a public contract.
- Sending real messages or making real payment calls.
