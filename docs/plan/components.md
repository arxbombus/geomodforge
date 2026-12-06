---

type: Plan
title: Components package
description: Shared Solid components, game styling, primitives, focus and accessibility.
status: draft
---

# Components package

Publish `@geoplanetical-modkit/components` for reusable Solid UI. Give authors working game-styled controls with native HTML semantics. Allow them to bring their own UI or style reusable primitives themselves. Keep scenario behavior and simulation calls in the SDK and the consuming mod.

Start with a thin styled `Button` and `Input`, plus a headless `InputPrimitive` when shared field behavior warrants it. Use ordinary named exports from the component package. Drop-downs are a useful next case because keyboard navigation, focus and option state are worth sharing. Introduce headless primitives selectively. Components should forward normal props and refs, expose state and styles where customization is useful, and use standard labels, focus-visible states and disabled behavior.

```tsx
import { Button, InputPrimitive } from "@geoplanetical-modkit/components";

export default function TreasuryField(props: treasuryFieldProps) {
  return (
    <form onSubmit={props.submit}>
      <label for="treasuryAmount">Treasury amount in billions</label>
      <InputPrimitive
        id="treasuryAmount"
        type="number"
        value={props.amount()}
        onInput={props.onInput}
      />
      <Button type="submit">Set</Button>
    </form>
  );
}
```

Package the game-facing look as scoped styles and named theme tokens. Apply styles at the mount boundary, allow normal CSS or Tailwind within a mod, and specify how the component package makes its styles available inside a shadow root. Keep tokens stable as the game theme changes. Share the runtime with the SDK and dependent mods so Solid context and component identity are consistent. See [Shared JavaScript dependencies](shared-libraries.md).

## Input and focus are runtime behavior

The scratch runner uses an open Shadow DOM to scope mod styles. A key event seen outside it can report the host as its target. In the observed game build that hid the actual input from the global keyboard handler and caused `1` and `2` to change game speed. The scratch adapter now checks the event's composed path for editable fields. Keep this check in the host integration so plain inputs and third-party components benefit alongside the package controls. Preserve speed shortcuts in non-editing contexts. Scope overlay dismissal, focus restoration and keyboard ownership to the active mount.

Shadow roots are a useful CSS boundary, with real integration details for styling, focus and event handling. Use them where the needed isolation warrants it and benchmark mount and update costs in-game. The existing renderer can also host scoped DOM directly where that better fits the native UI. Verify plain input, primitive input, styled input and a keyboard-operable dropdown inside a game page.
