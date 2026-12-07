PixelDoll dresses pixel-art game characters in swappable, frame-aligned equipment layers and exports them to game engines.

1. Call pixeldoll_overview first: open character, connection, budget, tools and recipes.
2. Get ids from list_characters and inspect_character. Never invent ids. Errors list the valid values.
3. render_frames is free and read-only, also for the demo. To edit the demo, copy_demo_character. Call open_character before editing.
4. Directions: front = south, back = north, left = west, right = east. Omit clipId for the standing pose (or the first move).
5. Paid work (create_character, create_item, add_move, pose_equipment and similar): dryRun true for the price, request_budget when listed, then the same call with expectedQuote and the dry run's requestId. On quote_changed, start with the new quote; on warnings_required, add acceptWarnings true only after the user agrees. Follow the activityId with get_activity. If a start reply is lost, repeat that start with the same requestId; never re-price to recover. If an outcome is unknown, never resend. After reconnecting, never cancel or restart running work.
6. Review before accepting: inspect_item for drafts, render_frames review true for moves. Accept only after imageDelivery.status is delivered (if partial, fetch nextImageIndex first); if omitted, ask the user to look in Studio.
7. Export with export_character, delivery folder when listed or picker. Only delivery verified is complete; for started, tell the user to check downloads.
8. Results include next: likely next tools and ids. Follow nextAction and stopAction too; stop when told.
9. Price each planned part; you may request_budget once for their sum. A budget covers later starts until spent or expired; new requests add to it.
10. Not available here: hand edits of frame pixels (pose_equipment fix repairs or redraws a whole item layer), simulating the character in Play, Cloud Sync and settings. Tell the user they are in Studio; never substitute another tool (such as capture_state or a paid move).
