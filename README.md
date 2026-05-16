# canonical-tailwind

Repo-wide Tailwind v4 canonical class converter.

```sh
canonical-tailwind check .
canonical-tailwind fix . --css resources/css/app.css
canonical-tailwind fix . --dry-run --json
```

The CLI uses Tailwind's v4 design system and `canonicalizeCandidates(...)` as
the source of truth.

`fix --dry-run` prints a per-file summary and detailed replacements without
writing files.

## Development

```sh
bun install
bun run ts:check
bun test
bun run build
```
