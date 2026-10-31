import unittest

from push_to_talk import HeldButtons, mouse_buttons


class MouseButtonsTest(unittest.TestCase):
    def test_side_buttons(self):
        self.assertEqual(mouse_buttons("mouse"), ("x1", "x2"))
        self.assertEqual(mouse_buttons("Mouse4"), ("x1",))
        self.assertEqual(mouse_buttons("mouse5"), ("x2",))

    def test_keyboard_keys(self):
        self.assertIsNone(mouse_buttons("v"))
        self.assertIsNone(mouse_buttons("caps lock"))


class HeldButtonsTest(unittest.TestCase):
    def setUp(self):
        self.events = []
        self.held = HeldButtons(("x1", "x2"), lambda: self.events.append("down"), lambda: self.events.append("up"))

    def test_press_and_release(self):
        self.held.click("x1", True)
        self.held.click("x1", False)
        self.assertEqual(self.events, ["down", "up"])

    def test_both_buttons_overlap_as_one_recording(self):
        self.held.click("x1", True)
        self.held.click("x2", True)
        self.held.click("x1", False)
        self.assertEqual(self.events, ["down"])
        self.held.click("x2", False)
        self.assertEqual(self.events, ["down", "up"])

    def test_other_buttons_ignored(self):
        self.held.click("left", True)
        self.held.click("left", False)
        self.assertEqual(self.events, [])

    def test_only_the_configured_button(self):
        events = []
        held = HeldButtons(("x2",), lambda: events.append("down"), lambda: events.append("up"))
        held.click("x1", True)
        held.click("x2", True)
        held.click("x2", False)
        self.assertEqual(events, ["down", "up"])

    def test_release_without_press_ignored(self):
        self.held.click("x2", False)
        self.assertEqual(self.events, [])


if __name__ == "__main__":
    unittest.main()
