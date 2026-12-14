# Problem reports

A **Report** button sits beside every error PixelDoll shows (notices, toasts, Activity rows, item review). It opens a
preview of a public GitHub issue that the user posts with their own account. Agents reach the same report with the
`get_problem_report` MCP tool. Library backups with debugging details are a separate, private channel
(`app/src/lib/debug/`) and follow their own rules.

## The privacy contract

GitHub Issues are public, so these hold for every change:

1. **The default report is built only from allow-listed facts**, never from app state: area, message key, error type,
   HTTP status, endpoint path, queue facts, fixed character facts, environment and the recent actions trail. Every
   string then passes `sanitize()`, which also strips quotes, IDs, hashes, paths, links and emails. Add a fact by giving
   it a fixed shape in `ProblemFacts` and a check in `buildReport`, never by passing text through.
2. **Private details appear only when the user ticks them** in the preview. With nothing ticked, the report must stay
   byte-identical to one built without them (`problem-report-private.test.ts` checks this).
3. **Ticked text keeps its words but always loses secrets.** `scrubShared()` first runs the sanitizer rules marked
   secret (hidden characters, inline data, bearer tokens, key=value secrets, JWTs), then removes every PixelLab key this
   tab has used, in every spelling (`keyForms`, fed by `debugKeys()`). Keep that order: a hidden character inside a key
   would otherwise split it past the match.
4. **The preview is exactly what is posted.** The dialog builds the report from the same `buildReport` call the link
   uses, and Copy report copies the same text.

## How a report is built

| Piece                             | Where                                                                                   |
| --------------------------------- | --------------------------------------------------------------------------------------- |
| Facts, sanitizer, link, text      | `app/src/lib/report/report.ts` (`buildReport`, `sanitize`, `scrubShared`, `reportUrl`)  |
| Private detail kinds              | `app/src/lib/report/private.ts` (`privateDetails`, `PRIVATE_DETAIL_IDS`)                |
| Freezing a problem when it shows  | `app/src/studio/problemCapture.svelte.ts`, `ReportButton.svelte`, `toast()`             |
| Opening the preview, job lookup   | `app/src/studio/report.svelte.ts` (`reportProblem`, `jobProblem`, `problemDetails`)     |
| Preview, checkboxes, image saving | `app/src/studio/ReportDialog.svelte`                                                    |
| MCP tool                          | `get_problem_report` in `app/src/studio/automation/settingsTools.ts` and `catalog.json` |
| Issue form the link fills         | `.github/ISSUE_TEMPLATE/problem-report.yml`                                             |

A problem is frozen where it shows, so a Report pressed later still describes the failure. Private details come only
from what it froze: its `error` and, for a PixelLab request, its stored `JobRec` (`job`). A surface gets request details
when it passes the record (`jobProblem(record)` in Activity, `job` in GenCard) or an error that names one
(`RequestStoppedError`, `PaidStepError`, found by `errorRecordId`). A new failure surface for a PixelLab request should
do one of those; otherwise it offers only the full error text.

## Changing it

- **A new detail kind:** add its id to `PRIVATE_DETAIL_IDS`, derive it in `privateDetails`, label it in
  `SHARED_LABELS` (report.ts, English, since reports are English) and under `report.details` in every locale, and add it
  to the `include` enum in `catalog.json` if it can travel in a link. Offer it only when it exists for that problem.
- **Limits:** the link must stay under `MAX_URL_LENGTH` (7000). Ticked details sit between the facts and the trail, and
  their lines are indented, so `fit()` drops trail entries first. Each detail is cut to `MAX_SHARED`. `truncate` never
  splits a surrogate pair, because `encodeURIComponent` throws on half an emoji.
- **Images** cannot travel in a link. The dialog loads the request's stored inputs (`getBlob`), which may already be
  cleaned up, and saves them for the user to drag into the issue. Each keeps its number from the request, matching
  `[image N]` in Request settings. MCP never offers images.
- **Issue form:** field ids and order in `problem-report.yml` must match `ProblemReport` and `reportText`.
- **MCP parity:** whatever the dialog can add, `get_problem_report` can add through `include`, only when the user asks.
  It refuses kinds the report does not offer.

## Tests

- Unit: `npm test -- problem-report mcp-settings` (sanitizer, facts, trail, private details, scrubbing, URL fitting,
  MCP `include`).
- End to end: `npm run e2e -- studio -g "accepted item failure|notifications support optional titles"` covers the item
  review report with ticked details and saved images, and an uncaught error's report.
