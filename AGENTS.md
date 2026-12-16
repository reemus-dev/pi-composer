# pi-input-editor

A custom input editor for Pi, loaded as an extension from `src/index.ts`.

## Development

- Set up with `mise install`, then `mise run install`. `.mise.toml` lists every
  command.
- Run `mise run fix`, then `mise run check` after changes.
- Try changes with `mise run demo`, which starts Pi offline in a temporary home
  with only this extension and no model.
- Pi provides its own packages at runtime. List the ones `src/` imports as peer
  dependencies, and pin exact versions for development.
- Get approval before adding automated tests, installing into a daily Pi profile
  or using a live provider.
