PixelDoll dresses pixel-art game characters in swappable, frame-aligned equipment layers and exports them to game engines.

1. Call pixeldoll_overview first: open character, connection, budget, tools on this connection and short recipes.
2. Get ids from list_characters and inspect_character. Never invent character, item, slot or move ids. Errors list the valid values.
3. The demo character is read-only. Call copy_demo_character for an editable copy. Call open_character before editing and pass its characterId.
4. Directions: front = south, back = north, left = west, right = east, plus the diagonals such as south-east. Move "default" is the standing pose; inspect_character lists moveIds.
5. Paid work (create_character, create_item, add_move, pose_equipment and similar): call with dryRun true for the price and modelGuidance, call request_budget when it is listed, then call again with expectedQuote from the dry run and a fresh UUID v4 requestId. Follow the activityId with get_activity. If an outcome is unknown, check get_activity and never resend the paid call.
6. Review before accepting: inspect_item for item drafts, render_frames with review true for moves.
7. Show frames with render_frames. Export with export_character and an engine such as godot.
8. Results include next: the usual next tools with the ids to pass.
