import { addDictionary, getLocale, init } from 'svelte-whisper';
import en from './en.json';

type Key = keyof typeof en;
type Dictionary = Partial<Record<Key, string>>;
const dictionaries = import.meta.glob<Dictionary>('./*.json', { eager: true, import: 'default' });

export function setupDesktopI18n() {
	for (const [path, dictionary] of Object.entries(dictionaries))
		addDictionary(path.slice(2, -5), dictionary);
	return init({ fallback: 'en' });
}

export function desktopText(key: Key, values?: Record<string, string>): string {
	const locale = getLocale();
	const dictionary = dictionaries[`./${locale}.json`];
	const message = dictionary?.[key] ?? en[key];
	return values
		? message.replace(/\{(\w+)\}/g, (token, name: string) => values[name] ?? token)
		: message;
}
