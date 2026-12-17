//! System notifications for AI apps that cannot show PixelDoll's questions in their own UI. An approval carries Approve
//! and Deny buttons; the user presses them in the operating system, which an AI app cannot do through MCP. Studio keeps
//! the prompt open in its window as a second place to answer, and clicking the notification itself opens that window.

use std::{collections::VecDeque, sync::Mutex};

use serde::Deserialize;
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_notification::{
    Action, ActionPerformed, ActionType, NotificationExt, PermissionState,
};

const UNAVAILABLE: &str = "notification_unavailable";
const QUESTION: &str = "pixeldoll-question";
const APPROVE: &str = "approve";
const DENY: &str = "deny";
const ANSWER_EVENT: &str = "pixeldoll-notification-answer";
/// Questions whose notification can still answer them. Studio asks one at a time, so a few cover late answers.
const KEPT: usize = 8;

/// Notification ids of the questions still answerable from their notification, oldest first.
#[derive(Default)]
pub struct Questions(Mutex<VecDeque<(i32, String)>>);

/// A question's id and notification labels. Fields a newer site adds are ignored.
#[derive(Deserialize)]
pub struct Question {
    id: String,
    approve: String,
    deny: String,
}

/// What a notification action does: answer one of Studio's questions, or open PixelDoll on it.
#[derive(Debug, PartialEq)]
enum Reaction {
    Answer { id: String, approve: bool },
    Open,
}

fn text(value: &str, max_bytes: usize) -> bool {
    !value.trim().is_empty() && value.len() <= max_bytes
}

impl Questions {
    fn remember(&self, question: String) -> Result<i32, &'static str> {
        let mut questions = self.0.lock().map_err(|_| UNAVAILABLE)?;
        let notification = (uuid::Uuid::new_v4().as_u128() as i32)
            .wrapping_abs()
            .max(1);
        questions.push_back((notification, question));
        while questions.len() > KEPT {
            questions.pop_front();
        }
        Ok(notification)
    }

    /// Each question answers once: a second click, or one for a forgotten question, only opens PixelDoll.
    fn react(&self, action: &str, notification: Option<i32>) -> Option<Reaction> {
        let approve = match action {
            APPROVE => true,
            DENY => false,
            "tap" => return Some(Reaction::Open),
            _ => return None,
        };
        let mut questions = self.0.lock().ok()?;
        let index = questions
            .iter()
            .position(|(id, _)| Some(*id) == notification)?;
        let (_, id) = questions.remove(index)?;
        Some(Reaction::Answer { id, approve })
    }
}

/// Starts reporting notification actions to Studio. Called once at startup.
pub fn listen(app: &AppHandle) {
    let handle = app.clone();
    let _ = app
        .notification()
        .on_action(move |performed: &ActionPerformed| {
            let notification = performed.notification().map(|active| active.id());
            let reaction = handle
                .state::<Questions>()
                .react(performed.action_id(), notification);
            match reaction {
                Some(Reaction::Answer { id, approve }) => {
                    let _ = handle.emit_to(
                        crate::MAIN,
                        ANSWER_EVENT,
                        json!({ "id": id, "approve": approve }),
                    );
                }
                Some(Reaction::Open) => {
                    if let Some(window) = handle.get_webview_window(crate::MAIN) {
                        let _ = crate::show(&window);
                    }
                }
                None => {}
            }
        });
}

/// Posts a notification: with `question`, Approve and Deny buttons that answer Studio's question `question.id`.
#[tauri::command]
pub fn desktop_notify(
    window: WebviewWindow,
    questions: State<'_, Questions>,
    title: String,
    body: String,
    question: Option<Question>,
) -> Result<(), &'static str> {
    if window.label() != crate::MAIN
        || !text(&title, 256)
        || body.len() > 2048
        || question.as_ref().is_some_and(|question| {
            !text(&question.id, 128) || !text(&question.approve, 64) || !text(&question.deny, 64)
        })
    {
        return Err(UNAVAILABLE);
    }
    let notifications = window.app_handle().notification();
    if notifications.permission_state().map_err(|_| UNAVAILABLE)? != PermissionState::Granted {
        return Err(UNAVAILABLE);
    }
    let mut builder = notifications.builder().title(title).body(body);
    if let Some(Question { id, approve, deny }) = question {
        // Registered with each question, so the buttons speak the language Studio uses now.
        notifications
            .register_action_types(vec![
                ActionType::builder(QUESTION)
                    .actions(vec![
                        Action::builder(APPROVE, approve).build(),
                        Action::builder(DENY, deny).build(),
                    ])
                    .build(),
            ])
            .map_err(|_| UNAVAILABLE)?;
        builder = builder.id(questions.remember(id)?).action_type_id(QUESTION);
    }
    builder.show().map_err(|_| UNAVAILABLE)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notification_buttons_answer_their_question_once() {
        let questions = Questions::default();
        let first = questions.remember("first".into()).unwrap();
        let second = questions.remember("second".into()).unwrap();
        assert_ne!(first, second);
        assert_eq!(questions.react("tap", Some(first)), Some(Reaction::Open));
        assert_eq!(
            questions.react(APPROVE, Some(first)),
            Some(Reaction::Answer {
                id: "first".into(),
                approve: true
            })
        );
        assert_eq!(questions.react(APPROVE, Some(first)), None, "used once");
        assert_eq!(questions.react("snooze", Some(second)), None);
        assert_eq!(questions.react(DENY, None), None);
        assert_eq!(
            questions.react(DENY, Some(second)),
            Some(Reaction::Answer {
                id: "second".into(),
                approve: false
            })
        );
    }

    #[test]
    fn notification_questions_keep_only_the_latest() {
        let questions = Questions::default();
        let oldest = questions.remember("oldest".into()).unwrap();
        for index in 0..KEPT {
            questions.remember(format!("q{index}")).unwrap();
        }
        assert_eq!(questions.react(APPROVE, Some(oldest)), None);
    }
}
