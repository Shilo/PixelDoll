import { expect, test } from 'vitest';
import { downloadFilename, exportZipFilename } from '../../src/lib/export/download-filename.ts';

test('download filenames keep readable Unicode names within portable filesystem limits', () => {
	expect(downloadFilename(['Jorge', 'Calça 東京'], '.pixeldoll.zip')).toBe(
		'Jorge - Calça 東京.pixeldoll.zip'
	);
	expect(downloadFilename(['A<>:"/\\|?*B\u0000\u001f\u007f.  '], '.png')).toBe('AB.png');
	expect(downloadFilename(['cOn.txt'], '.pixeldoll.zip')).toBe('_cOn.txt.pixeldoll.zip');
	expect(downloadFilename(['LPT² .txt'], '.png')).toBe('_LPT² .txt.png');
	expect(downloadFilename(['Jorge', '...'], '.pixeldoll.zip')).toBe('Jorge - _.pixeldoll.zip');

	const long = downloadFilename(['😀'.repeat(100), '帽'.repeat(100)], '-fg.png');
	expect(long).toMatch(/^😀+ - 帽+-fg\.png$/u);
	expect(new TextEncoder().encode(long).length).toBeLessThanOrEqual(255);
});

test('export ZIP filenames distinguish explicit engine exports and recovered artwork', () => {
	expect(exportZipFilename(['Knight'], false, 'godot')).toBe('Knight-godot.pixeldoll.zip');
	expect(exportZipFilename(['Knight'], false, 'generic')).toBe('Knight-generic.pixeldoll.zip');
	expect(exportZipFilename(['Knight'], false)).toBe('Knight.pixeldoll.zip');
	expect(exportZipFilename(['Knight'], true, 'godot')).toBe('Knight-recovered-artwork.zip');
});
