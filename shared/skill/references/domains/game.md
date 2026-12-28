# Game guide

This guide adds to ARC rules and relaxes none of them.

## Applies to

Game rules, engine scenes, rendering, assets and frame timing. Menus and the HUD also follow the UI rules.

## Settle in design

- The engine and its exact version.
- Target platforms and input devices.
- Whether the timestep is fixed.
- The random seed.
- Compatibility of saved data.
- The target frame time and the scene where it is measured.
- Points that the user judges, such as "fun".

## Checks and evidence

- The engine's headless mode and test tools.
- Unit tests of the rules without a screen.
- Captures of chosen scenes at chosen moments.
- A comparison of reruns with the same seed and input.
- Frame times recorded together with the device and scene.

## Hard to test first

- Shaders.
- Animation.
- The feel of the controls.
- Separate rules and state calculations from rendering and test them first.
- Settle the rest as reference captures and points for the user to check.

This creates no new TDD exemption; only the existing exemptions apply.

## Environment limits

- A GPU, the editor GUI, an engine license or console hardware may be unavailable.
- Do not report software-rendered results as the performance of a real device.

## Risks that need approval

- Upgrading the engine version.
- Reimporting assets in bulk.
- Changing the save format.
- Using assets with an unclear license.
- Using paid assets or services.
