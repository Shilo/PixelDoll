# Owner goals for the MCP redesign (binding)

1. No functionality regression. Full autonomous use of the whole app stays possible, with practically the same features.
2. The only focus is optimization: context size, context rot and cognitive overload for the client agent.
3. Progressive discovery: on a first session the agent should only need to know the high-level tools. A high-level tool may run several operations server-side that are separate tools today. Results should progressively tell the agent what to call next.
4. Challenge every tool's purpose and the total count. Remove a tool only if it serves no purpose; otherwise merge it or fold it into server-side automation.
5. Question the count against PixelLab: its own MCP server reportedly has about 155 tools for far more features than PixelDoll exposes.
6. Use industry standards and evidence. The plan goes to the owner for approval before any change.
7. Paid consent: worth trying a paid start without a separate price-check step when an already approved budget (15-minute session budget, or auto-approve up to a daily limit) covers it, if there is no real functionality or safety regression. Document the team's recommended approach in the plan.
8. Live PixelLab calls are allowed for testing as much as needed (2026-12-07). Still never auto-resend a paid request.
9. Review weight: important design decisions must be made or double-checked by Opus 5.5 medium, whose judgment carries more weight. DeepSeek handles research and reviews; its important conclusions are re-checked by Opus.
10. Autonomy (2026-12-07): the owner does not want decision questions. The team decides the best middle ground for user experience, context efficiency and agent autonomy, challenges itself first, then implements, and gives the owner a brief overview of what changed and why.
11. Naming: permanent deletion always says Delete; recoverable removal says Move to Trash.
