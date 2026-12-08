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
    AiApps,
    TurnOffAiAccess,
    TurnOffAiAccessFailed,
    Quit,
    QuitAnyway,
    KeepOpen,
    CloseBusy,
    CloseUnconfirmed,
    ProfileInUse,
    ProfileUnavailable,
    LinkEnded,
}

impl Text {
    /// Translations in `Locale` order: en, de, es, fr, id, ja, ko, pt-BR, tr, zh-Hans.
    fn table(self) -> [&'static str; 10] {
        match self {
            Text::AiApps => [
                "AI apps",
                "KI-Apps",
                "Aplicaciones de IA",
                "Applications d’IA",
                "Aplikasi AI",
                "AI アプリ",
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
            Text::QuitAnyway => [
                "Quit anyway",
                "Trotzdem beenden",
                "Salir de todos modos",
                "Quitter quand même",
                "Tetap keluar",
                "このまま終了",
                "그래도 종료",
                "Sair mesmo assim",
                "Yine de çık",
                "仍然退出",
            ],
            Text::KeepOpen => [
                "Keep open",
                "Geöffnet lassen",
                "Mantener abierto",
                "Laisser ouvert",
                "Tetap buka",
                "開いたままにする",
                "열어 두기",
                "Manter aberto",
                "Açık tut",
                "保持打开",
            ],
            Text::CloseBusy => [
                "PixelDoll is still working or has changes that are not saved yet. If you quit now, those changes may be lost. Requests already sent to PixelLab keep running, and PixelDoll checks on them the next time it opens.",
                "PixelDoll arbeitet noch oder hat Änderungen, die noch nicht gespeichert sind. Wenn du jetzt beendest, können diese Änderungen verloren gehen. Bereits an PixelLab gesendete Anfragen laufen weiter, und PixelDoll prüft sie beim nächsten Öffnen.",
                "PixelDoll sigue trabajando o tiene cambios que aún no se han guardado. Si sales ahora, esos cambios podrían perderse. Las solicitudes ya enviadas a PixelLab siguen en curso y PixelDoll las revisará la próxima vez que se abra.",
                "PixelDoll travaille encore ou a des modifications qui ne sont pas encore enregistrées. Si vous quittez maintenant, ces modifications peuvent être perdues. Les requêtes déjà envoyées à PixelLab continuent, et PixelDoll les vérifiera à sa prochaine ouverture.",
                "PixelDoll masih bekerja atau memiliki perubahan yang belum disimpan. Jika Anda keluar sekarang, perubahan tersebut mungkin hilang. Permintaan yang sudah dikirim ke PixelLab tetap berjalan, dan PixelDoll akan memeriksanya saat dibuka lagi.",
                "PixelDollはまだ処理中か、保存されていない変更があります。今終了すると、その変更が失われる可能性があります。PixelLabに送信済みのリクエストは処理が続き、次にPixelDollを開いたときに確認されます。",
                "PixelDoll이 아직 작업 중이거나 저장되지 않은 변경 사항이 있어요. 지금 종료하면 해당 변경 사항이 사라질 수 있어요. PixelLab에 이미 보낸 요청은 계속 진행되며, 다음에 PixelDoll을 열 때 확인해요.",
                "O PixelDoll ainda está trabalhando ou tem alterações que ainda não foram salvas. Se você sair agora, essas alterações podem ser perdidas. As solicitações já enviadas ao PixelLab continuam em andamento, e o PixelDoll as verificará na próxima vez que for aberto.",
                "PixelDoll hâlâ çalışıyor veya henüz kaydedilmemiş değişiklikler var. Şimdi çıkarsanız bu değişiklikler kaybolabilir. PixelLab'e gönderilmiş istekler çalışmaya devam eder ve PixelDoll bir sonraki açılışta bunları kontrol eder.",
                "PixelDoll 仍在处理中，或有尚未保存的更改。现在退出可能会丢失这些更改。已发送到 PixelLab 的请求会继续运行，PixelDoll 下次打开时会检查它们。",
            ],
            Text::CloseUnconfirmed => [
                "Studio did not confirm that your work is saved. If you quit now, changes that are not saved yet may be lost. Requests already sent to PixelLab keep running, and PixelDoll checks on them the next time it opens.",
                "Studio hat nicht bestätigt, dass deine Arbeit gespeichert ist. Wenn du jetzt beendest, können noch nicht gespeicherte Änderungen verloren gehen. Bereits an PixelLab gesendete Anfragen laufen weiter, und PixelDoll prüft sie beim nächsten Öffnen.",
                "Studio no confirmó que tu trabajo esté guardado. Si sales ahora, los cambios que aún no se han guardado podrían perderse. Las solicitudes ya enviadas a PixelLab siguen en curso y PixelDoll las revisará la próxima vez que se abra.",
                "Studio n’a pas confirmé que votre travail est enregistré. Si vous quittez maintenant, les modifications pas encore enregistrées peuvent être perdues. Les requêtes déjà envoyées à PixelLab continuent, et PixelDoll les vérifiera à sa prochaine ouverture.",
                "Studio tidak mengonfirmasi bahwa pekerjaan Anda telah tersimpan. Jika Anda keluar sekarang, perubahan yang belum disimpan mungkin hilang. Permintaan yang sudah dikirim ke PixelLab tetap berjalan, dan PixelDoll akan memeriksanya saat dibuka lagi.",
                "Studioから作業の保存が確認できませんでした。今終了すると、保存されていない変更が失われる可能性があります。PixelLabに送信済みのリクエストは処理が続き、次にPixelDollを開いたときに確認されます。",
                "Studio에서 작업이 저장되었는지 확인되지 않았어요. 지금 종료하면 저장되지 않은 변경 사항이 사라질 수 있어요. PixelLab에 이미 보낸 요청은 계속 진행되며, 다음에 PixelDoll을 열 때 확인해요.",
                "O Studio não confirmou que o seu trabalho foi salvo. Se você sair agora, as alterações ainda não salvas podem ser perdidas. As solicitações já enviadas ao PixelLab continuam em andamento, e o PixelDoll as verificará na próxima vez que for aberto.",
                "Studio çalışmanızın kaydedildiğini doğrulamadı. Şimdi çıkarsanız henüz kaydedilmemiş değişiklikler kaybolabilir. PixelLab'e gönderilmiş istekler çalışmaya devam eder ve PixelDoll bir sonraki açılışta bunları kontrol eder.",
                "Studio 未确认你的工作已保存。现在退出可能会丢失尚未保存的更改。已发送到 PixelLab 的请求会继续运行，PixelDoll 下次打开时会检查它们。",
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
            Text::LinkEnded => [
                "This PixelDoll link has expired or was already used. Ask your AI app to start again.",
                "Dieser PixelDoll-Link ist abgelaufen oder wurde bereits verwendet. Bitte deine KI-App, neu zu beginnen.",
                "Este enlace de PixelDoll caducó o ya se usó. Pide a tu aplicación de IA que empiece de nuevo.",
                "Ce lien PixelDoll a expiré ou a déjà été utilisé. Demandez à votre application d’IA de recommencer.",
                "Tautan PixelDoll ini sudah kedaluwarsa atau sudah digunakan. Minta aplikasi AI Anda untuk memulai lagi.",
                "このPixelDollのリンクは期限切れか、すでに使用されています。AIアプリにもう一度始めるよう依頼してください。",
                "이 PixelDoll 링크는 만료되었거나 이미 사용되었어요. AI 앱에 다시 시작해 달라고 요청하세요.",
                "Este link do PixelDoll expirou ou já foi usado. Peça ao seu app de IA para começar de novo.",
                "Bu PixelDoll bağlantısının süresi doldu veya zaten kullanıldı. Yapay zekâ uygulamanızdan yeniden başlamasını isteyin.",
                "此 PixelDoll 链接已过期或已被使用。请让你的 AI 应用重新开始。",
            ],
        }
    }
}

impl Locale {
    /// The locale's tag, as Studio's locale files name it.
    pub fn tag(self) -> &'static str {
        [
            "en", "de", "es", "fr", "id", "ja", "ko", "pt-BR", "tr", "zh-Hans",
        ][self as usize]
    }

    pub fn text(self, text: Text) -> &'static str {
        text.table()[self as usize]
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
}
