"""Drives PixelDoll's real Linux interface through AT-SPI, as a person's clicks would. Run inside the same X display and
D-Bus session as PixelDoll:
    python3 -I desktop/test/ui-linux.py <command> [name]
Commands (each prints JSON and exits 1 with a message when its target is missing):
    windows        PixelDoll's showing frames: [{"title": ...}].
    press <name>   Activates the first element named <name> (button, switch, check box, menu item, link).
    names          Every named element, for a failure report.
"""

import json
import sys

import pyatspi

ACTIONABLE = {"click", "press", "activate", "toggle", "jump"}


def application():
    desktop = pyatspi.Registry.getDesktop(0)
    for index in range(desktop.childCount):
        app = desktop.getChildAtIndex(index)
        if app is not None and (app.name or "").lower() in ("pixeldoll", "pixeldoll desktop"):
            return app
    raise SystemExit("PixelDoll is not on the accessibility bus.")


def walk(node, depth=0):
    if node is None or depth > 60:
        return
    yield node
    for index in range(node.childCount):
        try:
            child = node.getChildAtIndex(index)
        except Exception:
            continue
        yield from walk(child, depth + 1)


def showing(node):
    try:
        return node.getState().contains(pyatspi.STATE_SHOWING)
    except Exception:
        return False


def main(argv):
    command, name = (argv + [None])[:2]
    app = application()
    if command == "windows":
        # Top-level windows only, and any error reading one fails the command: a test that proves no window shows
        # must not count an unreadable window as hidden.
        windows = [app.getChildAtIndex(index) for index in range(app.childCount)]
        if None in windows:
            raise SystemExit(f"Top-level window {windows.index(None)} of {len(windows)} could not be read.")
        return [
            {"title": window.name}
            for window in windows
            if window.getRoleName() in ("frame", "dialog", "alert") and window.getState().contains(pyatspi.STATE_SHOWING)
        ]
    if command == "names":
        return [f"{node.getRoleName()} {node.name}" for node in walk(app) if node.name]
    if command == "press":
        found = []
        candidates = []
        for node in walk(app):
            if node.name != name or not showing(node):
                continue
            try:
                action = node.queryAction()
            except NotImplementedError:
                found.append(f"{node.getRoleName()} without actions")
                continue
            actions = [action.getName(index) for index in range(action.nActions)]
            found.append(f"{node.getRoleName()} {actions}")
            if actions:
                candidates.append((node, action, actions))
        # A control offering one of the usual actions wins over a same-named element that merely has some action.
        # WebKitGTK names a button's action "click" and a popup button's (a combo box) something else, so any action
        # serves when no candidate offers a usual one.
        for usual in (True, False):
            for node, action, actions in candidates:
                chosen = next((index for index, label in enumerate(actions) if label in ACTIONABLE), None)
                if usual and chosen is None:
                    continue
                chosen = chosen or 0
                # Read before acting: the pressed control may be replaced at once.
                role = node.getRoleName()
                action.doAction(chosen)
                return {"pressed": name, "role": role, "action": actions[chosen]}
        raise SystemExit(f"No actionable element named {json.dumps(name)}: {found}.")
    raise SystemExit(f"Unknown command {command}.")


if __name__ == "__main__":
    print(json.dumps(main(sys.argv[1:])))
