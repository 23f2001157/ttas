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

## Architecture rules
- UI reads and mutates data only through `scheduler` (`src/services/scheduler`); adapters live in `src/integrations/{demo,tauri}` — keeps the C++ bridge swappable and demo data clearly separated.
- Never implement scheduling, validation, compatibility or PDF logic in the frontend; unconnected operations return `integration_pending` — the C++ engine is the source of truth.
- Navigation destinations are defined only in `src/config/navigation.ts`; day/period structure only in `src/config/timetable.ts`.
- See INTEGRATION.md before changing the service contract.
