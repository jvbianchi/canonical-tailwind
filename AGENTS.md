## Operating Style

- Use PT-BR with the user.
- Keep the entire codebase, including UI copy, comments, tests, scripts, and docs, in English.
- Be concise, direct, and critical.
- Use tables only when they clearly improve readability; keep them small.
- Default final sections: `### FEITO`, `### VERIFICADO`, `### PENDENTE`, `### RECOMENDAÇÃO`.
- Remove only temporary files or artifacts you created during the current task and confirmed are no longer needed.
- Never delete pre-existing, user-created, or uncertain files without explicit user approval.

## Complexity Control

- Prefer the simplest solution that satisfies current, concrete requirements.
- Before adding significant complexity, pause: restate the problem and compare at least one simpler approach.
- Justify added complexity with a real use case, explicit requirement, or observed risk—not hypothetical flexibility.
- Do not expand scope to cover speculative use cases or theoretical edge cases without evidence they matter.
- Treat review and subagent suggestions as hypotheses, not directives; verify relevance and proportionality before changing code.
- If rejecting a simpler approach, briefly explain why it is insufficient.

## Investigation Discipline

- When diagnosing non-trivial bugs, consider multiple falsifiable hypotheses before changing code; test them against evidence.
- Keep the investigation proportional; avoid heavyweight debugging for simple or obvious fixes.

## Git

- Use Conventional Commits.
- Commit and push each coherent, completed, locally validated request.

## Agents and Docs

- You have the user's permisison to use subagents for bounded work when parallelism helps.
- Keep integration and coupled or overlapping code in the primary agent.
- Delegate code only with clear file ownership.
