import { getLocale } from 'svelte-whisper';
import en from './en.json';

type Key = keyof typeof en;
type Dictionary = Partial<Record<Key, string>>;
const dictionaries = import.meta.glob<Dictionary>('./*.json', { eager: true, import: 'default' });

export function desktopText(key: Key, values?: Record<string, string>): string {
	const locale = getLocale();
	const dictionary = dictionaries[`./${locale}.json`];
	const message = dictionary?.[key] ?? en[key];
	return values
		? message.replace(/\{(\w+)\}/g, (token, name: string) => values[name] ?? token)
		: message;
}
