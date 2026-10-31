"""Push-to-talk trigger: a keyboard key or a side mouse button, held while speaking. See doc/voice.md.

voice.pushToTalkKey:
  "mouse"   either side mouse button
  "mouse4"  the back side button (XButton1)
  "mouse5"  the forward side button (XButton2)
  anything else is a keyboard key name for the `keyboard` package ("v", "caps lock", ...)
"""

MOUSE_BUTTONS = {"mouse": ("x1", "x2"), "mouse4": ("x1",), "mouse5": ("x2",)}


def mouse_buttons(key):
    """The pynput button names a pushToTalkKey stands for, or None when it is a keyboard key."""
    return MOUSE_BUTTONS.get(key.strip().lower())


def describe(key):
    names = {"mouse": "a side mouse button", "mouse4": "the back side mouse button",
             "mouse5": "the forward side mouse button"}
    return names.get(key.strip().lower(), f"'{key.upper()}'")


def start(key, on_down, on_up):
    """Calls on_down() when the trigger is pressed and on_up() when it is released (hook thread)."""
    buttons = mouse_buttons(key)
    if buttons is None:
        import keyboard
        keyboard.on_press_key(key, lambda _event: on_down())
        keyboard.on_release_key(key, lambda _event: on_up())
        return

    from pynput import mouse
    held = HeldButtons(buttons, on_down, on_up)
    # Doesn't swallow the clicks: the game still sees them (side buttons are unbound in Minecraft by default).
    mouse.Listener(on_click=lambda _x, _y, button, pressed, *_: held.click(button.name, pressed)).start()


class HeldButtons:
    """With "mouse" both side buttons count: recording lasts while either of them is held."""

    def __init__(self, buttons, on_down, on_up):
        self.buttons = buttons
        self.on_down = on_down
        self.on_up = on_up
        self.held = set()

    def click(self, name, pressed):
        if name not in self.buttons:
            return
        if pressed:
            if not self.held:
                self.on_down()
            self.held.add(name)
        elif name in self.held:
            self.held.discard(name)
            if not self.held:
                self.on_up()
