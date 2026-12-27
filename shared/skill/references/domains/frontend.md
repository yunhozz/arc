# Frontend guide

This guide adds to ARC rules and relaxes none of them.

## Applies to

Web, app and terminal screens: layout, components, interaction, client state and navigation. The UI rules still apply in full: declare the changed screens as `uiSurfaces`, and ARC supplies the UI skills and checks the UI evidence. This guide does not replace or repeat those skills. For game menus and the HUD, use the game guide.

## Settle in design

- The screens and user flows that change.
- The loading, empty, error and success states.
- Supported browsers, devices, terminals and screen sizes.
- The existing design system, components and tokens to reuse.
- Keyboard use, focus order, contrast and screen reader support.
- Where state lives, and how it stays in step with the server.
- Languages, text length and text direction.
- Points that the user judges, such as visual taste.

## Checks and evidence

- Component or interaction tests based on what the user sees and does.
- Captures of the changed screens at the agreed sizes and states.
- A keyboard-only run through the changed flow.
- An accessibility check, with the tool and its limits recorded.
- Console errors and failed requests seen during the run.

## Hard to test first

- Visual layout and styling.
- Animation and the feel of interaction.
- Separate state and display logic from rendering and test them first.
- Settle the rest as reference captures and points for the user to check.

This creates no new TDD exemption; only the existing exemptions apply.

## Environment limits

- Real devices, some browsers, screen readers or a login may be unavailable.
- Do not report an emulated screen size as a check on a real device.
- Mark screens shown with mocked data as such.

## Risks that need approval

- Replacing the design system, UI framework or state library.
- Removing or moving an existing user flow.
- Dropping supported browsers, devices or accessibility support.
- Adding analytics, tracking or third-party scripts.
- Using fonts, icons or images with an unclear license.
