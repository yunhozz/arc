# Embedded guide

This guide adds to ARC rules and relaxes none of them.

## Applies to

Firmware, drivers, boards, sensors and robots.

## Settle in design

- The board and its revision number.
- The toolchain version.
- Pins and peripherals.
- Timing constraints.
- Memory and power limits.
- Communication protocols.
- The safe state on failure.
- The recovery method.

## Checks and evidence

- Host tests with hardware access separated out.
- A cross-build for the target.
- Sizes from the map file.
- Simulator runs.
- Hardware checks recorded together with the board, firmware hash and logs.

## Hard to test first

- Interrupts.
- Real timing.
- Analog signals.
- Test state calculations and protocol parsing first, and write the hardware check procedure in advance.

This creates no new TDD exemption; only the existing exemptions apply.

## Environment limits

- The hardware, a debugger or a serial port may be unavailable.
- Do not report simulator results as results from real hardware.
- Record a hardware check as run by the user or as unverified.

## Risks that need approval

- Flashing a device.
- Changing the bootloader or fuses.
- Driving motors, high voltage or heat-producing devices.
- Transmitting by radio.
- Disabling safety devices.
