<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Consumption analytics use calendar formula quantities and current material prices, excluding stock movements to avoid double-counting production.
- Render Recharts in an isolated analysis route embedded in the legacy dashboard; exchange only same-origin parent messages and never fetch account data there.
- Import pending member entries with an authenticated, security-invoker database transaction locking the owner's app data; persist changes and imported markers atomically before loading the dashboard.
- Keep remote MCP tools in src/lib/mcp, verify delegated OAuth tokens and read or write app_data only with caller identity plus RLS; this preserves account isolation without privileged credentials.
- MCP writes go through writeOwnData (update guarded by the row's updated_at, retried) with pure rules in write-rules.ts mirroring the legacy dashboard; this prevents lost updates and keeps the rules testable.
- The dashboard saves app_data through saveOwnAppData with the same updated_at guard and reloads the frame on conflict or tab focus; this stops a stale tab from erasing agent or other-device writes.
- Suspend a subscription by ending paid_until now through adminSuspendSubscription, never via a zero-month credit; credits can only extend.
- Preserve validated local OAuth return paths across all sign-in methods; this keeps consent requests intact without permitting external redirects.
- Register browser tools in their owning React screens with useWebMCP and shared telemetry; this preserves control lifecycles and normal UI behavior.
