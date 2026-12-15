// Drives PixelDoll's real Mac interface through the Accessibility API, as a person's clicks would. GitHub-hosted macOS
// runners grant Accessibility and System Events automation to osascript. Run with:
//   osascript -l JavaScript desktop/test/ui-macos.js <command> [name]
// Commands (each prints JSON and fails with a message when its target is missing):
//   windows              The process's visible windows: [{ title }].
//   press <name>         Presses the first element whose name, title, description or value is <name>, in any window.
//   menu <item>          Opens PixelDoll's menu bar extra (the tray) and chooses <item>.
//   names                Every named element in the windows, for a failure report.
function run(argv) {
	const [command, name] = argv;
	const events = Application('System Events');
	const process = events.processes.whose({ name: 'pixeldoll' });
	if (!process.length) throw new Error('PixelDoll is not running.');
	const app = process[0];
	const label = (element) => {
		for (const read of ['name', 'title', 'description', 'value']) {
			try {
				const value = element[read]();
				if (typeof value === 'string' && value) return value;
			} catch {}
		}
		return '';
	};
	const elements = () => app.windows().flatMap((window) => [window, ...window.entireContents()]);
	if (command === 'windows') return JSON.stringify(app.windows().map((window) => ({ title: label(window) })));
	if (command === 'names')
		return JSON.stringify(elements().map((element) => `${element.role()} ${label(element)}`).filter((line) => !line.endsWith(' ')));
	if (command === 'press') {
		const target = elements().find((element) => label(element) === name);
		if (!target) throw new Error(`No element named ${JSON.stringify(name)}.`);
		// Read before pressing: a pressed control may be replaced at once (Add becomes Added), and a failed read after a
		// successful press would make the caller press again.
		const role = target.role();
		const press = target.actions().find((action) => action.name() === 'AXPress');
		if (press) press.perform();
		else target.click();
		return JSON.stringify({ pressed: name, role });
	}
	if (command === 'menu') {
		const bars = app.menuBars();
		if (bars.length < 2)
			throw new Error(`PixelDoll shows no menu bar extra (${bars.length} menu bars).`);
		const extras = bars[1].menuBarItems();
		if (!extras.length) throw new Error('PixelDoll\'s menu bar extra has no item.');
		const extra = extras[0];
		// The tray opens Studio on a left click and its menu on a right click, which System Events cannot send, so a
		// real right click is posted at the icon's center.
		const [x, y] = extra.position();
		const [width, height] = extra.size();
		ObjC.import('CoreGraphics');
		const point = $.CGPointMake(x + width / 2, y + height / 2);
		for (const type of [$.kCGEventRightMouseDown, $.kCGEventRightMouseUp]) {
			$.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, type, point, $.kCGMouseButtonRight));
			delay(0.05);
		}
		let menus = [];
		let processMenus;
		for (let tries = 0; tries < 20 && !menus.length; tries++) {
			delay(0.25);
			menus = extra.menus();
			// A menu popped up for a status item may hang from the process rather than the item.
			if (!menus.length) try { menus = app.menus(); } catch (error) { processMenus = error; }
		}
		if (!menus.length) throw new Error(`Right-clicking PixelDoll's menu bar extra opened no menu${processMenus ? ` (process menus: ${processMenus})` : ''}.`);
		const items = menus[0].menuItems();
		const item = items.find((entry) => label(entry) === name);
		if (!item) {
			events.keyCode(53);
			throw new Error(`The PixelDoll menu has no ${JSON.stringify(name)}: ${JSON.stringify(items.map(label))}.`);
		}
		item.click();
		return JSON.stringify({ chose: name });
	}
	throw new Error(`Unknown command ${command}.`);
}
