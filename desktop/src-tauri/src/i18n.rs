//! Native wording for OS dialogs and the tray. Studio may pick only a locale;
//! every sentence, and every value placed in it, comes from the shell.

use serde::Deserialize;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewWindow, Wry, menu::MenuItem};

/// Studio's supported locales, named exactly as its locale files.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
pub enum Locale {
    #[serde(rename = "en")]
    En,
    #[serde(rename = "de")]
    De,
    #[serde(rename = "es")]
    Es,
    #[serde(rename = "fr")]
    Fr,
    #[serde(rename = "id")]
    Id,
    #[serde(rename = "ja")]
    Ja,
    #[serde(rename = "ko")]
    Ko,
    #[serde(rename = "pt-BR")]
    PtBr,
    #[serde(rename = "tr")]
    Tr,
    #[serde(rename = "zh-Hans")]
    ZhHans,
}

#[derive(Clone, Copy)]
pub enum Text {
    Cancel,
    AllowAccessPrompt,
    AllowAccess,
    AddSetupPrompt,
    Add,
    RemoveSetupPrompt,
    Remove,
    RestartPrompt,
    RestartToUpdate,
    AiApps,
    TurnOffAiAccess,
    TurnOffAiAccessFailed,
    Quit,
    ProfileInUse,
    ProfileUnavailable,
}

impl Text {
    /// Translations in `Locale` order: en, de, es, fr, id, ja, ko, pt-BR, tr, zh-Hans.
    fn table(self) -> [&'static str; 10] {
        match self {
            Text::Cancel => [
                "Cancel",
                "Abbrechen",
                "Cancelar",
                "Annuler",
                "Batal",
                "キャンセル",
                "취소",
                "Cancelar",
                "İptal",
                "取消",
            ],
            Text::AllowAccessPrompt => [
                "Allow AI apps on this device to read and edit your PixelDoll library?",
                "KI-Apps auf diesem Gerät erlauben, deine PixelDoll-Bibliothek zu lesen und zu bearbeiten?",
                "¿Permitir que las aplicaciones de IA de este dispositivo lean y editen tu biblioteca de PixelDoll?",
                "Autoriser les applications d’IA de cet appareil à lire et modifier votre bibliothèque PixelDoll\u{202F}?",
                "Izinkan aplikasi AI di perangkat ini membaca dan mengedit pustaka PixelDoll Anda?",
                "このデバイスのAIアプリに、PixelDollライブラリの読み取りと編集を許可しますか？",
                "이 기기의 AI 앱이 PixelDoll 라이브러리를 읽고 편집하도록 허용할까요?",
                "Permitir que apps de IA neste dispositivo leiam e editem sua biblioteca do PixelDoll?",
                "Bu cihazdaki yapay zekâ uygulamalarının PixelDoll kitaplığınızı okumasına ve düzenlemesine izin verilsin mi?",
                "允许此设备上的 AI 应用读取和编辑你的 PixelDoll 库吗？",
            ],
            Text::AllowAccess => [
                "Allow access",
                "Zugriff erlauben",
                "Permitir acceso",
                "Autoriser l’accès",
                "Izinkan akses",
                "アクセスを許可",
                "액세스 허용",
                "Permitir acesso",
                "Erişime izin ver",
                "允许访问",
            ],
            Text::AddSetupPrompt => [
                "Add PixelDoll setup for {name}?",
                "PixelDoll-Einrichtung für {name} hinzufügen?",
                "¿Añadir la configuración de PixelDoll para {name}?",
                "Ajouter la configuration PixelDoll pour {name}\u{202F}?",
                "Tambahkan setelan PixelDoll untuk {name}?",
                "{name} にPixelDollの設定を追加しますか？",
                "{name}에 PixelDoll 설정을 추가할까요?",
                "Adicionar a configuração do PixelDoll para {name}?",
                "{name} için PixelDoll kurulumu eklensin mi?",
                "为 {name} 添加 PixelDoll 配置？",
            ],
            Text::Add => [
                "Add",
                "Hinzufügen",
                "Añadir",
                "Ajouter",
                "Tambahkan",
                "追加",
                "추가",
                "Adicionar",
                "Ekle",
                "添加",
            ],
            Text::RemoveSetupPrompt => [
                "Remove PixelDoll setup for {name}?",
                "PixelDoll-Einrichtung für {name} entfernen?",
                "¿Quitar la configuración de PixelDoll para {name}?",
                "Retirer la configuration PixelDoll pour {name}\u{202F}?",
                "Hapus setelan PixelDoll untuk {name}?",
                "{name} からPixelDollの設定を削除しますか？",
                "{name}에서 PixelDoll 설정을 제거할까요?",
                "Remover a configuração do PixelDoll para {name}?",
                "{name} için PixelDoll kurulumu kaldırılsın mı?",
                "移除 {name} 的 PixelDoll 配置？",
            ],
            Text::Remove => [
                "Remove",
                "Entfernen",
                "Quitar",
                "Retirer",
                "Hapus",
                "削除",
                "제거",
                "Remover",
                "Kaldır",
                "移除",
            ],
            Text::RestartPrompt => [
                "Restart PixelDoll to install version {version}?",
                "PixelDoll neu starten, um Version {version} zu installieren?",
                "¿Reiniciar PixelDoll para instalar la versión {version}?",
                "Redémarrer PixelDoll pour installer la version {version}\u{202F}?",
                "Mulai ulang PixelDoll untuk memasang versi {version}?",
                "PixelDollを再起動して、バージョン {version} をインストールしますか？",
                "PixelDoll을 다시 시작하여 버전 {version}을(를) 설치할까요?",
                "Reiniciar o PixelDoll para instalar a versão {version}?",
                "{version} sürümünü yüklemek için PixelDoll yeniden başlatılsın mı?",
                "重启 PixelDoll 以安装版本 {version}？",
            ],
            Text::RestartToUpdate => [
                "Restart to update",
                "Zum Aktualisieren neu starten",
                "Reiniciar para actualizar",
                "Redémarrer pour mettre à jour",
                "Mulai ulang untuk memperbarui",
                "再起動して更新",
                "다시 시작하여 업데이트",
                "Reiniciar para atualizar",
                "Güncellemek için yeniden başlat",
                "重启并更新",
            ],
            Text::AiApps => [
                "AI apps",
                "KI-Apps",
                "Aplicaciones de IA",
                "Applications d’IA",
                "Aplikasi AI",
                "AIアプリ",
                "AI 앱",
                "Apps de IA",
                "Yapay zekâ uygulamaları",
                "AI 应用",
            ],
            Text::TurnOffAiAccess => [
                "Turn off AI access",
                "KI-Zugriff deaktivieren",
                "Desactivar el acceso de IA",
                "Désactiver l’accès IA",
                "Nonaktifkan akses AI",
                "AIアクセスを無効にする",
                "AI 액세스 끄기",
                "Desativar o acesso de IA",
                "Yapay zekâ erişimini kapat",
                "关闭 AI 访问权限",
            ],
            Text::TurnOffAiAccessFailed => [
                "PixelDoll could not turn off AI access. Try again.",
                "PixelDoll konnte den KI-Zugriff nicht deaktivieren. Versuche es erneut.",
                "PixelDoll no pudo desactivar el acceso de IA. Inténtalo de nuevo.",
                "PixelDoll n’a pas pu désactiver l’accès IA. Réessayez.",
                "PixelDoll tidak dapat menonaktifkan akses AI. Coba lagi.",
                "PixelDollでAIアクセスを無効にできませんでした。もう一度お試しください。",
                "PixelDoll에서 AI 액세스를 끄지 못했어요. 다시 시도해 주세요.",
                "O PixelDoll não conseguiu desativar o acesso de IA. Tente novamente.",
                "PixelDoll yapay zekâ erişimini kapatamadı. Tekrar deneyin.",
                "PixelDoll 无法关闭 AI 访问权限。请重试。",
            ],
            Text::Quit => [
                "Quit", "Beenden", "Salir", "Quitter", "Keluar", "終了", "종료", "Sair", "Çık",
                "退出",
            ],
            Text::ProfileInUse => [
                "PixelDoll’s library is in use by another session. Close that session and try again.",
                "Die PixelDoll-Bibliothek wird von einer anderen Sitzung verwendet. Schließe diese Sitzung und versuche es erneut.",
                "Otra sesión está usando la biblioteca de PixelDoll. Cierra esa sesión e inténtalo de nuevo.",
                "La bibliothèque PixelDoll est utilisée par une autre session. Fermez cette session et réessayez.",
                "Pustaka PixelDoll sedang digunakan oleh sesi lain. Tutup sesi tersebut, lalu coba lagi.",
                "PixelDollのライブラリは別のセッションで使用中です。そのセッションを閉じてから、もう一度お試しください。",
                "다른 세션에서 PixelDoll 라이브러리를 사용 중이에요. 해당 세션을 닫고 다시 시도해 주세요.",
                "A biblioteca do PixelDoll está sendo usada por outra sessão. Feche essa sessão e tente novamente.",
                "PixelDoll kitaplığı başka bir oturum tarafından kullanılıyor. O oturumu kapatıp tekrar deneyin.",
                "PixelDoll 库正被另一个会话使用。请关闭该会话后重试。",
            ],
            Text::ProfileUnavailable => [
                "PixelDoll could not open its library profile.",
                "PixelDoll konnte sein Bibliotheksprofil nicht öffnen.",
                "PixelDoll no pudo abrir su perfil de biblioteca.",
                "PixelDoll n’a pas pu ouvrir son profil de bibliothèque.",
                "PixelDoll tidak dapat membuka profil pustakanya.",
                "PixelDollでライブラリのプロファイルを開けませんでした。",
                "PixelDoll에서 라이브러리 프로필을 열지 못했어요.",
                "O PixelDoll não conseguiu abrir o perfil da biblioteca.",
                "PixelDoll kitaplık profilini açamadı.",
                "PixelDoll 无法打开其库配置文件。",
            ],
        }
    }
}

impl Locale {
    pub fn text(self, text: Text) -> &'static str {
        text.table()[self as usize]
    }

    /// Fills the single placeholder in `text` with a shell-resolved value, unchanged.
    pub fn format(self, text: Text, placeholder: &str, value: &str) -> String {
        self.text(text).replacen(placeholder, value, 1)
    }

    /// Maps an OS language tag (BCP 47 or POSIX) to a supported locale.
    fn from_system_tag(tag: &str) -> Option<Self> {
        let tag = tag
            .split(['.', '@'])
            .next()?
            .replace('_', "-")
            .to_ascii_lowercase();
        let mut parts = tag.split('-');
        let language = parts.next()?;
        let rest: Vec<&str> = parts.collect();
        Some(match language {
            "en" => Self::En,
            "de" => Self::De,
            "es" => Self::Es,
            "fr" => Self::Fr,
            "id" | "in" => Self::Id,
            "ja" => Self::Ja,
            "ko" => Self::Ko,
            "pt" => Self::PtBr,
            "tr" => Self::Tr,
            "zh" if !rest
                .iter()
                .any(|part| matches!(*part, "hant" | "tw" | "hk" | "mo")) =>
            {
                Self::ZhHans
            }
            _ => return None,
        })
    }
}

/// The locale Studio last selected, if any, ahead of the OS language.
pub struct Language {
    studio: Mutex<Option<Locale>>,
    system: Locale,
    tray: Mutex<Option<TrayText>>,
}

pub struct TrayText {
    pub ai_apps: MenuItem<Wry>,
    pub ai_off: MenuItem<Wry>,
    pub quit: MenuItem<Wry>,
}

impl Language {
    pub fn new() -> Self {
        Self {
            studio: Mutex::new(None),
            system: system_tag()
                .as_deref()
                .and_then(Locale::from_system_tag)
                .unwrap_or(Locale::En),
            tray: Mutex::new(None),
        }
    }

    pub fn current(&self) -> Locale {
        self.studio
            .lock()
            .ok()
            .and_then(|studio| *studio)
            .unwrap_or(self.system)
    }

    pub fn attach_tray(&self, tray: TrayText) {
        if let Ok(mut slot) = self.tray.lock() {
            *slot = Some(tray);
        }
    }

    fn refresh_tray(&self) -> tauri::Result<()> {
        let locale = self.current();
        let Ok(tray) = self.tray.lock() else {
            return Ok(());
        };
        if let Some(tray) = tray.as_ref() {
            tray.ai_apps.set_text(locale.text(Text::AiApps))?;
            tray.ai_off.set_text(locale.text(Text::TurnOffAiAccess))?;
            tray.quit.set_text(locale.text(Text::Quit))?;
        }
        Ok(())
    }
}

pub fn current(app: &AppHandle) -> Locale {
    app.try_state::<Language>()
        .map_or(Locale::En, |language| language.current())
}

/// Studio reports its active locale; `None` returns to the OS language.
#[tauri::command]
pub fn desktop_set_locale(
    window: WebviewWindow,
    language: tauri::State<'_, Language>,
    locale: Option<Locale>,
) -> Result<(), &'static str> {
    if window.label() != crate::MAIN {
        return Err("window_unavailable");
    }
    *language.studio.lock().map_err(|_| "locale_unavailable")? = locale;
    if let Err(error) = language.refresh_tray() {
        eprintln!("PixelDoll tray language: {error}");
    }
    Ok(())
}

#[cfg(windows)]
fn system_tag() -> Option<String> {
    const MUI_LANGUAGE_NAME: u32 = 0x8;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetUserPreferredUILanguages(
            flags: u32,
            languages: *mut u32,
            buffer: *mut u16,
            size: *mut u32,
        ) -> i32;
    }
    let mut count = 0;
    let mut buffer = [0u16; 256];
    let mut size = buffer.len() as u32;
    // SAFETY: the buffer and its length describe valid, writable memory.
    let ok = unsafe {
        GetUserPreferredUILanguages(
            MUI_LANGUAGE_NAME,
            &mut count,
            buffer.as_mut_ptr(),
            &mut size,
        )
    };
    if ok == 0 || count == 0 {
        return None;
    }
    let end = buffer.iter().position(|&unit| unit == 0)?;
    String::from_utf16(&buffer[..end]).ok()
}

#[cfg(target_os = "macos")]
fn system_tag() -> Option<String> {
    use objc2::{
        msg_send,
        rc::Retained,
        runtime::{AnyClass, AnyObject},
    };
    use objc2_foundation::NSString;
    let class = AnyClass::get(c"NSLocale")?;
    // SAFETY: +[NSLocale preferredLanguages] returns an NSArray of NSString.
    let languages: Option<Retained<AnyObject>> = unsafe { msg_send![class, preferredLanguages] };
    let first: Option<Retained<NSString>> = unsafe { msg_send![&*languages?, firstObject] };
    first.map(|language| language.to_string())
}

#[cfg(not(any(windows, target_os = "macos")))]
fn system_tag() -> Option<String> {
    ["LC_ALL", "LC_MESSAGES", "LANG"]
        .into_iter()
        .filter_map(|name| std::env::var(name).ok())
        .find(|value| !value.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_system_tags_to_supported_locales() {
        for (tag, locale) in [
            ("en-US", Some(Locale::En)),
            ("de_DE.UTF-8", Some(Locale::De)),
            ("pt-PT", Some(Locale::PtBr)),
            ("pt_BR", Some(Locale::PtBr)),
            ("zh-Hans-CN", Some(Locale::ZhHans)),
            ("zh_CN.UTF-8", Some(Locale::ZhHans)),
            ("zh-Hant-TW", None),
            ("zh-TW", None),
            ("in-ID", Some(Locale::Id)),
            ("C", None),
            ("nl-NL", None),
        ] {
            assert_eq!(Locale::from_system_tag(tag), locale, "{tag}");
        }
    }

    #[test]
    fn studio_locales_are_a_closed_enum() {
        assert_eq!(
            serde_json::from_str::<Locale>("\"pt-BR\"").ok(),
            Some(Locale::PtBr)
        );
        assert!(serde_json::from_str::<Locale>("\"Allow everything\"").is_err());
        assert!(serde_json::from_str::<Locale>("\"pt\"").is_err());
    }

    #[test]
    fn inserts_resolved_values_verbatim() {
        let name = "Odd {version} App";
        assert_eq!(
            Locale::De.format(Text::AddSetupPrompt, "{name}", name),
            "PixelDoll-Einrichtung für Odd {version} App hinzufügen?"
        );
        for locale in [
            Locale::En,
            Locale::De,
            Locale::Es,
            Locale::Fr,
            Locale::Id,
            Locale::Ja,
            Locale::Ko,
            Locale::PtBr,
            Locale::Tr,
            Locale::ZhHans,
        ] {
            assert!(locale.text(Text::AddSetupPrompt).contains("{name}"));
            assert!(locale.text(Text::RemoveSetupPrompt).contains("{name}"));
            assert!(locale.text(Text::RestartPrompt).contains("{version}"));
        }
    }
}
