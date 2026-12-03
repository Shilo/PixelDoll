import { mount } from 'svelte';
import { getLocale } from 'svelte-whisper';
import '@shilo/bronze-ui/style.css';
import { desktopText, setupDesktopI18n } from '../locales/desktop/index.ts';
import AiSettingsWindow from './ui/AiSettingsWindow.svelte';

await setupDesktopI18n();
document.documentElement.lang = getLocale() || 'en';
document.title = desktopText('aiApps');
mount(AiSettingsWindow, { target: document.body });
