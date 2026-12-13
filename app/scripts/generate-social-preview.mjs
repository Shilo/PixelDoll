// Compose the share card from the approved wordmark and the demo's south-facing walk frames.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const body = 'body/base';
const vest = 'torso_inner/vest_leather';
const cape = 'back/cape_red';
const hair = 'hair/hair_brown';

function outfit(x, frame, layers) {
	const sprites = layers.map((layer) => `fixtures/s2/layers/${layer}/main/walk.png`);
	return [
		'(',
		...sprites,
		'-background',
		'none',
		'-flatten',
		'-crop',
		`64x64+${64 * frame}+0`,
		'+repage',
		'-sample',
		'384x384',
		')',
		'-geometry',
		`+${x - 192}+200`,
		'-composite'
	];
}

execFileSync(
	'magick',
	[
		'worlds/obsidian-stage.png',
		'-resize',
		'1280x',
		'-gravity',
		'NorthWest',
		'-crop',
		'1280x640+0+32',
		'+repage',
		'(',
		'-size',
		'1280x640',
		'xc:none',
		'-fill',
		'#090607c0',
		'-draw',
		'ellipse 316,577 105,15 0,360 ellipse 640,577 105,15 0,360 ellipse 964,577 105,15 0,360',
		'-blur',
		'0x8',
		')',
		'-composite',
		...outfit(316, 1, [body, hair]),
		...outfit(640, 0, [cape, body, vest, 'head/helmet_steel']),
		...outfit(964, 0, [cape, body, vest, hair, 'head/hat_wizard']),
		'(',
		'-background',
		'none',
		'-density',
		'288',
		'brand/inline.svg',
		'-resize',
		'620x',
		')',
		'-geometry',
		'+330+44',
		'-composite',
		'-strip',
		'-depth',
		'8',
		'PNG24:og.png'
	],
	{ cwd: fileURLToPath(new URL('../public/', import.meta.url)) }
);
