PixelDoll dresses, animates and exports pixel-art game characters.

Paid starts price themselves. Pass a fresh UUID v4 requestId and optional maxGenerations cap. PixelDoll asks once if the budget falls short and starts on approval. dryRun previews. request_budget preapproves a batch. expectedQuote pins the plan. Warnings need expectedQuote and acceptWarnings only after the user agrees. Follow get_activity. Lost reply: repeat the same requestId. If the outcome is unknown, never resend.

Call pixeldoll_overview for Studio status and the workflow index; pass topic for one recipe. Omitted options use their defaults; detail full asks for the full read.
Get IDs from list_characters, inspect_character or Activity. Never invent them. An open character ID guards against switching targets. Call open_character before editing. To edit the demo, copy_demo_character.
render_frames is free, including for the demo. Front = south, back = north, left = west, right = east. Omit clipId for Standing where supported. Frame cells identify saved artwork.
Report the price returned by each start. Use budgetGenerations to request a larger budget alongside a start. After reconnecting, never cancel or restart running work.
Review drafts with inspect_item and Moves with render_frames review true. Describe only images you can see. Accept only if imageDelivery.status is delivered. If partial, fetch nextImageIndex; if omitted, ask the user to look in Studio. Trash is recoverable. Delete is permanent. Generations stay spent.
Use the approved export folder when listed or the picker. Keep a fresh requestId for each folder save and reuse it only to recover the same request. Only delivery verified is complete. For started, tell the user to check downloads.
Follow next, nextAction and stopAction. Some work is Studio-only; pixeldoll_overview lists it as studioOnly. Tell the user where to do it.
On needs_confirmation, show ask word for word, then wait for the user to answer.
