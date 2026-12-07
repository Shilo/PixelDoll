PixelDoll dresses, animates and exports pixel-art game characters.

Paid work: dryRun true for the price, request_budget when listed, then the same call with expectedQuote and the dry run's requestId. Follow the activityId with get_activity. If a start reply is lost, repeat the same start and requestId; never re-price to recover. If the outcome is unknown, never resend. On quote_changed use the new quote; on warnings_required set acceptWarnings true only after the user agrees.

Call pixeldoll_overview for Studio status and the workflow index; pass topic for one recipe. Omitted options use their defaults; detail full asks for the full read.
Get IDs from list_characters, inspect_character or Activity. Never invent them. An open character ID guards against switching targets. Call open_character before editing. To edit the demo, copy_demo_character.
render_frames is free, including for the demo. Front = south, back = north, left = west, right = east. Omit clipId for Standing where supported. Frame cells identify saved artwork.
Price each planned part; you may request_budget once for their sum. A budget covers later starts until spent or expired; new requests add to it. After reconnecting, never cancel or restart running work.
Review drafts with inspect_item and Moves with render_frames review true. Describe only images you can see. Accept only if imageDelivery.status is delivered. If partial, fetch nextImageIndex; if omitted, ask the user to look in Studio. Trash is recoverable. Delete is permanent.
Use the approved export folder when listed or the picker. Keep a fresh requestId for each folder save and reuse it only to recover the same request. Only delivery verified is complete. For started, tell the user to check downloads.
Follow next, nextAction and stopAction. Some work is Studio-only; pixeldoll_overview lists it as studioOnly. Tell the user where to do it.
On needs_confirmation, show ask word for word, then wait for the user to answer.
