# Library guide

This guide adds to ARC rules and relaxes none of them.

## Applies to

Packages, SDKs, command-line tools, plugins, compilers and performance work. Interactive terminal screens also follow the UI rules.

## Settle in design

- The boundary between the public API and the internal implementation.
- The compatibility policy and version number.
- Supported language and OS versions.
- The error contract.
- Exit codes, stdout and stderr of command-line tools.
- The performance target and input size.

## Checks and evidence

- Tests through the public entry points.
- Use of the built package after installing it in a temporary folder.
- A list of the supported versions that were actually run.
- A comparison of exit codes and output.
- Benchmarks recorded together with the baseline, number of runs and variation.

## Hard to test first

- Performance.
- Fix the correctness tests, the measurement method and the baseline first, then optimize.

This creates no new TDD exemption; only the existing exemptions apply.

## Environment limits

- Other operating systems and versions, and user code outside the repository, may be impossible to check.
- List the combinations that were not checked.
- Do not treat measurements from a loaded environment as final values.

## Risks that need approval

- Removing a public API or changing its meaning.
- Dropping supported versions.
- Publishing a package.
- Changing the license.
- Adding scripts that run at install time.
