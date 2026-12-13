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
    // Uninstall lives in the macOS tray and the Linux launcher; Windows has its own uninstaller.
    UninstallMenu,
    #[cfg_attr(windows, allow(dead_code))]
    UninstallConfirm,
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    UninstallTrashMac,
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    UninstallFinishLinux,
    #[cfg_attr(windows, allow(dead_code))]
    UninstallButton,
    #[cfg_attr(windows, allow(dead_code))]
    Cancel,
    #[cfg_attr(windows, allow(dead_code))]
    DeleteDataQuestion,
    #[cfg_attr(windows, allow(dead_code))]
    KeepLibrary,
    #[cfg_attr(windows, allow(dead_code))]
    DeleteEllipsis,
    #[cfg_attr(windows, allow(dead_code))]
    DeleteDataConfirm,
    #[cfg_attr(windows, allow(dead_code))]
    Delete,
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    MoveToApplications,
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    UninstallTemporaryMac,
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
            Text::UninstallMenu => [
                "Uninstall PixelDoll…",
                "PixelDoll deinstallieren…",
                "Desinstalar PixelDoll…",
                "Désinstaller PixelDoll…",
                "Copot PixelDoll…",
                "PixelDollをアンインストール…",
                "PixelDoll 제거…",
                "Desinstalar o PixelDoll…",
                "PixelDoll'u kaldır…",
                "卸载 PixelDoll…",
            ],
            Text::UninstallConfirm => [
                "Uninstall PixelDoll? PixelDoll quits first, saving your work or asking you if it can’t. Then it turns off AI access and removes itself from your AI apps.",
                "PixelDoll deinstallieren? PixelDoll wird zuerst beendet und speichert deine Arbeit oder fragt dich, falls das nicht geht. Dann wird der KI-Zugriff deaktiviert und PixelDoll aus deinen KI-Apps entfernt.",
                "¿Desinstalar PixelDoll? Primero PixelDoll se cierra y guarda tu trabajo, o te pregunta si no puede. Después desactiva el acceso de IA y se quita de tus aplicaciones de IA.",
                "Désinstaller PixelDoll ? PixelDoll se ferme d’abord en enregistrant votre travail, ou vous demande s’il ne peut pas. Ensuite, il désactive l’accès IA et se retire de vos applications d’IA.",
                "Copot PixelDoll? PixelDoll keluar terlebih dahulu sambil menyimpan pekerjaan Anda, atau bertanya jika tidak bisa. Lalu akses AI dinonaktifkan dan PixelDoll dihapus dari aplikasi AI Anda.",
                "PixelDollをアンインストールしますか？PixelDollはまず作業を保存して終了します。保存できない場合は確認します。その後、AIアクセスを無効にし、AIアプリからPixelDollを削除します。",
                "PixelDoll을 제거할까요? PixelDoll이 먼저 작업을 저장하고 종료하며, 저장할 수 없으면 물어봐요. 그런 다음 AI 액세스를 끄고 AI 앱에서 PixelDoll을 제거해요.",
                "Desinstalar o PixelDoll? Primeiro o PixelDoll fecha e salva o seu trabalho, ou pergunta se não conseguir. Depois desativa o acesso de IA e se remove dos seus apps de IA.",
                "PixelDoll kaldırılsın mı? PixelDoll önce çalışmanızı kaydederek kapanır, kaydedemezse size sorar. Ardından yapay zekâ erişimini kapatır ve kendini yapay zekâ uygulamalarınızdan kaldırır.",
                "要卸载 PixelDoll 吗？PixelDoll 会先保存你的工作并退出，如果无法保存会询问你。然后关闭 AI 访问权限，并从你的 AI 应用中移除 PixelDoll。",
            ],
            Text::UninstallTrashMac => [
                "PixelDoll then moves to the Trash.",
                "Danach wird PixelDoll in den Papierkorb gelegt.",
                "Después, PixelDoll se mueve a la Papelera.",
                "PixelDoll est ensuite placé dans la corbeille.",
                "Setelah itu PixelDoll dipindahkan ke Tempat Sampah.",
                "その後、PixelDollはゴミ箱に移動します。",
                "그런 다음 PixelDoll이 휴지통으로 이동해요.",
                "Depois, o PixelDoll vai para o Lixo.",
                "Ardından PixelDoll Çöp Sepeti'ne taşınır.",
                "随后 PixelDoll 会被移到废纸篓。",
            ],
            Text::UninstallFinishLinux => [
                "To finish, run this command in a terminal afterwards: {command}",
                "Führe danach zum Abschluss diesen Befehl in einem Terminal aus: {command}",
                "Para terminar, ejecuta después este comando en una terminal: {command}",
                "Pour terminer, exécutez ensuite cette commande dans un terminal : {command}",
                "Untuk menyelesaikan, jalankan perintah ini di terminal setelahnya: {command}",
                "最後に、ターミナルで次のコマンドを実行してください：{command}",
                "마지막으로 터미널에서 다음 명령을 실행하세요: {command}",
                "Para terminar, execute depois este comando em um terminal: {command}",
                "Bitirmek için ardından bir terminalde şu komutu çalıştırın: {command}",
                "完成后，请在终端中运行此命令：{command}",
            ],
            Text::UninstallButton => [
                "Uninstall",
                "Deinstallieren",
                "Desinstalar",
                "Désinstaller",
                "Copot",
                "アンインストール",
                "제거",
                "Desinstalar",
                "Kaldır",
                "卸载",
            ],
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
            Text::DeleteDataQuestion => [
                "Do you also want to delete your PixelDoll library and settings from this computer?",
                "Möchtest du auch deine PixelDoll-Bibliothek und -Einstellungen von diesem Computer löschen?",
                "¿También quieres eliminar tu biblioteca y tu configuración de PixelDoll de este equipo?",
                "Voulez-vous aussi supprimer votre bibliothèque et vos réglages PixelDoll de cet ordinateur ?",
                "Apakah Anda juga ingin menghapus pustaka dan pengaturan PixelDoll dari komputer ini?",
                "このコンピューターからPixelDollのライブラリと設定も削除しますか？",
                "이 컴퓨터에서 PixelDoll 라이브러리와 설정도 삭제할까요?",
                "Você também quer excluir a biblioteca e as configurações do PixelDoll deste computador?",
                "PixelDoll kitaplığınızı ve ayarlarınızı da bu bilgisayardan silmek istiyor musunuz?",
                "是否也要从这台电脑中删除你的 PixelDoll 库和设置？",
            ],
            Text::KeepLibrary => [
                "Keep library",
                "Bibliothek behalten",
                "Conservar la biblioteca",
                "Garder la bibliothèque",
                "Simpan pustaka",
                "ライブラリを残す",
                "라이브러리 유지",
                "Manter a biblioteca",
                "Kitaplığı koru",
                "保留库",
            ],
            Text::DeleteEllipsis => [
                "Delete…",
                "Löschen…",
                "Eliminar…",
                "Supprimer…",
                "Hapus…",
                "削除…",
                "삭제…",
                "Excluir…",
                "Sil…",
                "删除…",
            ],
            Text::DeleteDataConfirm => [
                "Permanently delete your PixelDoll library and settings? This can’t be undone. If you may need them later, choose Keep library and export a Library backup first.",
                "PixelDoll-Bibliothek und -Einstellungen endgültig löschen? Das kann nicht rückgängig gemacht werden. Wenn du sie später noch brauchen könntest, wähle Bibliothek behalten und exportiere zuerst ein Bibliotheks-Backup.",
                "¿Eliminar de forma permanente tu biblioteca y tu configuración de PixelDoll? Esto no se puede deshacer. Si podrías necesitarlas más adelante, elige Conservar la biblioteca y exporta primero una copia de seguridad de la biblioteca.",
                "Supprimer définitivement votre bibliothèque et vos réglages PixelDoll ? Cette action est irréversible. Si vous risquez d’en avoir besoin plus tard, choisissez Garder la bibliothèque et exportez d’abord une sauvegarde de la bibliothèque.",
                "Hapus pustaka dan pengaturan PixelDoll secara permanen? Tindakan ini tidak dapat dibatalkan. Jika Anda mungkin membutuhkannya nanti, pilih Simpan pustaka dan ekspor cadangan pustaka terlebih dahulu.",
                "PixelDollのライブラリと設定を完全に削除しますか？この操作は元に戻せません。後で必要になるかもしれない場合は、「ライブラリを残す」を選び、先にライブラリのバックアップを書き出してください。",
                "PixelDoll 라이브러리와 설정을 영구적으로 삭제할까요? 이 작업은 되돌릴 수 없어요. 나중에 필요할 수 있다면 라이브러리 유지를 선택하고 먼저 라이브러리 백업을 내보내세요.",
                "Excluir permanentemente a biblioteca e as configurações do PixelDoll? Isso não pode ser desfeito. Se você puder precisar delas depois, escolha Manter a biblioteca e exporte antes um backup da biblioteca.",
                "PixelDoll kitaplığınız ve ayarlarınız kalıcı olarak silinsin mi? Bu işlem geri alınamaz. Daha sonra ihtiyacınız olabilirse Kitaplığı koru'yu seçin ve önce bir kitaplık yedeği dışa aktarın.",
                "要永久删除你的 PixelDoll 库和设置吗？此操作无法撤销。如果以后可能还需要，请选择“保留库”并先导出库备份。",
            ],
            Text::Delete => [
                "Delete",
                "Löschen",
                "Eliminar",
                "Supprimer",
                "Hapus",
                "削除",
                "삭제",
                "Excluir",
                "Sil",
                "删除",
            ],
            Text::MoveToApplications => [
                "To connect AI apps and get updates, quit PixelDoll, move it to your Applications folder, and open it from there.",
                "Um KI-Apps zu verbinden und Updates zu erhalten, beende PixelDoll, verschiebe es in deinen Ordner „Programme“ und öffne es von dort.",
                "Para conectar aplicaciones de IA y recibir actualizaciones, cierra PixelDoll, muévelo a tu carpeta Aplicaciones y ábrelo desde allí.",
                "Pour connecter des applications d’IA et recevoir les mises à jour, quittez PixelDoll, déplacez-le dans votre dossier Applications et ouvrez-le depuis cet emplacement.",
                "Untuk menghubungkan aplikasi AI dan mendapatkan pembaruan, keluar dari PixelDoll, pindahkan ke folder Aplikasi, lalu buka dari sana.",
                "AIアプリを接続してアップデートを受け取るには、PixelDollを終了し、「アプリケーション」フォルダに移動してから、そこから開いてください。",
                "AI 앱을 연결하고 업데이트를 받으려면 PixelDoll을 종료하고 응용 프로그램 폴더로 옮긴 다음 거기에서 여세요.",
                "Para conectar apps de IA e receber atualizações, feche o PixelDoll, mova-o para a pasta Aplicativos e abra-o de lá.",
                "Yapay zekâ uygulamalarını bağlamak ve güncellemeleri almak için PixelDoll'dan çıkın, Uygulamalar klasörünüze taşıyın ve oradan açın.",
                "要连接 AI 应用并获取更新，请退出 PixelDoll，将它移到“应用程序”文件夹，然后从那里打开。",
            ],
            Text::UninstallTemporaryMac => [
                "This copy of PixelDoll runs from a disk image or a temporary location, so it cannot uninstall PixelDoll. Quit it, open PixelDoll from your Applications folder, and choose Uninstall PixelDoll… there.",
                "Diese Kopie von PixelDoll läuft von einem Disk-Image oder einem temporären Ort und kann PixelDoll daher nicht deinstallieren. Beende sie, öffne PixelDoll aus deinem Ordner „Programme“ und wähle dort „PixelDoll deinstallieren…“.",
                "Esta copia de PixelDoll se ejecuta desde una imagen de disco o una ubicación temporal, así que no puede desinstalar PixelDoll. Ciérrala, abre PixelDoll desde tu carpeta Aplicaciones y elige allí «Desinstalar PixelDoll…».",
                "Cette copie de PixelDoll s’exécute depuis une image disque ou un emplacement temporaire et ne peut donc pas désinstaller PixelDoll. Quittez-la, ouvrez PixelDoll depuis votre dossier Applications et choisissez-y « Désinstaller PixelDoll… ».",
                "Salinan PixelDoll ini berjalan dari image disk atau lokasi sementara, jadi tidak dapat mencopot PixelDoll. Keluar dari salinan ini, buka PixelDoll dari folder Aplikasi, lalu pilih Copot PixelDoll… di sana.",
                "このPixelDollはディスクイメージまたは一時的な場所から実行されているため、PixelDollをアンインストールできません。終了してから、「アプリケーション」フォルダのPixelDollを開き、そこで「PixelDollをアンインストール…」を選んでください。",
                "이 PixelDoll 사본은 디스크 이미지나 임시 위치에서 실행 중이라 PixelDoll을 제거할 수 없어요. 이 사본을 종료하고 응용 프로그램 폴더에서 PixelDoll을 연 다음 거기에서 'PixelDoll 제거…'를 선택하세요.",
                "Esta cópia do PixelDoll está sendo executada de uma imagem de disco ou de um local temporário, então não pode desinstalar o PixelDoll. Feche-a, abra o PixelDoll pela pasta Aplicativos e escolha \"Desinstalar o PixelDoll…\" lá.",
                "PixelDoll'un bu kopyası bir disk görüntüsünden veya geçici bir konumdan çalıştığı için PixelDoll'u kaldıramaz. Bu kopyadan çıkın, PixelDoll'u Uygulamalar klasörünüzden açın ve orada \"PixelDoll'u kaldır…\" seçeneğini seçin.",
                "此 PixelDoll 副本从磁盘映像或临时位置运行，因此无法卸载 PixelDoll。请退出此副本，从“应用程序”文件夹打开 PixelDoll，然后在那里选择“卸载 PixelDoll…”。",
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
    pub uninstall: Option<MenuItem<Wry>>,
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
            if let Some(uninstall) = &tray.uninstall {
                uninstall.set_text(locale.text(Text::UninstallMenu))?;
            }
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
    fn launcher_uninstall_action_matches_the_tray() {
        let template = include_str!("../linux/pixeldoll.desktop");
        let keys = [
            "Name",
            "Name[de]",
            "Name[es]",
            "Name[fr]",
            "Name[id]",
            "Name[ja]",
            "Name[ko]",
            "Name[pt_BR]",
            "Name[tr]",
            "Name[zh_CN]",
        ];
        assert_eq!(
            keys.len(),
            Text::UninstallMenu.table().len(),
            "every locale has a launcher name"
        );
        let action = template
            .split("[Desktop Action uninstall]")
            .nth(1)
            .expect("the launcher has an uninstall action");
        for (key, text) in keys.iter().zip(Text::UninstallMenu.table()) {
            assert!(
                action.lines().any(|line| line == format!("{key}={text}")),
                "{key} differs from the tray's {text}"
            );
        }
    }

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
