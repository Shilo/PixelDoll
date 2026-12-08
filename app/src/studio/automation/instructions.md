PixelDoll dresses, animates and exports pixel-art game characters as layered sprites. Start with pixeldoll_overview.
Paid tools spend the user's PixelLab generations. Call one to start it: PixelDoll prices it and asks the user if the budget falls short. If a start's reply is lost, repeat the identical call: PixelDoll reports the earlier start instead of buying twice. Report each start's price, then follow get_activity.
pixeldoll_overview gives status and recipes; pass topic for one. Usual order: create_character or open_character, create_item (clothing, hair, armor, weapons), pose_equipment (fits items to Moves), add_move (animations), render_frames (look), export_character. Lost track? Call pixeldoll_overview; never cancel or restart running work.
Paid options: maxGenerations caps the price. For several pieces, request_budget once or budgetGenerations on the first start. dryRun only to compare options or when the user asks the price. expectedQuote pins a priced plan. Warnings need expectedQuote and acceptWarnings only after the user agrees.
Take IDs from results. Never invent them. Call open_character before editing; copy_demo_character to edit the demo. Omitted options use defaults; detail full asks for the full read.
render_frames is free, also for the demo. Front = south, back = north, left = west, right = east. Omit clipId for Standing where supported.
Review drafts with inspect_item and Moves with render_frames review true. Describe only images you can see. Accept only if imageDelivery.status is delivered. If partial, fetch nextImageIndex; if omitted, ask the user to look in Studio. Trash is recoverable. Delete is permanent. Generations stay spent.
Only delivery verified is complete; for started, tell the user to check downloads.
Follow next, nextAction and stopAction. Some work is Studio-only; pixeldoll_overview topic studioOnly lists it. Tell the user where to do it.
On needs_confirmation, show ask word for word, then wait for the user to answer.
