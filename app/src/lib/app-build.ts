import { repository } from './repository.ts';

export const appName = 'PixelDoll';
export const appVersion = __APP_VERSION__;
export const appCommitUrl = /^[a-f0-9]{7,40}$/i.test(__APP_COMMIT__)
	? `${repository}/commit/${__APP_COMMIT__}`
	: undefined;

export const pixifulSourceUrl = () =>
	`https://github.com/Shilo/pixiful/commit/${__PIXIFUL_COMMIT__}`;
